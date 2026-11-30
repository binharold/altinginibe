/**
 * Test-only STRK20 fixtures shared by the private-mode (beta) tests.
 */
import { normalizeFelt } from "../chain/config";
import type { ChainReceipt } from "../chain/rpc";
import { STRK20_SEPOLIA, type Strk20Infrastructure } from "../strk20/config";
import { ADDRESS_FORMULA_PROBE } from "../strk20/shadowIdentity";
import type { FakeChain } from "./fakeChain";
import { selector } from "./fakeChain";

/**
 * get_shadow_accounts(0x1234, 0, 1, false) as the live Sepolia anonymizer answered it on
 * 2026-11-30: [len, nonce, address, is_deployed]. The infrastructure check compares it with
 * the app's own derivation, so this pins the formula to live data, not to itself.
 */
export const LIVE_PROBE_ANSWER = [
  "0x1",
  "0x0",
  "0x7b5fb3f8871fd499d8bf54571e4e95f331abf8970452d1b789962e616dc1ecc",
  "0x0",
];

/** Programs the canonical anonymizer: class, pool binding and the address-formula probe. */
export function installAnonymizer(
  chain: FakeChain,
  infra: Strk20Infrastructure = STRK20_SEPOLIA,
  probeAnswer: string[] = LIVE_PROBE_ANSWER
): void {
  chain.classHashes.set(normalizeFelt(infra.anonymizer), infra.anonymizerClassHash);
  chain.classHashes.set(normalizeFelt(infra.pool), infra.poolClassHash);
  chain.setView(infra.anonymizer, "get_privacy_contract", [infra.pool]);
  chain.setView(infra.anonymizer, "get_shadow_accounts", (cd) => {
    const probe = [ADDRESS_FORMULA_PROBE.partial, ADDRESS_FORMULA_PROBE.nonce, "0x1", "0x0"];
    if (cd.length === 4 && cd.every((v, i) => BigInt(v) === BigInt(probe[i]))) return probeAnswer;
    throw new Error("Fake: unexpected get_shadow_accounts call (the app must never send a member's data)");
  });
}

/** A SUCCEEDED join receipt: JoinRequested(member) plus optional token Transfer markers. */
export function joinReceipt(input: {
  hash: string;
  vault: string;
  token: string;
  member: string;
  markers?: Array<{ from?: string; to: string; low?: string; high?: string }>;
  status?: string;
}): ChainReceipt {
  return {
    transactionHash: input.hash,
    executionStatus: input.status ?? "SUCCEEDED",
    events: [
      { fromAddress: input.vault, keys: [selector("JoinRequested"), input.member], data: [] },
      ...(input.markers ?? []).map((m) => ({
        fromAddress: input.token,
        keys: [selector("Transfer"), m.from ?? input.member, m.to],
        data: [m.low ?? "0x0", m.high ?? "0x0"],
      })),
    ],
  };
}
