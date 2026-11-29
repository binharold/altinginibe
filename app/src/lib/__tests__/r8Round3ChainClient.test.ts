/**
 * R8 round 3 (cross-review R8-xreview-chain-metadata): F1 truncated join-request flag,
 * F5 claimed-candidate cap, F2 longer verified re-claim backoff, F4 server clock offset
 * from the X-Server-Time header.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { normalizeFelt } from "../chain/config";
import { MemoryInviteKeyring } from "../chain/keyring";
import {
  MAX_CLAIMED_PENDING_CHECKS,
  MAX_UNCLAIMED_PENDING_CHECKS,
  msUntilNextSecond,
  pendingCheckCandidates,
  StarknetCircleService,
  VERIFIED_RECLAIM_DELAYS_MS,
} from "../chain/starknetCircleService";
import { MAX_CLAIMS_PER_CIRCLE } from "../metadata/handlers";
import {
  HttpMetadataClient,
  MAX_SERVER_OFFSET_SECONDS,
  serverOffsetFromHeader,
  SERVER_TIME_HEADER,
} from "../metadata/client";
import { readJsonBody, serverTimeHeader, toResponse } from "../metadata/server";
import { SIGNATURE_MAX_FUTURE_SKEW_SECONDS } from "../metadata/typedData";
import {
  MetadataError,
  type CircleMetadataClient,
  type CircleMetadataView,
  type ClaimBody,
} from "../metadata/types";
import { FakeChain, FakeSigner, felt, installVault, selector, TEST_CONFIG, VAULT } from "./fakeChain";

const ORG = "0xa11ce";
const BOB = "0xb0b";
const BOB_KEY = "0xb0b5eed";
const INVITE = "f00dfacecafebeef0123456789abcdef";
const NOW = 1_900_000_000;

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

// ------------------------------------------------------------------ F1 / F5

function joinChain(requesters: string[]) {
  const chain = new FakeChain();
  installVault(chain, { organizer: ORG, roster: [ORG] });
  chain.events = requesters.map((a) => ({ fromAddress: VAULT, keys: [selector("JoinRequested"), a], data: [] }));
  chain.setView(VAULT, "is_pending", () => ["0x1"]);
  const service = new StarknetCircleService({
    config: TEST_CONFIG,
    rpc: chain,
    getSigner: () => null,
    metadata: {} as CircleMetadataClient,
    keyring: new MemoryInviteKeyring(),
    now: () => NOW,
    warn: () => undefined,
  });
  return { chain, service };
}

function viewWithClaims(addresses: string[]): CircleMetadataView {
  return {
    vault: normalizeFelt(VAULT),
    name: "Our susu",
    homeTimezone: "UTC",
    localTime: "12:00",
    organizer: normalizeFelt(ORG),
    claims: addresses.map((a, i) => ({
      address: normalizeFelt(a),
      displayName: `M${i}`,
      verified: true,
      source: "signature" as const,
    })),
  };
}

const addrs = (n: number, base: number) => Array.from({ length: n }, (_, i) => felt(base + i));

describe("R8 round 3 F1: dropped join requests flag the circle as truncated", () => {
  it("21 unclaimed requesters with no metadata -> eventHistoryTruncated true", async () => {
    const { service } = joinChain(addrs(MAX_UNCLAIMED_PENDING_CHECKS + 1, 0x5000));
    const details = await service.readDetails(VAULT, null);
    expect(details.circle.eventHistoryTruncated).toBe(true);
    expect(details.members.filter((m) => m.status === "pending")).toHaveLength(MAX_UNCLAIMED_PENDING_CHECKS);
  });

  it("21 unclaimed requesters next to claimed ones -> flag true", async () => {
    const claimed = addrs(3, 0x7000);
    const { service } = joinChain([...claimed, ...addrs(21, 0x5000)]);
    const details = await service.readDetails(VAULT, viewWithClaims([ORG, ...claimed]));
    expect(details.circle.eventHistoryTruncated).toBe(true);
  });

  it("exactly 20 unclaimed requesters -> flag not set by this path", async () => {
    const { service } = joinChain(addrs(MAX_UNCLAIMED_PENDING_CHECKS, 0x5000));
    const details = await service.readDetails(VAULT, null);
    expect(details.circle.eventHistoryTruncated).toBe(false);
    expect(details.members.filter((m) => m.status === "pending")).toHaveLength(20);
  });
});

describe("R8 round 3 F5: claimed requesters are capped too", () => {
  it("cap equals the server's MAX_CLAIMS_PER_CIRCLE", () => {
    expect(MAX_CLAIMED_PENDING_CHECKS).toBe(MAX_CLAIMS_PER_CIRCLE);
    expect(MAX_CLAIMED_PENDING_CHECKS).toBe(64);
  });

  it("1000 claimed requesters -> 64 newest checked, the rest counted as dropped", () => {
    const claimed = addrs(1_000, 0x10000);
    const events = claimed.map((a) => ({ fromAddress: VAULT, keys: [selector("JoinRequested"), a], data: [] }));
    const claims = new Map(claimed.map((a) => [normalizeFelt(a), {}]));
    const { candidates, dropped, droppedClaimed } = pendingCheckCandidates(events, [normalizeFelt(ORG)], claims);
    expect(candidates).toHaveLength(MAX_CLAIMED_PENDING_CHECKS);
    expect(candidates).toEqual(claimed.slice(-MAX_CLAIMED_PENDING_CHECKS).map(normalizeFelt));
    expect(droppedClaimed).toBe(1_000 - MAX_CLAIMED_PENDING_CHECKS);
    expect(dropped).toBe(0);
  });

  it("readDetails issues at most 64 is_pending reads for claimed requesters and flags truncation", async () => {
    const claimed = addrs(100, 0x10000);
    const { chain, service } = joinChain(claimed);
    const details = await service.readDetails(VAULT, viewWithClaims([ORG, ...claimed]));
    expect(chain.reads.filter((r) => r.entrypoint === "is_pending")).toHaveLength(MAX_CLAIMED_PENDING_CHECKS);
    expect(details.circle.eventHistoryTruncated).toBe(true);
  });

  it("64 claimed requesters -> all checked, no flag", async () => {
    const claimed = addrs(64, 0x10000);
    const { service } = joinChain(claimed);
    const details = await service.readDetails(VAULT, viewWithClaims([ORG, ...claimed]));
    expect(details.members.filter((m) => m.status === "pending")).toHaveLength(64);
    expect(details.circle.eventHistoryTruncated).toBe(false);
  });
});

// ------------------------------------------------------------------ claim service helper

type ClaimFn = (vault: string, body: ClaimBody) => Promise<{ verified: boolean }>;

function claimService(claim: ClaimFn, opts: { deviceNow?: () => number; offset?: () => number | null } = {}) {
  const chain = new FakeChain();
  const signer = new FakeSigner(BOB, chain, BOB_KEY);
  const keyring = new MemoryInviteKeyring();
  keyring.set(VAULT, INVITE);
  const fail = async () => {
    throw new Error("not used");
  };
  const metadata: CircleMetadataClient = {
    register: fail,
    view: fail,
    addInviteCode: fail,
    claim: vi.fn(claim),
  };
  if (opts.offset) metadata.serverOffsetSeconds = opts.offset;
  const sleeps: number[] = [];
  const service = new StarknetCircleService({
    config: TEST_CONFIG,
    rpc: chain,
    getSigner: () => signer,
    metadata,
    keyring,
    now: opts.deviceNow ?? (() => NOW),
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    warn: () => undefined,
  });
  return { service, metadata, sleeps };
}

// ------------------------------------------------------------------ F2

describe("R8 round 3 F2: verified re-claim waits longer and stays bounded", () => {
  it("about 2 s / 5 s / 12 s / 25 s: four attempts, under a minute in total", () => {
    expect(VERIFIED_RECLAIM_DELAYS_MS).toEqual([2_000, 5_000, 12_000, 25_000]);
    expect(VERIFIED_RECLAIM_DELAYS_MS.reduce((a, b) => a + b, 0)).toBeLessThan(60_000);
  });

  it("a lagging server (unverified 3 times) is verified on the 4th attempt", async () => {
    let i = 0;
    const { service, sleeps } = claimService(async () => ({ verified: ++i >= 4 }));
    expect(await service.reclaimVerifiedName(VAULT, "Bob")).toEqual({ status: "verified", attempts: 4 });
    expect(sleeps).toEqual([2_000, 5_000, 12_000, 25_000]);
  });

  it("503 keeps retrying up to the bound; 401 stops at once", async () => {
    const unavailable = claimService(async () => {
      throw new MetadataError(503, "Signature check unavailable");
    });
    expect(await unavailable.service.reclaimVerifiedName(VAULT, "Bob")).toMatchObject({
      status: "failed",
      attempts: 4,
      httpStatus: 503,
    });
    expect(unavailable.metadata.claim).toHaveBeenCalledTimes(4);
    const expired = claimService(async () => {
      throw new MetadataError(401, "Signature expired.");
    });
    expect(await expired.service.reclaimVerifiedName(VAULT, "Bob")).toMatchObject({
      status: "failed",
      attempts: 1,
      httpStatus: 401,
    });
  });
});

// ------------------------------------------------------------------ F4: header parsing

function jsonResponse(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

describe("R8 round 3 F4: X-Server-Time header", () => {
  it("serverOffsetFromHeader: integers only, clamped to one day", () => {
    expect(serverOffsetFromHeader(String(NOW - 35), NOW)).toBe(-35);
    expect(serverOffsetFromHeader(String(NOW + 7), NOW + 0.9)).toBe(7);
    expect(serverOffsetFromHeader(String(NOW - 10 * 86_400), NOW)).toBe(-MAX_SERVER_OFFSET_SECONDS);
    expect(serverOffsetFromHeader(String(NOW + 10 * 86_400), NOW)).toBe(MAX_SERVER_OFFSET_SECONDS);
    for (const bad of [null, undefined, "", "abc", "1.5", "-5", "1e9", "Infinity", "NaN", "0", "99999999999999999"]) {
      expect(serverOffsetFromHeader(bad, NOW)).toBeNull();
    }
    expect(serverOffsetFromHeader(String(NOW), Number.NaN)).toBeNull();
  });

  it("HttpMetadataClient reads the header on success, 4xx and 5xx; garbage keeps the last value", async () => {
    const device = { now: NOW + 35 };
    const client = new HttpMetadataClient("", () => device.now);
    expect(client.serverOffsetSeconds()).toBeNull();
    const responses = [
      jsonResponse(200, { verified: true }, { [SERVER_TIME_HEADER]: String(NOW) }),
      jsonResponse(401, { error: "Signature expired." }, { [SERVER_TIME_HEADER]: String(NOW - 2) }),
      jsonResponse(503, {}, { [SERVER_TIME_HEADER]: String(NOW + 1) }),
      jsonResponse(503, {}, { [SERVER_TIME_HEADER]: "garbage" }),
      jsonResponse(200, { verified: true }),
    ];
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => responses.shift()!)
    );
    const body = { address: "0x1", inviteCode: "c", displayName: "A", issuedAt: 1, signature: [] };
    await client.claim(VAULT, body);
    expect(client.serverOffsetSeconds()).toBe(-35);
    await client.claim(VAULT, body).catch(() => undefined);
    expect(client.serverOffsetSeconds()).toBe(-37);
    await client.claim(VAULT, body).catch(() => undefined);
    expect(client.serverOffsetSeconds()).toBe(-34);
    await client.claim(VAULT, body).catch(() => undefined);
    expect(client.serverOffsetSeconds()).toBe(-34);
    await client.claim(VAULT, body);
    expect(client.serverOffsetSeconds()).toBe(-34);
  });

  it("server responses carry X-Server-Time (handler results and early errors)", async () => {
    const before = Math.floor(Date.now() / 1000);
    const ok = toResponse({ status: 200, body: { verified: true } });
    const sent = Number(ok.headers.get(SERVER_TIME_HEADER));
    expect(Number.isInteger(sent)).toBe(true);
    expect(sent).toBeGreaterThanOrEqual(before);
    expect(sent).toBeLessThanOrEqual(Math.floor(Date.now() / 1000));
    expect(ok.headers.get("cache-control")).toBe("no-store");
    expect(toResponse({ status: 401, body: { error: "x" } }).headers.get(SERVER_TIME_HEADER)).toMatch(/^\d+$/);
    const malformed = await readJsonBody(new Request("https://x.test", { method: "POST", body: "{" }));
    expect(malformed).toBeInstanceOf(Response);
    expect((malformed as Response).status).toBe(400);
    expect((malformed as Response).headers.get(SERVER_TIME_HEADER)).toMatch(/^\d+$/);
    expect(serverTimeHeader(1_900_000_000_999)).toEqual({ [SERVER_TIME_HEADER]: "1900000000" });
  });
});

// ------------------------------------------------------------------ F4: signing clock

describe("R8 round 3 F4: issued_at follows the server clock when the offset is known", () => {
  const FAST = 35;

  it("phone 35 s fast + header offset -> issuedAt <= serverNow + 30", async () => {
    const issued: number[] = [];
    const { service } = claimService(
      async (_v, body) => {
        issued.push(body.issuedAt);
        return { verified: true };
      },
      { deviceNow: () => NOW + FAST, offset: () => -FAST }
    );
    await service.claimName(VAULT, "Bob");
    expect(issued).toHaveLength(1);
    expect(issued[0] - NOW).toBeLessThanOrEqual(SIGNATURE_MAX_FUTURE_SKEW_SECONDS);
    expect(issued[0]).toBe(NOW);
  });

  /** 40 parallel claims on an injected clock that starts on an exact second. */
  async function runBurst(): Promise<number[]> {
    const device = { ms: (NOW + FAST) * 1000 };
    const leads: number[] = [];
    const chain = new FakeChain();
    const signer = new FakeSigner(BOB, chain, BOB_KEY);
    const keyring = new MemoryInviteKeyring();
    keyring.set(VAULT, INVITE);
    const fail = async () => {
      throw new Error("not used");
    };
    const service = new StarknetCircleService({
      config: TEST_CONFIG,
      rpc: chain,
      getSigner: () => signer,
      metadata: {
        register: fail,
        view: fail,
        addInviteCode: fail,
        claim: async (_v: string, body: ClaimBody) => {
          const serverNow = Math.floor(device.ms / 1000) - FAST;
          leads.push(body.issuedAt - serverNow);
          return { verified: true };
        },
        serverOffsetSeconds: () => -FAST,
      } as CircleMetadataClient,
      keyring,
      now: () => device.ms / 1000,
      sleep: async (ms) => {
        device.ms += ms;
      },
      warn: () => undefined,
    });
    await Promise.all(Array.from({ length: 40 }, (_, i) => service.claimName(VAULT, `Bob${i}`)));
    return leads;
  }

  it("a burst of 40 rapid writes stays within the server bound", async () => {
    const leads = await runBurst();
    expect(leads).toHaveLength(40);
    expect(Math.max(...leads)).toBeLessThanOrEqual(SIGNATURE_MAX_FUTURE_SKEW_SECONDS);
  });

  // R8 round 5 F4: the wait used to be measured on the real Date.now(). When the real
  // clock sat late in its second (x.667..x.999 s) each wait was too short for the
  // injected clock and the burst failed about one run in three.
  it.each([999, 667, 500, 1, 0])(
    "burst passes when the real Date.now() sits at x.%s s (wait uses the injected clock)",
    async (msIntoSecond) => {
      vi.useFakeTimers({ toFake: ["Date"] });
      try {
        vi.setSystemTime(1_800_000_000_000 + msIntoSecond);
        expect(Date.now() % 1000).toBe(msIntoSecond);
        const leads = await runBurst();
        expect(leads).toHaveLength(40);
        expect(Math.max(...leads)).toBeLessThanOrEqual(SIGNATURE_MAX_FUTURE_SKEW_SECONDS);
      } finally {
        vi.useRealTimers();
      }
    }
  );

  it("msUntilNextSecond follows the given clock, not Date.now()", () => {
    expect(msUntilNextSecond(1_900_000_000)).toBe(1000);
    expect(msUntilNextSecond(1_900_000_000.999)).toBe(1);
    expect(msUntilNextSecond(1_900_000_000.25)).toBe(750);
    expect(msUntilNextSecond(Number.NaN)).toBe(1000);
    expect(msUntilNextSecond(Number.POSITIVE_INFINITY)).toBe(1000);
  });

  it("missing or garbage offset -> the device clock as before", async () => {
    for (const offset of [undefined, () => null, () => Number.NaN, () => 1.5, () => {
      throw new Error("boom");
    }]) {
      const issued: number[] = [];
      const { service } = claimService(
        async (_v, body) => {
          issued.push(body.issuedAt);
          return { verified: true };
        },
        { deviceNow: () => NOW + FAST, offset: offset as (() => number | null) | undefined }
      );
      await service.claimName(VAULT, "Bob");
      expect(issued).toEqual([NOW + FAST]);
    }
  });

  it("end to end: HttpMetadataClient header -> service signs on the server clock", async () => {
    const device = { now: NOW + FAST };
    const client = new HttpMetadataClient("", () => device.now);
    const bodies: ClaimBody[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        bodies.push(JSON.parse(String(init.body)) as ClaimBody);
        const serverNow = Math.floor(device.now) - FAST;
        const body = bodies[bodies.length - 1];
        if (body.issuedAt - serverNow > SIGNATURE_MAX_FUTURE_SKEW_SECONDS) {
          return jsonResponse(401, { error: "Signature expired." }, { [SERVER_TIME_HEADER]: String(serverNow) });
        }
        return jsonResponse(200, { verified: true }, { [SERVER_TIME_HEADER]: String(serverNow) });
      })
    );
    const chain = new FakeChain();
    const keyring = new MemoryInviteKeyring();
    keyring.set(VAULT, INVITE);
    const service = new StarknetCircleService({
      config: TEST_CONFIG,
      rpc: chain,
      getSigner: () => new FakeSigner(BOB, chain, BOB_KEY),
      metadata: client,
      keyring,
      now: () => device.now,
      sleep: async () => undefined,
      warn: () => undefined,
    });
    // First write: offset unknown, the fast clock is rejected (old behaviour) but teaches the offset.
    await expect(service.claimName(VAULT, "Bob")).rejects.toMatchObject({ status: 401 });
    expect(client.serverOffsetSeconds()).toBe(-FAST);
    device.now += 1;
    await expect(service.claimName(VAULT, "Bob")).resolves.toEqual({ verified: true });
    expect(bodies[1].issuedAt).toBe(NOW + 1);
  });
});
