import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { CircleTxError } from "../chain/errors";
import { MemoryInviteKeyring } from "../chain/keyring";
import { StarknetCircleService } from "../chain/starknetCircleService";
import type { CircleService } from "../circleService";
import { loadCircleForHome, retryWhenBackOnline } from "../circleLoad";
import { InProcessMetadataClient } from "../metadata/inProcessClient";
import { MemoryMetadataStore } from "../metadata/store";
import { FakeChain, installVault, TEST_CONFIG, VAULT } from "./fakeChain";

const DETAILS = { circle: { id: VAULT } };

function fakeService(getCircle: () => Promise<unknown>, getDefaultCircle = async () => null) {
  return { getCircle: vi.fn(getCircle), getDefaultCircle: vi.fn(getDefaultCircle) } as unknown as CircleService & {
    getCircle: ReturnType<typeof vi.fn>;
    getDefaultCircle: ReturnType<typeof vi.fn>;
  };
}

function chainService(chain: FakeChain) {
  return new StarknetCircleService({
    config: TEST_CONFIG,
    rpc: chain,
    getSigner: () => null,
    metadata: new InProcessMetadataClient({
      config: TEST_CONFIG,
      rpc: chain,
      store: new MemoryMetadataStore(),
      now: () => chain.timestamp,
    }),
    keyring: new MemoryInviteKeyring(),
    now: () => chain.timestamp,
  });
}

describe("home load: precise results instead of 'could not reach the network'", () => {
  it("reads again once when the payout order changed during the load (STALE_VERSION)", async () => {
    let calls = 0;
    const service = fakeService(async () => {
      calls += 1;
      if (calls === 1) throw new CircleTxError("STALE_VERSION");
      return DETAILS;
    });
    expect(await loadCircleForHome(() => service, VAULT)).toEqual({ kind: "ok", details: DETAILS });
    expect(service.getCircle).toHaveBeenCalledTimes(2);
  });

  it("still reports a network error when the second read fails too, and never retries other errors", async () => {
    const stale = fakeService(() => Promise.reject(new CircleTxError("STALE_VERSION")));
    expect(await loadCircleForHome(() => stale, VAULT)).toEqual({ kind: "network" });
    expect(stale.getCircle).toHaveBeenCalledTimes(2);

    const offline = fakeService(() => Promise.reject(new TypeError("Failed to fetch")));
    expect(await loadCircleForHome(() => offline, VAULT)).toEqual({ kind: "network" });
    expect(offline.getCircle).toHaveBeenCalledTimes(1);
  });

  it("recovers from a proposal that changes between two reads on a real service", async () => {
    const chain = new FakeChain();
    installVault(chain, { organizer: "0xa11ce", roster: ["0xa11ce"] });
    const service = chainService(chain);
    // Custom adapters without block pinning bracket the schedule with two version reads.
    let versionReads = 0;
    const original = chain.callContract.bind(chain);
    vi.spyOn(chain, "callContract").mockImplementation(async (call) => {
      if (call.entrypoint === "order_version") {
        versionReads += 1;
        // The first load sees version 0 then 1 (a proposal landed mid-read); later reads see 1.
        return [versionReads === 1 ? "0x0" : "0x1"];
      }
      return original(call);
    });
    const result = await loadCircleForHome(() => service, VAULT);
    expect(result.kind).toBe("ok");
    // Two brackets: the stale first read, then the consistent second read.
    expect(versionReads).toBe(4);
  });

  it("reports a link to an address that is not a circle as not found, not as a network error or 'no circle yet'", async () => {
    const chain = new FakeChain();
    installVault(chain, { organizer: "0xa11ce", roster: ["0xa11ce"] });
    const service = chainService(chain);
    // Not deployed at all (CONTRACT_NOT_FOUND) and not even an address.
    expect(await loadCircleForHome(() => service, "0x7a018")).toEqual({ kind: "notFound" });
    expect(await loadCircleForHome(() => service, "not-a-vault")).toEqual({ kind: "notFound" });
    // The real circle still loads.
    expect((await loadCircleForHome(() => service, VAULT)).kind).toBe("ok");
  });

  it("keeps 'no circle on this device yet' for the plain home screen", async () => {
    const service = fakeService(async () => {
      throw new Error("unexpected explicit lookup");
    });
    expect(await loadCircleForHome(() => service, null)).toEqual({ kind: "ok", details: null });
  });
});

describe("retry when the phone is back online", () => {
  it("retries exactly once on the online event and not after unsubscribe", () => {
    const target = new EventTarget();
    const retry = vi.fn();
    retryWhenBackOnline(target, retry);
    target.dispatchEvent(new Event("offline"));
    expect(retry).not.toHaveBeenCalled();
    target.dispatchEvent(new Event("online"));
    target.dispatchEvent(new Event("online"));
    expect(retry).toHaveBeenCalledTimes(1);

    const other = vi.fn();
    const stop = retryWhenBackOnline(target, other);
    stop();
    target.dispatchEvent(new Event("online"));
    expect(other).not.toHaveBeenCalled();
  });

  it("is a no-op without a window (server render)", () => {
    expect(() => retryWhenBackOnline(undefined, vi.fn())()).not.toThrow();
  });

  it("is wired into the home dashboard for failed loads, with a not-found screen", () => {
    const source = fs.readFileSync(
      path.resolve(__dirname, "../../components/HomeDashboard.tsx"),
      "utf8"
    );
    expect(source).toMatch(/if \(loadState !== "network"\) return;\s*return retryWhenBackOnline\(/);
    expect(source).toContain('if (loadState === "notFound")');
    expect(source).toContain('tInvite("notFoundTitle")');
  });
});
