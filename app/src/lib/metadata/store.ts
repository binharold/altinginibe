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
}

export class MemoryMetadataStore implements MetadataStore {
  private readonly records = new Map<string, CircleMetadataRecord>();

  async get(vault: string): Promise<CircleMetadataRecord | null> {
    const found = this.records.get(normalizeFelt(vault));
    return found ? structuredClone(found) : null;
  }

  async put(record: CircleMetadataRecord): Promise<void> {
    this.records.set(normalizeFelt(record.vault), structuredClone(record));
  }
}

/**
 * Development store: one JSON file (default app/.data/circles.json, gitignored).
 * Writes are serialised in-process and replaced atomically via rename.
 */
export class JsonFileMetadataStore implements MetadataStore {
  private queue: Promise<unknown> = Promise.resolve();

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

  async get(vault: string): Promise<CircleMetadataRecord | null> {
    await this.queue;
    const all = await this.readAll();
    return all[normalizeFelt(vault)] ?? null;
  }

  async put(record: CircleMetadataRecord): Promise<void> {
    const run = async () => {
      const all = await this.readAll();
      all[normalizeFelt(record.vault)] = record;
      await fs.mkdir(path.dirname(this.filePath), { recursive: true, mode: 0o700 });
      const tmp = `${this.filePath}.${process.pid}.tmp`;
      await fs.writeFile(tmp, JSON.stringify(all, null, 2), { mode: 0o600 });
      await fs.rename(tmp, this.filePath);
    };
    const next = this.queue.then(run, run);
    this.queue = next.catch(() => undefined);
    await next;
  }
}
