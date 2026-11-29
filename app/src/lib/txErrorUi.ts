import { CircleTxError } from "./chain/errors";
import { SessionRefreshError } from "./wallets/session";

export type ActionErrorUi =
  | { kind: "session"; vault: string }
  | { kind: "tx"; key: string };

/**
 * Classifies an error thrown by a circle transaction or forming action into
 * either a passkey session-refresh prompt (`SessionRefreshError`) or a
 * localized `txErrors` key.
 */
export function classifyActionError(
  err: unknown,
  fallbackKey: string = "UNKNOWN"
): ActionErrorUi {
  if (err instanceof SessionRefreshError) {
    return { kind: "session", vault: err.vault };
  }
  if (err instanceof CircleTxError) {
    return { kind: "tx", key: err.key };
  }
  return { kind: "tx", key: fallbackKey };
}
