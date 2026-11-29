import type { CircleService } from "./circleService";
import type { CircleDetails } from "./types";

export type CircleLoadResult =
  | { kind: "ok"; details: CircleDetails | null }
  /** The chain configuration is missing or invalid: retrying cannot help. */
  | { kind: "config" }
  /** A read failed (RPC rate limit, timeout, offline): the user can retry. */
  | { kind: "network" };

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
  try {
    const fromQuery = requestedCircleId ? await service.getCircle(requestedCircleId) : null;
    const details = fromQuery ?? (await service.getDefaultCircle());
    return { kind: "ok", details };
  } catch {
    return { kind: "network" };
  }
}
