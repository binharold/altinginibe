/**
 * XST-4: the /stats page names a network only once the API has answered with `ok`.
 * While loading, on error, or when stats are unavailable (mock mode, no factory) the
 * badge stays neutral so it never claims a network the data did not come from.
 */
export type StatsBadgeKey = "testnetBadge" | "devnetBadge" | "sepoliaBadge";

export type StatsBadgeState =
  | { kind: "loading" }
  | { kind: "unavailable" }
  | { kind: "error" }
  | { kind: "ok"; data: { network: string } };

export function statsBadgeKey(state: StatsBadgeState): StatsBadgeKey {
  if (state.kind !== "ok") return "testnetBadge";
  if (state.data.network === "devnet") return "devnetBadge";
  if (state.data.network === "sepolia") return "sepoliaBadge";
  return "testnetBadge";
}
