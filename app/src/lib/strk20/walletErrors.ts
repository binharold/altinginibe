/**
 * Maps STRK20 Wallet API failures (Ready / Xverse, Wallet API 0.10.4) to the app's
 * transaction error keys. Wallets may throw Error instances or plain `{ code, message }`
 * objects, so both shapes are read. Matching uses the numeric code or the exact
 * "(NAME)" form of the spec message, never a bare word that other errors might contain.
 */
import { CircleTxError, mapTxError, type TxErrorKey } from "../chain/errors";

/**
 * Wallet API error codes (@starknet-io/types-js 0.10.4 wallet-api/errors) that the STRK20
 * methods and the wallet connection can return. UNKNOWN_ERROR (163) is left to the contract
 * and network mapping below: proof generation runs the calls, so its message can carry a
 * vault revert.
 */
export const WALLET_API_ERROR_CODES = {
  NOT_ERC20: 111,
  UNLISTED_NETWORK: 112,
  USER_REFUSED_OP: 113,
  INVALID_REQUEST_PAYLOAD: 114,
  CHAIN_ID_NOT_SUPPORTED: 117,
  NOT_REGISTERED: 118,
  INSUFFICIENT_PRIVATE_BALANCE: 119,
  PRIVACY_LEAK: 120,
  API_VERSION_NOT_SUPPORTED: 162,
} as const;

/**
 * JSON-RPC "method not found": the wallet has no handler for a Wallet API method, for
 * example a wallet that reports 0.10.4 but has no shadow-account support yet. Matched by
 * code only; the bare text is too generic.
 */
export const JSON_RPC_METHOD_NOT_FOUND = -32601;

function readCode(err: unknown): number | null {
  if (!err || typeof err !== "object") return null;
  const e = err as { code?: unknown; data?: { code?: unknown }; cause?: { code?: unknown } };
  for (const candidate of [e.code, e.data?.code, e.cause?.code]) {
    if (typeof candidate === "number" && Number.isInteger(candidate)) return candidate;
  }
  return null;
}

function readMessage(err: unknown): string {
  if (err instanceof Error) return `${err.message} ${String((err as { cause?: unknown }).cause ?? "")}`;
  if (err && typeof err === "object") {
    const e = err as { message?: unknown; error?: unknown };
    if (typeof e.message === "string") return e.message;
    if (typeof e.error === "string") return e.error;
  }
  return typeof err === "string" ? err : "";
}

/** The private-mode key for a wallet failure, or null when it is not a Wallet API error. */
export function strk20WalletErrorKey(err: unknown): TxErrorKey | null {
  const code = readCode(err);
  const message = readMessage(err);
  const is = (name: keyof typeof WALLET_API_ERROR_CODES) =>
    code === WALLET_API_ERROR_CODES[name] || message.includes(`(${name})`);
  if (is("USER_REFUSED_OP")) return "USER_REJECTED";
  if (is("NOT_REGISTERED")) return "PRIVATE_NOT_REGISTERED";
  if (is("INSUFFICIENT_PRIVATE_BALANCE")) return "PRIVATE_INSUFFICIENT_BALANCE";
  if (is("PRIVACY_LEAK")) return "PRIVATE_PRIVACY_LEAK";
  if (is("INVALID_REQUEST_PAYLOAD")) return "PRIVATE_WALLET_BAD_REQUEST";
  if (is("NOT_ERC20")) return "PRIVATE_TOKEN_UNSUPPORTED";
  if (is("UNLISTED_NETWORK")) return "PRIVATE_WRONG_NETWORK";
  if (
    is("API_VERSION_NOT_SUPPORTED") ||
    is("CHAIN_ID_NOT_SUPPORTED") ||
    code === JSON_RPC_METHOD_NOT_FOUND
  ) {
    return "PRIVATE_WALLET_UNSUPPORTED";
  }
  return null;
}

/**
 * CircleTxError for any private-mode failure: Wallet API errors first, then the usual
 * contract-revert / network mapping (proof generation runs the calls, so a vault revert
 * such as ALREADY_PAID surfaces here with its Cairo short string).
 */
export function toPrivateTxError(err: unknown): CircleTxError {
  if (err instanceof CircleTxError) return err;
  const key = strk20WalletErrorKey(err);
  if (key) return new CircleTxError(key, { cause: err });
  const message = readMessage(err);
  return new CircleTxError(mapTxError(err instanceof Error ? err : new Error(message)), { cause: err });
}
