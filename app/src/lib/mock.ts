import type { CircleService } from "./circleService";
import {
  GRACE_SECONDS,
  isContributionLate,
  MIN_MEMBER_COUNT,
  MONTHLY_PERIOD_SECONDS,
  parseUsdcAmount,
  SECONDS_PER_DAY,
} from "./dates";
import type {
  Address,
  Circle,
  CircleDetails,
  Contribution,
  CreateCircleInput,
  Member,
} from "./types";
import { MOCK_USER_ADDRESS } from "./wallet";

export const DEFAULT_CIRCLE_ID = "our-circle-001";
export const MOCK_USDC_ADDRESS: Address =
  "0x053c91253bc9682c04929ca02ed00b3e423f6710d2ee7e0d5ebb06f3ecf368a8";

const STORAGE_KEY = "savings-circle-mock-store-v2";

function makeMockAddress(index: number): Address {
  const hex = index.toString(16).padStart(2, "0");
  return `0x02a1b2c3d4e5f60718293a4b5c6d7e8f9a0b1c2d3e4f5a6b7c8d9e0f1a2b3c${hex}`;
}

function createInitialSeed(): Record<string, CircleDetails> {
  // 2027-01-01T12:00:00Z -> slot 1 deadline Jan 31, slot 2 (user's payout) deadline Mar 2 (March).
  const startedAt = 1_798_804_800;

  const members: Member[] = [
    { address: makeMockAddress(1), displayName: "Tariq (Organizer)", approved: true, exitEffectiveRound: 0 },
    { address: MOCK_USER_ADDRESS, displayName: "You (Amina)", approved: true, exitEffectiveRound: 0 },
    { address: makeMockAddress(3), displayName: "Marisol", approved: true, exitEffectiveRound: 0 },
    { address: makeMockAddress(4), displayName: "Bilal", approved: true, exitEffectiveRound: 0 },
    { address: makeMockAddress(5), displayName: "Grace", approved: true, exitEffectiveRound: 0 },
    { address: makeMockAddress(6), displayName: "Hana", approved: true, exitEffectiveRound: 0 },
    { address: makeMockAddress(7), displayName: "Omar", approved: true, exitEffectiveRound: 0 },
    { address: makeMockAddress(8), displayName: "Lina", approved: true, exitEffectiveRound: 0 },
    { address: makeMockAddress(9), displayName: "Mateo", approved: true, exitEffectiveRound: 0 },
    { address: makeMockAddress(10), displayName: "Nadia", approved: true, exitEffectiveRound: 0 },
  ];

  const circle: Circle = {
    id: DEFAULT_CIRCLE_ID,
    name: "Our circle",
    organizer: members[0].address,
    token: MOCK_USDC_ADDRESS,
    tokenSymbol: "USDC",
    memberCount: members.length,
    contribution: "100000000", // 100 USDC (6 decimals)
    periodKind: "Monthly",
    startedAt,
    graceSeconds: GRACE_SECONDS,
    phase: "Active",
    currentRound: 1,
    payoutOrder: members.map((m) => m.address),
  };

  const paidBase = startedAt + 2 * SECONDS_PER_DAY;
  const round1Deadline = startedAt + MONTHLY_PERIOD_SECONDS;
  const contributions: Contribution[] = [
    { round: 1, member: members[0].address, paid: true, late: false, paidAt: paidBase },
    { round: 1, member: members[1].address, paid: false, late: false },
    { round: 1, member: members[2].address, paid: true, late: false, paidAt: paidBase + 3600 },
    { round: 1, member: members[3].address, paid: true, late: false, paidAt: paidBase + 7200 },
    // Paid strictly after round 1 deadline, inside the 86400s grace period.
    { round: 1, member: members[4].address, paid: true, late: true, paidAt: round1Deadline + 3600 },
    { round: 1, member: members[5].address, paid: true, late: false, paidAt: paidBase + 10800 },
    { round: 1, member: members[6].address, paid: false, late: true },
    { round: 1, member: members[7].address, paid: true, late: false, paidAt: paidBase + 14400 },
    { round: 1, member: members[8].address, paid: false, late: false },
    { round: 1, member: members[9].address, paid: true, late: false, paidAt: paidBase + 18000 },
  ];

  return {
    [DEFAULT_CIRCLE_ID]: {
      circle,
      members,
      contributions,
    },
  };
}

let memoryStore: Record<string, CircleDetails> = createInitialSeed();

function readStore(): Record<string, CircleDetails> {
  if (typeof window === "undefined") {
    return memoryStore;
  }
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) {
      window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(memoryStore));
      return memoryStore;
    }
    const parsed = JSON.parse(raw) as Record<string, CircleDetails>;
    memoryStore = { ...createInitialSeed(), ...parsed };
    return memoryStore;
  } catch {
    return memoryStore;
  }
}

function writeStore(next: Record<string, CircleDetails>): void {
  memoryStore = next;
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors in private browsing.
    }
  }
}

