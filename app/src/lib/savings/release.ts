import { toCircleTxError } from "../chain/errors";
import type { CircleService } from "../circleService";
import type { Address, CircleDetails } from "../types";
import { savedOfMember } from "./mockSavings";

/**
 * One tap on "Get my savings back". Anyone may release a member's savings to that member, so the
 * keeper or another member can be faster than the page on screen. The vault then answers
 * NOTHING_OWED: when a fresh read confirms that nothing is left for `member`, the fresh circle is
 * shown instead of an error. Nothing is sent a second time.
 */
export async function releaseSavingsOrRefresh(
  service: Pick<CircleService, "releaseSavings" | "getCircle">,
  circleId: string,
  member: Address
): Promise<CircleDetails> {
  try {
    return await service.releaseSavings(circleId, member);
  } catch (err) {
    if (toCircleTxError(err).key !== "NOTHING_OWED") throw err;
    const fresh = await service.getCircle(circleId).catch(() => null);
    if (!fresh || savedOfMember(fresh, member) !== BigInt(0)) throw err;
    return fresh;
  }
}
