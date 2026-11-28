import type {
  CircleService,
  InviteLookupResult,
  PayContributionResult,
} from "./circleService";
import { buildContributeMulticall } from "./contract/callBuilder";
import {
  computePotBaseUnits,
  GRACE_SECONDS,
  isLateForDeadline,
  MAX_MEMBER_COUNT,
  MIN_MEMBER_COUNT,
  parseUsdcAmount,
  SECONDS_PER_DAY,
} from "./dates";
import { generateDeadlines } from "./schedule";
import type {
  Address,
  Circle,
  CircleDetails,
  Contribution,
  CreateCircleInput,
  Member,
  MemberArrears,
  Phase,
  RoundState,
} from "./types";
import { MOCK_USER_ADDRESS } from "./wallet";

export const DEFAULT_CIRCLE_ID = "our-circle-001";
export const DEFAULT_VAULT_ADDRESS: Address =
  "0x04f1a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e6f708192a3b4c5d0001";
export const DEFAULT_INVITE_CODE = "fam-2027-mar";

export const MOCK_FACTORY_ADDRESS: Address =
  "0x01fa00000000000000000000000000000000000000000000000000000000c100";
export const MOCK_USDC_ADDRESS: Address =
  "0x053c91253bc9682c04929ca02ed00b3e423f6710d2ee7e0d5ebb06f3ecf368a8";

const STORAGE_KEY = "savings-circle-mock-store-v3";

function makeMockAddress(index: number): Address {
  const hex = index.toString(16).padStart(2, "0");
  return `0x02a1b2c3d4e5f60718293a4b5c6d7e8f9a0b1c2d3e4f5a6b7c8d9e0f1a2b3c${hex}`;
}

function makeMockVaultAddress(seed: number): Address {
  const hex = (seed & 0xffffffff).toString(16).padStart(8, "0");
  return `0x04f1a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e6f708192a3b${hex}`;
}

function sameAddr(a?: Address | null, b?: Address | null): boolean {
  if (!a || !b) return false;
  return a.toLowerCase() === b.toLowerCase();
}

// ---------------------------------------------------------------------------
// Pure domain helpers (shared by UI and tests)
// ---------------------------------------------------------------------------

/** Returns 1-based payout slot for `memberAddress`, or 0 if not in payoutOrder. */
export function getMemberSlot(circle: Circle, memberAddress: Address): number {
  const idx = circle.payoutOrder.findIndex((addr) =>
    sameAddr(addr, memberAddress)
  );
  return idx >= 0 ? idx + 1 : 0;
}

/** True when `memberAddress` is the recipient of 1-based `round` (does not pay this round). */
export function isRoundRecipient(
  circle: Circle,
  round: number,
  memberAddress: Address
): boolean {
  if (round < 1 || round > circle.payoutOrder.length) return false;
  return sameAddr(circle.payoutOrder[round - 1], memberAddress);
}

/** True when `memberAddress` is required to pay 1-based `round`. */
export function doesMemberOweRound(
  details: CircleDetails,
  round: number,
  memberAddress: Address
): boolean {
  const { circle, members } = details;
  if (circle.phase !== "Active" && circle.phase !== "Completed") return false;
  if (round < 1 || round > circle.size) return false;
  if (isRoundRecipient(circle, round, memberAddress)) return false;

  const member = members.find((m) => sameAddr(m.address, memberAddress));
  if (!member) return false;
  if (member.status !== "approved" && member.status !== "left") return false;
  if (member.exitEffectiveRound > 0 && round >= member.exitEffectiveRound) {
    return false;
  }
  return true;
}

/** True when `memberAddress` has already paid 1-based `round`. */
export function hasMemberPaidRound(
  details: CircleDetails,
  round: number,
  memberAddress: Address
): boolean {
  return details.contributions.some(
    (c) => c.round === round && sameAddr(c.member, memberAddress) && c.paid
  );
}

/**
 * Returns unpaid rounds strictly before `circle.currentRound` (arrears) for `memberAddress`.
 * Excludes the member's own recipient round and any rounds after their exitEffectiveRound.
 */
export function getMemberArrears(
  details: CircleDetails,
  memberAddress: Address
): MemberArrears {
  const { circle } = details;
  const maxPastRound =
    circle.phase === "Completed"
      ? circle.size
      : Math.max(0, circle.currentRound - 1);

  const unpaidRounds: number[] = [];
  for (let r = 1; r <= maxPastRound; r += 1) {
    if (
      doesMemberOweRound(details, r, memberAddress) &&
      !hasMemberPaidRound(details, r, memberAddress)
    ) {
      unpaidRounds.push(r);
    }
  }

  const totalOwedBaseUnits = computePotBaseUnits(
    circle.contribution,
    unpaidRounds.length
  ).toString();

  return {
    member: memberAddress,
    unpaidRounds,
    totalOwedBaseUnits,
  };
}