export class MockCircleService implements CircleService {
  async getDefaultCircle(): Promise<CircleDetails> {
    const store = readStore();
    return store[DEFAULT_CIRCLE_ID] ?? Object.values(store)[0];
  }

  async getCircle(circleId: string): Promise<CircleDetails | null> {
    const store = readStore();
    return store[circleId] ?? null;
  }

  async createCircle(
    input: CreateCircleInput,
    organizerAddress: Address
  ): Promise<CircleDetails> {
    const store = readStore();
    const id = `circle-${Date.now().toString(36)}`;
    const cleanNames = input.memberNames
      .map((name) => name.trim())
      .filter((name) => name.length > 0);

    if (cleanNames.length < MIN_MEMBER_COUNT) {
      throw new Error("A circle requires at least 2 members");
    }

    const contributionBaseUnits = parseUsdcAmount(input.contributionUsdc);
    if (BigInt(contributionBaseUnits) <= BigInt(0)) {
      throw new Error("Contribution must be greater than zero");
    }

    const members: Member[] = cleanNames.map((displayName, idx) => ({
      address: idx === 0 ? organizerAddress : makeMockAddress(20 + idx),
      displayName,
      approved: idx === 0,
      exitEffectiveRound: 0,
    }));

    const circle: Circle = {
      id,
      name: input.name.trim(),
      organizer: organizerAddress,
      token: MOCK_USDC_ADDRESS,
      tokenSymbol: "USDC",
      memberCount: members.length,
      contribution: contributionBaseUnits,
      periodKind: input.periodKind,
      startedAt: 0,
      plannedStartAt: input.plannedStartAt,
      graceSeconds: GRACE_SECONDS,
      phase: "Forming",
      currentRound: 0,
      payoutOrder: members.map((m) => m.address),
    };

    const details: CircleDetails = { circle, members, contributions: [] };
    writeStore({ ...store, [id]: details });
    return details;
  }

  async joinCircle(circleId: string, member: Member): Promise<CircleDetails> {
    const store = readStore();
    const existing = store[circleId] ?? store[DEFAULT_CIRCLE_ID];
    const alreadyPresent = existing.members.some(
      (m) => m.address.toLowerCase() === member.address.toLowerCase()
    );

    const updatedMembers = alreadyPresent
      ? existing.members.map((m) =>
          m.address.toLowerCase() === member.address.toLowerCase()
            ? {
                ...m,
                displayName: member.displayName,
                approved: true,
                exitEffectiveRound: 0,
              }
            : m
        )
      : [...existing.members, { ...member, approved: true, exitEffectiveRound: 0 }];

    const updatedPayoutOrder = alreadyPresent
      ? existing.circle.payoutOrder
      : [...existing.circle.payoutOrder, member.address];

    const updatedContributions =
      alreadyPresent || existing.circle.currentRound === 0
        ? existing.contributions
        : [
            ...existing.contributions,
            {
              round: existing.circle.currentRound,
              member: member.address,
              paid: false,
              late: false,
            },
          ];

    const updated: CircleDetails = {
      circle: {
        ...existing.circle,
        memberCount: Math.max(existing.circle.memberCount, updatedMembers.length),
        payoutOrder: updatedPayoutOrder,
      },
      members: updatedMembers,
      contributions: updatedContributions,
    };

    writeStore({ ...store, [existing.circle.id]: updated });
    return updated;
  }

  async payContribution(
    circleId: string,
    round: number,
    memberAddress: Address
  ): Promise<Contribution> {
    const store = readStore();
    const existing = store[circleId] ?? store[DEFAULT_CIRCLE_ID];
    const nowSeconds = Math.floor(Date.now() / 1000);
    const late =
      existing.circle.startedAt > 0 && round >= 1
        ? isContributionLate(
            nowSeconds,
            existing.circle.startedAt,
            existing.circle.periodKind,
            round
          )
        : false;

    let updatedContribution: Contribution = {
      round,
      member: memberAddress,
      paid: true,
      late,
      paidAt: nowSeconds,
    };

    const found = existing.contributions.some(
      (c) =>
        c.round === round &&
        c.member.toLowerCase() === memberAddress.toLowerCase()
    );

    const nextContributions = found
      ? existing.contributions.map((c) => {
          if (
            c.round === round &&
            c.member.toLowerCase() === memberAddress.toLowerCase()
          ) {
            updatedContribution = {
              ...c,
              paid: true,
              late: c.late || late,
              paidAt: nowSeconds,
            };
            return updatedContribution;
          }
          return c;
        })
      : [...existing.contributions, updatedContribution];

    writeStore({
      ...store,
      [existing.circle.id]: {
        ...existing,
        contributions: nextContributions,
      },
    });

    return updatedContribution;
  }

  buildInviteUrl(circleId: string, origin?: string): string {
    const base =
      origin?.replace(/\/$/, "") ||
      process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "") ||
      "https://circle.example.com";
    return `${base}/join/${encodeURIComponent(circleId)}`;
  }
}

export const circleService: CircleService = new MockCircleService();
