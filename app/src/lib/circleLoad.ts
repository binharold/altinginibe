import { CircleTxError } from "./chain/errors";
import type { CircleService } from "./circleService";
import type { CircleDetails } from "./types";

export type CircleLoadResult =
  | { kind: "ok"; details: CircleDetails | null }
  /** The chain configuration is missing or invalid: retrying cannot help. */
  | { kind: "config" }
  /** A read failed (RPC rate limit, timeout, offline): the user can retry. */
  | { kind: "network" }
  /**
   * The link names a circle this app could not verify (not a circle of this deployment, or
   * not an address). The chain answered, so this is neither a network error nor "you have no
   * circle yet".
   */
  | { kind: "notFound" };

function isStaleRead(err: unknown): boolean {
  return err instanceof CircleTxError && err.key === "STALE_VERSION";
}

/**
 * Loads the requested circle (or the last used one). Configuration errors come from
 * building the service; every later failure is a read error, not a misconfiguration.
 */
export async function loadCircleForHome(
  getService: () => CircleService,
  requestedCircleId: string | null
): Promise<CircleLoadResult> {
  let service: CircleService;
  try {
    service = getService();
  } catch {
    return { kind: "config" };
  }
  const read = () =>
    requestedCircleId ? service.getCircle(requestedCircleId) : service.getDefaultCircle();
  let details: CircleDetails | null;
  try {
    details = await read();
  } catch (err) {
    // STALE_VERSION: the payout order changed between the reads of one load. The chain is
    // reachable and a fresh read is consistent again, so read once more before showing an error.
    if (!isStaleRead(err)) return { kind: "network" };
    try {
      details = await read();
    } catch {
      return { kind: "network" };
    }
  }
  if (requestedCircleId && details === null) return { kind: "notFound" };
  return { kind: "ok", details };
}

/**
 * Runs `retry` once when the browser reports it is back online. A home screen that failed to
 * load while the phone had no signal reloads by itself instead of waiting for a tap.
 * Returns the unsubscribe function.
 */
export function retryWhenBackOnline(
  target: Pick<EventTarget, "addEventListener" | "removeEventListener"> | undefined,
  retry: () => void
): () => void {
  if (!target) return () => {};
  const onOnline = () => {
    target.removeEventListener("online", onOnline);
    retry();
  };
  target.addEventListener("online", onOnline);
  return () => target.removeEventListener("online", onOnline);
}
