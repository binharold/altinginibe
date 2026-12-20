import { CONTRACT_ERRORS } from "../contract/names";

export type ContractErrorName = keyof typeof CONTRACT_ERRORS;

/** i18n keys under the `txErrors` namespace in messages/en.json. */
export type TxErrorKey =
  | ContractErrorName
  | "USER_REJECTED"
  | "INSUFFICIENT_BALANCE"
  | "NETWORK"
  | "WRONG_ACCOUNT"
  | "UNKNOWN"
  /** The new vault exists but its details are not saved yet (RegistrationPendingError). */
  | "METADATA_PENDING"
  | PrivateTxErrorKey;

/**
 * STRK20 private mode (beta) failures. Wallet API 0.10.4 codes map to NOT_REGISTERED,
 * INSUFFICIENT_BALANCE, PRIVACY_LEAK, WALLET_UNSUPPORTED, WRONG_NETWORK, WALLET_BAD_REQUEST and
 * TOKEN_UNSUPPORTED; the others are the app's own fail-closed stops (nothing is sent to the wallet).
 */
export type PrivateTxErrorKey =
  | "PRIVATE_NOT_REGISTERED"
  | "PRIVATE_INSUFFICIENT_BALANCE"
  | "PRIVATE_PRIVACY_LEAK"
  | "PRIVATE_WALLET_UNSUPPORTED"
  | "PRIVATE_WRONG_NETWORK"
  | "PRIVATE_IDENTITY_MISMATCH"
  | "PRIVATE_INFRA_CHANGED"
  | "PRIVATE_CALL_REJECTED"
  /** Wallet API INVALID_REQUEST_PAYLOAD: the wallet could not process the request; nothing was sent. */
  | "PRIVATE_WALLET_BAD_REQUEST"
  /** Wallet API NOT_ERC20: the wallet does not accept the circle token for private use. */
  | "PRIVATE_TOKEN_UNSUPPORTED";

export const PRIVATE_TX_ERROR_KEYS: readonly PrivateTxErrorKey[] = [
  "PRIVATE_NOT_REGISTERED",
  "PRIVATE_INSUFFICIENT_BALANCE",
  "PRIVATE_PRIVACY_LEAK",
  "PRIVATE_WALLET_UNSUPPORTED",
  "PRIVATE_WRONG_NETWORK",
  "PRIVATE_IDENTITY_MISMATCH",
  "PRIVATE_INFRA_CHANGED",
  "PRIVATE_CALL_REJECTED",
  "PRIVATE_WALLET_BAD_REQUEST",
  "PRIVATE_TOKEN_UNSUPPORTED",
];

function shortStringHexBody(name: string): string {
  return Array.from(name, (c) => c.charCodeAt(0).toString(16).padStart(2, "0")).join("");
}

// Longest names first so e.g. "BAD_ORDER" never shadows a longer name sharing a prefix.
// Precompiled once; hex regex allows zero-padded 64-char Starknet felts (0x000...5752...).
const ERROR_PATTERNS: Array<{ name: ContractErrorName; nameRe: RegExp; hexRe: RegExp }> = (
  Object.keys(CONTRACT_ERRORS) as ContractErrorName[]
)
  .sort((a, b) => b.length - a.length)
  .map((name) => ({
    name,
    nameRe: new RegExp(`\\b${name}\\b`),
    hexRe: new RegExp(`0x0*${shortStringHexBody(name)}(?![0-9a-f])`),
  }));

/**
 * Maps a wallet / RPC failure to a stable error key. Contract reverts are Cairo
 * short strings that RPC nodes report either as text ('WRONG_PHASE') or as the
 * hex felt (0x57524f4e475f5048415345, optionally zero-padded); both forms are recognised.
 */
export function mapTxError(error: unknown): TxErrorKey {
  let message: string;
  if (error instanceof Error) {
    message = `${error.message} ${String((error as { cause?: unknown }).cause ?? "")}`;
  } else if (error && typeof error === "object") {
    const rec = error as { message?: unknown; cause?: unknown; data?: unknown };
    const parts = [rec.message, rec.cause, rec.data].filter((p) => p !== undefined && p !== null);
    message = parts.length > 0 ? parts.map(String).join(" ") : String(error);
  } else {
    message = String(error ?? "");
  }
  const lower = message.toLowerCase();

  for (const { name, nameRe, hexRe } of ERROR_PATTERNS) {
    if (nameRe.test(message)) return name;
    if (hexRe.test(lower)) return name;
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
  if (/fetch failed|network|ECONNREFUSED|Failed to fetch|time(?:d[\s-]?)?out/i.test(message)) {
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
