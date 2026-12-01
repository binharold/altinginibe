import { promises as fs } from "node:fs";
import path from "node:path";
import { normalizeFelt } from "../chain/config";
import type { CircleMetadataRecord } from "./types";

/**
 * Pluggable metadata store. Lookups are by exact vault address only; there is no
 * list / search operation on purpose (red line 4: invite-only, no discovery).
 */
export interface MetadataStore {
  get(vault: string): Promise<CircleMetadataRecord | null>;
  put(record: CircleMetadataRecord): Promise<void>;
  /**
   * Atomic read-modify-write of one record. `mutate` sees the current record (or
   * null) and returns the record to store (null = leave unchanged) plus a result.
   * Concurrent updates are serialised, so two claims never overwrite each other.
   */
  update<T>(
    vault: string,
    mutate: (current: CircleMetadataRecord | null) => Promise<StoreUpdate<T>> | StoreUpdate<T>
  ): Promise<T>;
}

export interface StoreUpdate<T> {
  record: CircleMetadataRecord | null;
  result: T;
}

/** In-process mutex: runs tasks one after another, a failure never blocks later tasks. */
class SerialQueue {
  private tail: Promise<unknown> = Promise.resolve();

  run<T>(task: () => Promise<T>): Promise<T> {
    const next = this.tail.then(task, task);
    this.tail = next.catch(() => undefined);
    return next;
  }

  idle(): Promise<unknown> {
    return this.tail;
  }
}

/** Per-key in-process mutex: serialises updates on the same vault without blocking other vaults. */
class KeyedSerialQueue {
  private readonly tails = new Map<string, Promise<unknown>>();

  run<T>(key: string, task: () => Promise<T>): Promise<T> {
    const previous = this.tails.get(key) ?? Promise.resolve();
    const next = previous.then(task, task);
    const settled = next.catch(() => undefined);
    this.tails.set(key, settled);
    void settled.then(() => {
      if (this.tails.get(key) === settled) this.tails.delete(key);
    });
    return next;
  }

  idle(key: string): Promise<unknown> {
    return this.tails.get(key) ?? Promise.resolve();
  }
}

export class MemoryMetadataStore implements MetadataStore {
  private readonly records = new Map<string, CircleMetadataRecord>();
  private readonly queues = new KeyedSerialQueue();

  async get(vault: string): Promise<CircleMetadataRecord | null> {
    const key = normalizeFelt(vault);
    await this.queues.idle(key);
    const found = this.records.get(key);
    return found ? structuredClone(found) : null;
  }

  async put(record: CircleMetadataRecord): Promise<void> {
    const key = normalizeFelt(record.vault);
    await this.queues.run(key, async () => {
      this.records.set(key, structuredClone(record));
    });
  }

  update<T>(
    vault: string,
    mutate: (current: CircleMetadataRecord | null) => Promise<StoreUpdate<T>> | StoreUpdate<T>
  ): Promise<T> {
    const key = normalizeFelt(vault);
    return this.queues.run(key, async () => {
      const found = this.records.get(key);
      const { record, result } = await mutate(found ? structuredClone(found) : null);
      if (record) this.records.set(key, structuredClone(record));
      return result;
    });
  }
}

/**
 * Development store: one JSON file (default app/.data/circles.json, gitignored).
 * Writes (including whole read-modify-write updates) are serialised in-process
 * and the file is replaced atomically via rename. One Node process only: several
 * server processes sharing the file would need a real database (see review).
 */
export class JsonFileMetadataStore implements MetadataStore {
  private readonly queue = new SerialQueue();

  constructor(private readonly filePath: string) {}

  private async readAll(): Promise<Record<string, CircleMetadataRecord>> {
    try {
      const raw = await fs.readFile(this.filePath, "utf8");
      const parsed = JSON.parse(raw) as unknown;
      return parsed && typeof parsed === "object"
        ? (parsed as Record<string, CircleMetadataRecord>)
        : {};
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return {};
      throw err;
    }
  }

  private async writeAll(all: Record<string, CircleMetadataRecord>): Promise<void> {
    await fs.mkdir(path.dirname(this.filePath), { recursive: true, mode: 0o700 });
    const tmp = `${this.filePath}.${process.pid}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(all, null, 2), { mode: 0o600 });
    await fs.rename(tmp, this.filePath);
  }

  async get(vault: string): Promise<CircleMetadataRecord | null> {
    await this.queue.idle();
    const all = await this.readAll();
    return Object.prototype.hasOwnProperty.call(all, normalizeFelt(vault))
      ? all[normalizeFelt(vault)]
      : null;
  }

  async put(record: CircleMetadataRecord): Promise<void> {
    await this.queue.run(async () => {
      const all = await this.readAll();
      all[normalizeFelt(record.vault)] = record;
      await this.writeAll(all);
    });
  }

  update<T>(
    vault: string,
    mutate: (current: CircleMetadataRecord | null) => Promise<StoreUpdate<T>> | StoreUpdate<T>
  ): Promise<T> {
    const key = normalizeFelt(vault);
    return this.queue.run(async () => {
      const all = await this.readAll();
      const current = Object.prototype.hasOwnProperty.call(all, key) ? all[key] : null;
      const { record, result } = await mutate(current);
      if (record) {
        all[key] = record;
        await this.writeAll(all);
      }
      return result;
    });
  }
}