export function getAllMembersArrears(details: CircleDetails): MemberArrears[] {
  return details.circle.payoutOrder
    .map((addr) => getMemberArrears(details, addr))
    .filter((entry) => entry.unpaidRounds.length > 0);
}

/**
 * Exact non-refundable USDC base units already paid by `memberAddress` across all rounds.
 */
export function getMemberTotalPaidBaseUnits(
  details: CircleDetails,
  memberAddress: Address
): bigint {
  const paidCount = details.contributions.filter(
    (c) => sameAddr(c.member, memberAddress) && c.paid
  ).length;
  return computePotBaseUnits(details.circle.contribution, paidCount);
}

export interface CanLeaveResult {
  allowed: boolean;
  reason?:
    | "organizer"
    | "slotNotInFuture"
    | "alreadyLeft"
    | "notActiveOrForming";
}

/**
 * Exit rules:
 * - Forming: any non-organizer approved/pending member can leave.
 * - Active: only allowed while the member's own payout slot is strictly in the future
 *   (slot > currentRound). Slot is forfeited, no refunds, debts remain.
 */
export function canMemberLeave(
  details: CircleDetails,
  memberAddress: Address
): CanLeaveResult {
  const { circle, members } = details;
  const member = members.find((m) => sameAddr(m.address, memberAddress));
  if (!member || member.status === "left" || member.status === "removed") {
    return { allowed: false, reason: "alreadyLeft" };
  }
  if (circle.phase === "Forming") {
    if (sameAddr(circle.organizer, memberAddress)) {
      return { allowed: false, reason: "organizer" };
    }
    return { allowed: true };
  }
  if (circle.phase !== "Active") {
    return { allowed: false, reason: "notActiveOrForming" };
  }
  const slot = getMemberSlot(circle, memberAddress);
  if (slot <= circle.currentRound) {
    return { allowed: false, reason: "slotNotInFuture" };
  }
  return { allowed: true };
}

export interface StartReadiness {
  canStart: boolean;
  confirmedCount: number;
  requiredCount: number;
}

/**
 * Start is enabled only when:
 * - phase === "Forming"
 * - approved members count is in [2, memberCapacity]
 * - orderVersion >= 1 with matching payoutOrder & deadlines length
 * - EVERY approved member has confirmed the current orderVersion
 */
export function canStartCircle(details: CircleDetails): StartReadiness {
  const { circle, members } = details;
  const approved = members.filter((m) => m.status === "approved");
  const requiredCount = approved.length;
  const confirmedCount = approved.filter(
    (m) =>
      circle.orderVersion >= 1 &&
      m.confirmedOrderVersion === circle.orderVersion
  ).length;

  const validSize =
    requiredCount >= MIN_MEMBER_COUNT &&
    requiredCount <= circle.memberCapacity &&
    circle.payoutOrder.length === requiredCount &&
    circle.deadlines.length === requiredCount;

  const canStart =
    circle.phase === "Forming" &&
    circle.orderVersion >= 1 &&
    validSize &&
    confirmedCount === requiredCount;

  return { canStart, confirmedCount, requiredCount };
}

// ---------------------------------------------------------------------------
// Seed data & sessionStorage mock store
// ---------------------------------------------------------------------------

