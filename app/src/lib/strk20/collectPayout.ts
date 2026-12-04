import type { RoundInfo } from "../chain/codec";
import { sameFelt } from "../chain/config";
import { CircleTxError } from "../chain/errors";
import type { ChainReceipt } from "../chain/rpc";
import type { CircleSigner } from "../chain/signer";
import type { VaultCheck } from "../chain/vaultPin";
import type { Address, CircleDetails } from "../types";

interface PrivatePayoutReader {
  verifyVault(): Promise<VaultCheck>;
  readSize(): Promise<number>;
  readOrder(): Promise<Address[]>;
  readRoundInfo(round: number): Promise<RoundInfo>;
  readTokenBalance(owner: Address): Promise<bigint>;
  trackSubmission(submit: () => Promise<{ transactionHash: string }>): Promise<ChainReceipt>;
  readDetails(): Promise<CircleDetails>;
}

export async function collectPrivatePayout(
  vault: Address,
  signer: CircleSigner,
  reader: PrivatePayoutReader
): Promise<{ details: CircleDetails; status: "collected" | "releasedElsewhere" }> {
  const shadow = signer.privateShadow;
  if (!shadow || !sameFelt(shadow.vault, vault)) {
    throw new CircleTxError("WRONG_ACCOUNT", {
      message: "Return to private balance needs this circle's private identity",
    });
  }
  const pin = await reader.verifyVault();
  if (!pin.ok || pin.mode !== "rotating") {
    throw new CircleTxError("PRIVATE_CALL_REJECTED", {
      message: "Private mode is only available for rotating circles.",
    });
  }
  // PR1 review O1: the payout order is fixed (proposed_schedule stays frozen after start
  // and a round keeps its recipient even when forfeited), so only this account's own
  // slot(s) are read instead of every round. Check size() first: while Forming or
  // Cancelled, proposed_schedule can already be populated while size() is 0, and
  // round_info(round) would revert with WRONG_ROUND and block shadow balance recovery.
  const [size, order] = await Promise.all([
    reader.readSize(),
    reader.readOrder(),
  ]);
  const ownRounds =
    size > 0
      ? order
          .map((recipient, i) => ({ recipient, round: i + 1 }))
          .filter(({ recipient, round }) => round <= size && sameFelt(recipient, signer.address))
          .map(({ round }) => round)
      : [];
  const infos = await Promise.all(ownRounds.map((round) => reader.readRoundInfo(round)));
  const releaseRounds = infos
    .map((info, i) => ({ info, round: ownRounds[i] }))
    .filter(
      ({ info }) =>
        info.settled &&
        !info.forfeited &&
        info.payoutOwed > BigInt(0) &&
        sameFelt(info.recipient, signer.address)
    )
    .map(({ round }) => round);
  const balance = await reader.readTokenBalance(signer.address);
  if (balance === BigInt(0) && releaseRounds.length === 0) {
    throw new CircleTxError("NOTHING_OWED");
  }
  try {
    await reader.trackSubmission(() =>
      shadow.collectToPrivate(releaseRounds)
    );
  } catch (err) {
    if (!releaseRounds.length || !(err instanceof CircleTxError) || err.key !== "NOTHING_OWED") {
      throw err;
    }
    const details = await reader.readDetails();
    const released = details.rounds.some(
      (round) => releaseRounds.includes(round.round) && round.settled && !round.forfeited &&
        sameFelt(round.recipient, signer.address) && round.payoutOwed === "0"
    );
    if (!released) throw err;
    // The next attempt will build from fresh state and requires another user action.
    return { details, status: "releasedElsewhere" };
  }
  return { details: await reader.readDetails(), status: "collected" };
}
