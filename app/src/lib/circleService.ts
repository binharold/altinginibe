import type {
  Address,
  CircleDetails,
  Contribution,
  CreateCircleInput,
  Member,
} from "./types";

/**
 * Abstraction over circle state and actions.
 * Backed by mock data in Phase 0; will be replaced with Starknet contract calls in later phases.
 */
export interface CircleService {
  getDefaultCircle(): Promise<CircleDetails>;
  getCircle(circleId: string): Promise<CircleDetails | null>;
  createCircle(
    input: CreateCircleInput,
    organizerAddress: Address
  ): Promise<CircleDetails>;
  joinCircle(circleId: string, member: Member): Promise<CircleDetails>;
  payContribution(
    circleId: string,
    round: number,
    memberAddress: Address
  ): Promise<Contribution>;
  buildInviteUrl(circleId: string, origin?: string): string;
}
