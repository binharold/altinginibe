import { sameAddress } from "./homeActions";
import { getChainCircleService, getCircleService, isChainMode } from "./services";
import type { Circle } from "./types";

export type NavInviteCircle = Pick<Circle, "organizer" | "phase">;

/** Missing, loading and failed reads have no circle snapshot. */
export function canShowNavInvite(address: string | null, circle: NavInviteCircle | null): boolean {
  return circle?.phase === "Forming" && sameAddress(address, circle.organizer);
}

/** Called only after the share screen has successfully resolved its vault. */
export async function readInviteCircle(id: string): Promise<NavInviteCircle | null> {
  try {
    if (!isChainMode()) return (await getCircleService().getCircle(id))?.circle ?? null;
    const service = getChainCircleService();
    const [config, phase] = await Promise.all([service.readVaultConfig(id), service.readPhase(id)]);
    return { organizer: config.organizer, phase };
  } catch {
    return null;
  }
}