function createInitialSeed(): Record<string, CircleDetails> {
  // Started 2026-12-01T12:00:00Z in Europe/London:
  // Round 1 deadline: Jan 1, 2027 (settled & released to Tariq; Omar missed Round 1 -> arrears)
  // Round 2 deadline: Feb 1, 2027 (current active round; recipient Marisol does not pay)
  // Round 3 deadline: Mar 1, 2027 -> viewer (Amina) payout: March (Mar 1, 2027)
  const startedAt = Date.UTC(2026, 11, 1, 12, 0, 0) / 1000;
  const homeTimezone = "Europe/London";
  const localTime = "12:00";

  const members: Member[] = [
    {
      address: makeMockAddress(1),
      displayName: "Tariq (Organizer)",
      status: "approved",
      confirmedOrderVersion: 1,
      exitEffectiveRound: 0,
    },
    {
      address: makeMockAddress(3),
      displayName: "Marisol",
      status: "approved",
      confirmedOrderVersion: 1,
      exitEffectiveRound: 0,
    },
    {
      address: MOCK_USER_ADDRESS,
      displayName: "You (Amina)",
      status: "approved",
      confirmedOrderVersion: 1,
      exitEffectiveRound: 0,
    },
    {
      address: makeMockAddress(4),
      displayName: "Bilal",
      status: "approved",
      confirmedOrderVersion: 1,
      exitEffectiveRound: 0,
    },
    {
      address: makeMockAddress(5),
      displayName: "Grace",
      status: "approved",
      confirmedOrderVersion: 1,
      exitEffectiveRound: 0,
    },
    {
      address: makeMockAddress(6),
      displayName: "Hana",
      status: "approved",
      confirmedOrderVersion: 1,
      exitEffectiveRound: 0,
    },
    {
      address: makeMockAddress(7),
      displayName: "Omar",
      status: "approved",
      confirmedOrderVersion: 1,
      exitEffectiveRound: 0,
    },
    {
      address: makeMockAddress(8),
      displayName: "Lina",
      status: "approved",
      confirmedOrderVersion: 1,
      exitEffectiveRound: 0,
    },
    {
      address: makeMockAddress(9),
      displayName: "Mateo",
      status: "approved",
      confirmedOrderVersion: 1,
      exitEffectiveRound: 0,
    },
    {
      address: makeMockAddress(10),
      displayName: "Nadia",
      status: "approved",
      confirmedOrderVersion: 1,
      exitEffectiveRound: 0,
    },
  ];

  const payoutOrder = members.map((m) => m.address);
  const deadlines = generateDeadlines({
    periodKind: "Monthly",
    roundCount: members.length,
    homeTimezone,
    firstDeadlineDate: "2027-01-01",
    localTime,
  });

  const circle: Circle = {
    id: DEFAULT_CIRCLE_ID,
    vaultAddress: DEFAULT_VAULT_ADDRESS,
    inviteCode: DEFAULT_INVITE_CODE,
    name: "Our circle",
    organizer: members[0].address,
    token: MOCK_USDC_ADDRESS,
    tokenSymbol: "USDC",
    memberCapacity: members.length,
    size: members.length,
    contribution: "100000000", // 100 USDC (6 decimals)
    periodKind: "Monthly",
    homeTimezone,
    localTime,
    startedAt,
    graceSeconds: GRACE_SECONDS,
    phase: "Active",
    currentRound: 2,
    orderVersion: 1,
    payoutOrder,
    deadlines,
  };

  const r1PaidBase = startedAt + 3 * SECONDS_PER_DAY;
  const r2PaidBase = deadlines[0] + 3 * SECONDS_PER_DAY;

  // Round 1: Tariq (index 0) is recipient and does not pay.
  // Everyone else except Omar (index 6) paid Round 1 -> Omar has 100 USDC arrears.
  const round1Contributions: Contribution[] = members
    .filter((_, idx) => idx !== 0)
    .map((m, i) => {
      if (sameAddr(m.address, members[6].address)) {
        return { round: 1, member: m.address, paid: false, late: true };
      }
      return {
        round: 1,
        member: m.address,
        paid: true,
        late: false,
        paidAt: r1PaidBase + i * 3600,
      };
    });

  // Round 2 (current): Marisol (index 1) is recipient and does not pay.
  // Amina (index 2), Omar (index 6), Mateo (index 8) have not paid Round 2 yet.
  // Grace (index 4) paid late inside the 24h grace window.
  const round2Contributions: Contribution[] = [
    { round: 2, member: members[0].address, paid: true, late: false, paidAt: r2PaidBase },
    { round: 2, member: members[2].address, paid: false, late: false },
    { round: 2, member: members[3].address, paid: true, late: false, paidAt: r2PaidBase + 3600 },
    {
      round: 2,
      member: members[4].address,
      paid: true,
      late: true,
      paidAt: deadlines[1] + 3600,
    },
    { round: 2, member: members[5].address, paid: true, late: false, paidAt: r2PaidBase + 7200 },
    { round: 2, member: members[6].address, paid: false, late: true },
    { round: 2, member: members[7].address, paid: true, late: false, paidAt: r2PaidBase + 10800 },
    { round: 2, member: members[8].address, paid: false, late: false },
    { round: 2, member: members[9].address, paid: true, late: false, paidAt: r2PaidBase + 14400 },
  ];

  const rounds: RoundState[] = deadlines.map((deadline, idx) => {
    const roundNum = idx + 1;
    const recipient = payoutOrder[idx];
    const expectedPayers = members.length - 1;
    if (roundNum === 1) {
      const paidCount = round1Contributions.filter((c) => c.paid).length;
      return {
        round: 1,
        recipient,
        deadline,
        settled: true,
        payoutOwed: computePotBaseUnits(circle.contribution, paidCount).toString(),
        payoutReleased: true,
        expectedPayers,
        paidCount,
      };
    }
    if (roundNum === 2) {
      const paidCount = round2Contributions.filter((c) => c.paid).length;
      return {
        round: 2,
        recipient,
        deadline,
        settled: false,
        payoutOwed: "0",
        payoutReleased: false,
        expectedPayers,
        paidCount,
      };
    }
    return {
      round: roundNum,
      recipient,
      deadline,
      settled: false,
      payoutOwed: "0",
      payoutReleased: false,
      expectedPayers,
      paidCount: 0,
    };
  });

  return {
    [DEFAULT_CIRCLE_ID]: {
      circle,
      members,
      contributions: [...round1Contributions, ...round2Contributions],
      rounds,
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

function findInStore(
  store: Record<string, CircleDetails>,
  circleIdOrVault: string
): CircleDetails | null {
  if (store[circleIdOrVault]) return store[circleIdOrVault];
  const lower = circleIdOrVault.toLowerCase();
  for (const details of Object.values(store)) {
    if (
      details.circle.id.toLowerCase() === lower ||
      details.circle.vaultAddress.toLowerCase() === lower
    ) {
      return details;
    }
  }
  return null;
}

function resetConfirmations(members: Member[]): Member[] {
  return members.map((m) => ({ ...m, confirmedOrderVersion: 0 }));
}

function regenerateDeadlinesForSize(
  circle: Circle,
  nextSize: number
): number[] {
  if (nextSize < MIN_MEMBER_COUNT) return [];
  const firstDeadline = circle.deadlines[0];
  if (!firstDeadline) return [];
  const firstDateIso = new Intl.DateTimeFormat("en-CA", {
    timeZone: circle.homeTimezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(firstDeadline * 1000));

  return generateDeadlines({
    periodKind: circle.periodKind,
    roundCount: nextSize,
    homeTimezone: circle.homeTimezone,
    firstDeadlineDate: firstDateIso,
    localTime: circle.localTime,
  });
}

export class MockCircleService implements CircleService {
  /** Resets the in-memory mock store (useful for tests). */
  reset(): void {
    memoryStore = createInitialSeed();
  }

  async isCircle(vaultAddress: Address): Promise<boolean> {
    const store = readStore();
    return Object.values(store).some((d) =>
      sameAddr(d.circle.vaultAddress, vaultAddress)
    );
  }

  async getDefaultCircle(): Promise<CircleDetails> {
    const store = readStore();
    return store[DEFAULT_CIRCLE_ID] ?? Object.values(store)[0];
  }

  async getCircle(circleIdOrVault: string): Promise<CircleDetails | null> {
    const store = readStore();
    return findInStore(store, circleIdOrVault);
  }

  async getCircleByInvite(
    vaultAddress: Address,
    inviteCode?: string | null
  ): Promise<InviteLookupResult> {
    const verifiedVault = await this.isCircle(vaultAddress);
    if (!verifiedVault) {
      return { verifiedVault: false, validInviteCode: false, details: null };
    }
    const details = await this.getCircle(vaultAddress);
    if (!details) {
      return { verifiedVault: false, validInviteCode: false, details: null };
    }
    const validInviteCode =
      !inviteCode || inviteCode.trim() === details.circle.inviteCode;
    return {
      verifiedVault: true,
      validInviteCode,
      details: validInviteCode ? details : null,
    };
  }

  async createCircle(
    input: CreateCircleInput,
    organizerAddress: Address
  ): Promise<CircleDetails> {
    const store = readStore();
    const nowMs = Date.now();
    const id = `circle-${nowMs.toString(36)}`;
    const vaultAddress = makeMockVaultAddress(
      nowMs + Object.keys(store).length + 7
    );
    const inviteCode = `inv-${(nowMs % 1_000_000).toString(36)}`;

    if (
      !Number.isInteger(input.memberCapacity) ||
      input.memberCapacity < MIN_MEMBER_COUNT ||
      input.memberCapacity > MAX_MEMBER_COUNT
    ) {
      throw new RangeError(
        `memberCapacity must be between ${MIN_MEMBER_COUNT} and ${MAX_MEMBER_COUNT}`
      );
    }

    const cleanNames = input.memberNames
      .map((name) => name.trim())
      .filter((name) => name.length > 0);

    if (
      cleanNames.length < MIN_MEMBER_COUNT ||
      cleanNames.length > input.memberCapacity
    ) {
      throw new Error(
        `Initial member count must be between ${MIN_MEMBER_COUNT} and ${input.memberCapacity}`
      );
    }

    const contributionBaseUnits = parseUsdcAmount(input.contributionUsdc);
    if (BigInt(contributionBaseUnits) <= BigInt(0)) {
      throw new Error("Contribution must be greater than zero");
    }

    const deadlines = generateDeadlines({
      periodKind: input.periodKind,
      roundCount: cleanNames.length,
      homeTimezone: input.homeTimezone,
      firstDeadlineDate: input.firstDeadlineDate,
      localTime: input.localTime,
    });

    const members: Member[] = cleanNames.map((displayName, idx) => ({
      address: idx === 0 ? organizerAddress : makeMockAddress(20 + idx),
      displayName,
      status: "approved",
      // Organizer auto-confirms initial proposal v1; other members must confirm before start().
      confirmedOrderVersion: idx === 0 ? 1 : 0,
      exitEffectiveRound: 0,
    }));

    const payoutOrder = members.map((m) => m.address);

    const circle: Circle = {
      id,
      vaultAddress,
      inviteCode,
      name: input.name.trim(),
      organizer: organizerAddress,
      token: MOCK_USDC_ADDRESS,
      tokenSymbol: "USDC",
      memberCapacity: input.memberCapacity,
      size: members.length,
      contribution: contributionBaseUnits,
      periodKind: input.periodKind,
      homeTimezone: input.homeTimezone,
      localTime: input.localTime,
      startedAt: 0,
      plannedStartAt: input.plannedStartAt,
      graceSeconds: GRACE_SECONDS,
      phase: "Forming",
      currentRound: 0,
      orderVersion: 1,
      payoutOrder,
      deadlines,
    };

    const details: CircleDetails = {
      circle,
      members,
      contributions: [],
      rounds: [],
    };
    writeStore({ ...store, [id]: details });
    return details;
  }

  async requestJoin(
    circleId: string,
    member: { address: Address; displayName: string }
  ): Promise<CircleDetails> {
    const store = readStore();
    const existing = findInStore(store, circleId);
    if (!existing) throw new Error("Circle not found");
    if (existing.circle.phase !== "Forming") {
      throw new Error("Circle is no longer accepting join requests");
    }

    const approvedCount = existing.members.filter(
      (m) => m.status === "approved"
    ).length;
    if (approvedCount >= existing.circle.memberCapacity) {
      throw new Error("Circle has reached member capacity");
    }

    const alreadyIdx = existing.members.findIndex((m) =>
      sameAddr(m.address, member.address)
    );
    const updatedMembers: Member[] =
      alreadyIdx >= 0
        ? existing.members.map((m, idx) =>
            idx === alreadyIdx
              ? {
                  ...m,
                  displayName: member.displayName,
                  status:
                    m.status === "approved"
                      ? ("approved" as const)
                      : ("pending" as const),
                }
              : m
          )
        : [
            ...existing.members,
            {
              address: member.address,
              displayName: member.displayName,
              status: "pending" as const,
              confirmedOrderVersion: 0,
              exitEffectiveRound: 0,
            },
          ];

    const updated: CircleDetails = { ...existing, members: updatedMembers };
    writeStore({ ...store, [existing.circle.id]: updated });
    return updated;
  }

  async approveMember(
    circleId: string,
    memberAddress: Address
  ): Promise<CircleDetails> {
    const store = readStore();
    const existing = findInStore(store, circleId);
    if (!existing) throw new Error("Circle not found");
    if (existing.circle.phase !== "Forming") {
      throw new Error("Members can only be approved during Forming");
    }

    const approvedCount = existing.members.filter(
      (m) => m.status === "approved"
    ).length;
    const target = existing.members.find((m) =>
      sameAddr(m.address, memberAddress)
    );
    if (!target) throw new Error("Member not found");
    if (
      target.status !== "approved" &&
      approvedCount >= existing.circle.memberCapacity
    ) {
      throw new Error("Circle has reached member capacity");
    }

    // Any membership change resets confirmations.
    const updatedMembers = resetConfirmations(
      existing.members.map((m) =>
        sameAddr(m.address, memberAddress) ? { ...m, status: "approved" as const } : m
      )
    );
    const inOrder = existing.circle.payoutOrder.some((a) =>
      sameAddr(a, memberAddress)
    );
    const updatedPayoutOrder = inOrder
      ? existing.circle.payoutOrder
      : [...existing.circle.payoutOrder, target.address];
    const nextSize = updatedPayoutOrder.length;
    const nextDeadlines = regenerateDeadlinesForSize(existing.circle, nextSize);

    const updated: CircleDetails = {
      ...existing,
      circle: {
        ...existing.circle,
        size: nextSize,
        payoutOrder: updatedPayoutOrder,
        deadlines: nextDeadlines,
      },
      members: updatedMembers,
    };
    writeStore({ ...store, [existing.circle.id]: updated });
    return updated;
  }

  async rejectRequest(
    circleId: string,
    memberAddress: Address
  ): Promise<CircleDetails> {
    const store = readStore();
    const existing = findInStore(store, circleId);
    if (!existing) throw new Error("Circle not found");
    if (existing.circle.phase !== "Forming") {
      throw new Error("Requests can only be rejected during Forming");
    }

    const updatedMembers = existing.members.map((m) =>
      sameAddr(m.address, memberAddress) && m.status === "pending"
        ? { ...m, status: "rejected" as const }
        : m
    );
    const updated: CircleDetails = { ...existing, members: updatedMembers };
    writeStore({ ...store, [existing.circle.id]: updated });
    return updated;
  }

  async removeMember(
    circleId: string,
    memberAddress: Address
  ): Promise<CircleDetails> {
    const store = readStore();
    const existing = findInStore(store, circleId);
    if (!existing) throw new Error("Circle not found");
    if (existing.circle.phase !== "Forming") {
      throw new Error("Members can only be removed during Forming");
    }
    if (sameAddr(existing.circle.organizer, memberAddress)) {
      throw new Error("Organizer cannot be removed");
    }

    // Any membership change resets confirmations.
    const updatedMembers = resetConfirmations(
      existing.members.map((m) =>
        sameAddr(m.address, memberAddress)
          ? { ...m, status: "removed" as const }
          : m
      )
    );
    const updatedPayoutOrder = existing.circle.payoutOrder.filter(
      (a) => !sameAddr(a, memberAddress)
    );
    const nextSize = updatedPayoutOrder.length;
    const nextDeadlines = regenerateDeadlinesForSize(existing.circle, nextSize);

    const updated: CircleDetails = {
      ...existing,
      circle: {
        ...existing.circle,
        size: nextSize,
        payoutOrder: updatedPayoutOrder,
        deadlines: nextDeadlines,
      },
      members: updatedMembers,
    };
    writeStore({ ...store, [existing.circle.id]: updated });
    return updated;
  }

  async setPayoutOrder(
    circleId: string,
    order: Address[],
    deadlines: number[]
  ): Promise<CircleDetails> {
    const store = readStore();
    const existing = findInStore(store, circleId);
    if (!existing) throw new Error("Circle not found");
    if (existing.circle.phase !== "Forming") {
      throw new Error("Payout order can only be updated during Forming");
    }

    const approved = existing.members.filter((m) => m.status === "approved");
    if (order.length !== approved.length || deadlines.length !== order.length) {
      throw new Error("Order and deadlines must match approved member count");
    }

    const nextVersion = existing.circle.orderVersion + 1;
    // Bumping order_version requires every approved member to confirm the new version.
    const updatedMembers = resetConfirmations(existing.members);

    const updated: CircleDetails = {
      ...existing,
      circle: {
        ...existing.circle,
        size: order.length,
        orderVersion: nextVersion,
        payoutOrder: [...order],
        deadlines: [...deadlines],
      },
      members: updatedMembers,
    };
    writeStore({ ...store, [existing.circle.id]: updated });
    return updated;
  }

  async confirmOrder(
    circleId: string,
    memberAddress: Address,
    orderVersion: number
  ): Promise<CircleDetails> {
    const store = readStore();
    const existing = findInStore(store, circleId);
    if (!existing) throw new Error("Circle not found");
    if (existing.circle.phase !== "Forming") {
      throw new Error("Order can only be confirmed during Forming");
    }
    if (orderVersion !== existing.circle.orderVersion) {
      throw new Error("Order version mismatch");
    }

    const target = existing.members.find((m) =>
      sameAddr(m.address, memberAddress)
    );
    if (!target || target.status !== "approved") {
      throw new Error("Only approved members can confirm the payout order");
    }

    const updatedMembers = existing.members.map((m) =>
      sameAddr(m.address, memberAddress)
        ? { ...m, confirmedOrderVersion: orderVersion }
        : m
    );

    const updated: CircleDetails = { ...existing, members: updatedMembers };
    writeStore({ ...store, [existing.circle.id]: updated });
    return updated;
  }

  async startCircle(circleId: string): Promise<CircleDetails> {
    const store = readStore();
    const existing = findInStore(store, circleId);
    if (!existing) throw new Error("Circle not found");

    const readiness = canStartCircle(existing);
    if (!readiness.canStart) {
      throw new Error(
        `Cannot start circle: ${readiness.confirmedCount}/${readiness.requiredCount} approved members confirmed`
      );
    }

    const nowSeconds = Math.floor(Date.now() / 1000);
    const size = existing.circle.payoutOrder.length;
    const expectedPayers = size - 1;

    const rounds: RoundState[] = existing.circle.deadlines.map(
      (deadline, idx) => ({
        round: idx + 1,
        recipient: existing.circle.payoutOrder[idx],
        deadline,
        settled: false,
        payoutOwed: "0",
        payoutReleased: false,
        expectedPayers,
        paidCount: 0,
      })
    );

    const round1Recipient = existing.circle.payoutOrder[0];
    const round1Contributions: Contribution[] = existing.circle.payoutOrder
      .filter((addr) => !sameAddr(addr, round1Recipient))
      .map((addr) => ({
        round: 1,
        member: addr,
        paid: false,
        late: false,
      }));

    const updated: CircleDetails = {
      ...existing,
      circle: {
        ...existing.circle,
        size,
        startedAt: nowSeconds,
        phase: "Active",
        currentRound: 1,
      },
      contributions: round1Contributions,
      rounds,
    };

    writeStore({ ...store, [existing.circle.id]: updated });
    return updated;
  }

  async payContribution(
    circleId: string,
    round: number,
    memberAddress: Address
  ): Promise<PayContributionResult> {
    const store = readStore();
    const existing = findInStore(store, circleId);
    if (!existing) throw new Error("Circle not found");
    if (existing.circle.phase !== "Active") {
      throw new Error("Circle is not active");
    }
    if (isRoundRecipient(existing.circle, round, memberAddress)) {
      throw new Error("The round recipient does not pay their own round");
    }
    if (!doesMemberOweRound(existing, round, memberAddress)) {
      throw new Error("Member does not owe this round");
    }
    if (hasMemberPaidRound(existing, round, memberAddress)) {
      throw new Error("Contribution for this round is already paid");
    }

    const roundState = existing.rounds.find((r) => r.round === round);
    if (!roundState) throw new Error(`Round ${round} not found`);

    const remainingBeforePay = roundState.expectedPayers - roundState.paidCount;
    const isLastPayer = remainingBeforePay <= 1 && !roundState.settled;

    // Build and assert the exact multicall (approve == contribution, never unlimited).
    const calls = buildContributeMulticall({
      tokenAddress: existing.circle.token,
      vaultAddress: existing.circle.vaultAddress,
      round,
      contributionBaseUnits: existing.circle.contribution,
      includeReleasePayout: isLastPayer,
    });

    const nowSeconds = Math.floor(Date.now() / 1000);
    const late = isLateForDeadline(nowSeconds, roundState.deadline);

    let updatedContribution: Contribution = {
      round,
      member: memberAddress,
      paid: true,
      late,
      paidAt: nowSeconds,
    };

    const found = existing.contributions.some(
      (c) => c.round === round && sameAddr(c.member, memberAddress)
    );

    const nextContributions = found
      ? existing.contributions.map((c) => {
          if (c.round === round && sameAddr(c.member, memberAddress)) {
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

    const nextPaidCount = roundState.paidCount + 1;
    const roundSettled =
      roundState.settled || nextPaidCount >= roundState.expectedPayers;
    const payoutReleased =
      roundState.payoutReleased || (roundSettled && isLastPayer);
    const payoutOwed = roundSettled
      ? computePotBaseUnits(existing.circle.contribution, nextPaidCount).toString()
      : roundState.payoutOwed;

    const nextRounds = existing.rounds.map((r) =>
      r.round === round
        ? {
            ...r,
            paidCount: nextPaidCount,
            settled: roundSettled,
            payoutOwed,
            payoutReleased,
          }
        : r
    );

    let nextPhase: Phase = existing.circle.phase;
    let nextCurrentRound = existing.circle.currentRound;
    let finalContributions = nextContributions;

    if (
      round === existing.circle.currentRound &&
      roundSettled &&
      !roundState.settled
    ) {
      if (existing.circle.currentRound < existing.circle.size) {
        nextCurrentRound = existing.circle.currentRound + 1;
        const nextRecipient =
          existing.circle.payoutOrder[nextCurrentRound - 1];
        const nextRoundEntries: Contribution[] = existing.circle.payoutOrder
          .filter((addr) => {
            if (sameAddr(addr, nextRecipient)) return false;
            const m = existing.members.find((mem) =>
              sameAddr(mem.address, addr)
            );
            if (!m) return false;
            if (
              m.exitEffectiveRound > 0 &&
              nextCurrentRound >= m.exitEffectiveRound
            ) {
              return false;
            }
            return true;
          })
          .map((addr) => ({
            round: nextCurrentRound,
            member: addr,
            paid: false,
            late: false,
          }));
        finalContributions = [...nextContributions, ...nextRoundEntries];
      } else {
        nextPhase = "Completed";
        nextCurrentRound = 0;
      }
    }

    writeStore({
      ...store,
      [existing.circle.id]: {
        ...existing,
        circle: {
          ...existing.circle,
          phase: nextPhase,
          currentRound: nextCurrentRound,
        },
        contributions: finalContributions,
        rounds: nextRounds,
      },
    });

    return {
      contribution: updatedContribution,
      calls,
      roundSettled,
      payoutReleased,
    };
  }

  async releasePayout(
    circleId: string,
    round: number
  ): Promise<CircleDetails> {
    const store = readStore();
    const existing = findInStore(store, circleId);
    if (!existing) throw new Error("Circle not found");

    const targetRound = existing.rounds.find((r) => r.round === round);
    if (!targetRound || !targetRound.settled || targetRound.payoutReleased) {
      return existing;
    }

    const nextRounds = existing.rounds.map((r) =>
      r.round === round ? { ...r, payoutReleased: true } : r
    );
    const updated: CircleDetails = { ...existing, rounds: nextRounds };
    writeStore({ ...store, [existing.circle.id]: updated });
    return updated;
  }

  async leaveCircle(
    circleId: string,
    memberAddress: Address
  ): Promise<CircleDetails> {
    const store = readStore();
    const existing = findInStore(store, circleId);
    if (!existing) throw new Error("Circle not found");

    const eligibility = canMemberLeave(existing, memberAddress);
    if (!eligibility.allowed) {
      throw new Error(`Cannot leave circle: ${eligibility.reason}`);
    }

    if (existing.circle.phase === "Forming") {
      // Leaving during Forming removes the member and resets confirmations.
      const updatedMembers = resetConfirmations(
        existing.members.map((m) =>
          sameAddr(m.address, memberAddress)
            ? { ...m, status: "left" as const }
            : m
        )
      );
      const updatedPayoutOrder = existing.circle.payoutOrder.filter(
        (a) => !sameAddr(a, memberAddress)
      );
      const nextSize = updatedPayoutOrder.length;
      const nextDeadlines = regenerateDeadlinesForSize(
        existing.circle,
        nextSize
      );

      const updated: CircleDetails = {
        ...existing,
        circle: {
          ...existing.circle,
          size: nextSize,
          payoutOrder: updatedPayoutOrder,
          deadlines: nextDeadlines,
        },
        members: updatedMembers,
      };
      writeStore({ ...store, [existing.circle.id]: updated });
      return updated;
    }

    // Active phase exit: member's own slot is strictly in the future.
    // Slot is forfeited, no refunds are issued, and debts up through currentRound remain.
    const exitEffectiveRound = existing.circle.currentRound + 1;
    const updatedMembers = existing.members.map((m) =>
      sameAddr(m.address, memberAddress)
        ? { ...m, status: "left" as const, exitEffectiveRound }
        : m
    );

    const updatedRounds = existing.rounds.map((r) => {
      if (
        r.round >= exitEffectiveRound &&
        !sameAddr(r.recipient, memberAddress)
      ) {
        return {
          ...r,
          expectedPayers: Math.max(0, r.expectedPayers - 1),
        };
      }
      return r;
    });

    const updated: CircleDetails = {
      ...existing,
      members: updatedMembers,
      rounds: updatedRounds,
    };
    writeStore({ ...store, [existing.circle.id]: updated });
    return updated;
  }

  buildInviteUrl(
    vaultAddress: Address,
    inviteCode: string,
    origin?: string
  ): string {
    const base =
      origin?.replace(/\/$/, "") ||
      process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "") ||
      "https://circle.example.com";
    return `${base}/join/${encodeURIComponent(vaultAddress)}?code=${encodeURIComponent(inviteCode)}`;
  }
}

export const circleService = new MockCircleService();
