import type { TypedData } from "starknet";
import type { ContractCall } from "../contract/callBuilder";
import type { Address } from "../types";

/**
 * A connected user account. Implementations: the devnet local test wallet and the
 * Starkzap / Cartridge Controller wallet. The app never holds a user's key in
 * production; only the devnet test wallet signs locally, with a key that the
 * local devnet itself hands out at runtime.
 */
export interface CircleSigner {
  readonly address: Address;
  /** Submits the multicall and returns the transaction hash (not yet confirmed). */
  execute(calls: ContractCall[]): Promise<{ transactionHash: string }>;
  /** SNIP-12 typed-data signature, verified server-side through is_valid_signature. */
  signTypedData(typedData: TypedData): Promise<string[]>;
  /**
   * Set only for a STRK20 shadow account (private mode, beta). Such a signer is keyless:
   * `address` is the per-circle shadow account, `execute` runs through the member's
   * privacy wallet (shadow_account_invoke) and `signTypedData` always throws.
   */
  readonly privateShadow?: PrivateShadowInfo;
}

/** Private-mode identity of one member in one circle (see lib/strk20). */
export interface PrivateShadowInfo {
  /** The only circle this shadow account may act on. */
  readonly vault: Address;
  /** Full shadow commitment for (dapp name, per-circle nonce); public once deployed. */
  readonly commitment: string;
  /**
   * Moves the shadow account's whole token balance back into the member's shielded
   * balance (one open note), releasing the listed rounds' payouts first.
   */
  collectToPrivate(releaseRounds: readonly number[]): Promise<{ transactionHash: string }>;
}

/**
 * "recorded": the chain already shows the user's contribution although this
 * submission failed or lost its receipt (R5-C-02). It is NOT a confirmation of
 * any transaction and never carries a transaction hash.
 */
export type TxStatus = "pending" | "confirmed" | "failed" | "recorded";

export interface TxEvent {
  id: number;
  label: string;
  status: TxStatus;
  /** Only for this submission's own pending/confirmed/failed outcome. */
  transactionHash?: string;
  /** status "recorded": round settlement read from the contract. */
  settlement?: "settled" | "open" | "unknown";
  /** status "recorded": payout release; "unknown" when event history is unavailable. */
  release?: "released" | "notReleased" | "unknown";
  /** i18n key from chain/errors.ts when status is failed. */
  errorKey?: string;
}

type Listener = (event: TxEvent) => void;

/** Tiny event bus so any page can show pending / confirmed / failed transactions. */
class TxStatusBus {
  private listeners = new Set<Listener>();
  private nextId = 1;

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  newId(): number {
    const id = this.nextId;
    this.nextId += 1;
    return id;
  }

  emit(event: TxEvent): void {
    for (const l of this.listeners) l(event);
  }
}

export const txStatusBus = new TxStatusBus();
