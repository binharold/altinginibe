import { CONTRACT_ERRORS } from "../contract/names";

/** Circle creation succeeded, but the organizer still needs to finish enrollment. */
export class OrganizerEnrollmentError extends Error {
  constructor(readonly vault: string, cause: unknown) {
    super("Organizer enrollment could not be completed.", { cause });
    this.name = "OrganizerEnrollmentError";
  }
}

export type ContractErrorName = keyof typeof CONTRACT_ERRORS;

/** i18n keys under the `txErrors` namespace in messages/en.json. */
export type TxErrorKey =
  | ContractErrorName
  | "USER_REJECTED"
  | "INSUFFICIENT_BALANCE"
  | "NETWORK"
  | "WRONG_ACCOUNT"
  | "UNKNOWN"
  | PrivateTxErrorKey;

/**
 * STRK20 private mode (beta) failures. Wallet API 0.10.4 codes map to the first three;
 * the others are the app's own fail-closed stops (nothing is sent to the wallet).
 */
export type PrivateTxErrorKey =
  | "PRIVATE_NOT_REGISTERED"
  | "PRIVATE_INSUFFICIENT_BALANCE"
  | "PRIVATE_PRIVACY_LEAK"
  | "PRIVATE_WALLET_UNSUPPORTED"
  | "PRIVATE_WRONG_NETWORK"
  | "PRIVATE_IDENTITY_MISMATCH"
  | "PRIVATE_INFRA_CHANGED"
  | "PRIVATE_CALL_REJECTED";

export const PRIVATE_TX_ERROR_KEYS: readonly PrivateTxErrorKey[] = [
  "PRIVATE_NOT_REGISTERED",
  "PRIVATE_INSUFFICIENT_BALANCE",
  "PRIVATE_PRIVACY_LEAK",
  "PRIVATE_WALLET_UNSUPPORTED",
  "PRIVATE_WRONG_NETWORK",
  "PRIVATE_IDENTITY_MISMATCH",
  "PRIVATE_INFRA_CHANGED",
  "PRIVATE_CALL_REJECTED",
];

function shortStringHex(name: string): string {
  return `0x${Array.from(name, (c) => c.charCodeAt(0).toString(16).padStart(2, "0")).join("")}`;
}

// Longest names first so e.g. "BAD_ORDER" never shadows a longer name sharing a prefix.
const ERROR_PATTERNS: Array<{ name: ContractErrorName; hex: string }> = (
  Object.keys(CONTRACT_ERRORS) as ContractErrorName[]
)
  .sort((a, b) => b.length - a.length)
  .map((name) => ({ name, hex: shortStringHex(name) }));

/**
 * Maps a wallet / RPC failure to a stable error key. Contract reverts are Cairo
 * short strings that RPC nodes report either as text ('WRONG_PHASE') or as the
 * hex felt (0x57524f4e475f5048415345); both forms are recognised.
 */
export function mapTxError(error: unknown): TxErrorKey {
  const message =
    error instanceof Error
      ? `${error.message} ${String((error as { cause?: unknown }).cause ?? "")}`
      : String(error ?? "");
  const lower = message.toLowerCase();

  for (const { name, hex } of ERROR_PATTERNS) {
    if (new RegExp(`\\b${name}\\b`).test(message)) return name;
    if (new RegExp(`${hex}(?![0-9a-f])`).test(lower)) return name;
  }
  if (/user (rejected|aborted|cancel)|rejected by user|user denied/i.test(message)) {
    return "USER_REJECTED";
  }
  if (
    /u256_sub overflow|insufficient (balance|allowance)|ERC20: (insufficient|transfer amount)/i.test(
      message
    )
  ) {
    return "INSUFFICIENT_BALANCE";
  }
  if (/WRONG_ACCOUNT/.test(message)) return "WRONG_ACCOUNT";
  if (/fetch failed|network|ECONNREFUSED|Failed to fetch|timeout/i.test(message)) {
    return "NETWORK";
  }
  return "UNKNOWN";
}

/** Error thrown by the chain service; `key` is the i18n key, `cause` keeps the raw error. */
export class CircleTxError extends Error {
  constructor(
    public readonly key: TxErrorKey,
    options?: { cause?: unknown; message?: string }
  ) {
    super(options?.message ?? key, { cause: options?.cause });
    this.name = "CircleTxError";
  }
}

export function toCircleTxError(error: unknown): CircleTxError {
  if (error instanceof CircleTxError) return error;
  return new CircleTxError(mapTxError(error), { cause: error });
}
