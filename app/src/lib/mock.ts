import type {
  CircleService,
  InviteLookupResult,
  PayContributionResult,
} from "./circleService";
import {
  buildContributeMulticall,
  buildPayArrearsMulticall,
} from "./contract/callBuilder";
import {
  canStartCircle,
  DEFAULT_CIRCLE_ID,
  doesMemberOweRound,
  generateInviteCode,
  getLeaveImpact,
  hasMemberPaidRound,
  isRoundRecipient,
  sameAddr,
  validateCircleName,
} from "./circleRules";
import { CONTRACT_ERRORS } from "./contract/names";
import {
  FIXTURE_MOCK_USDC_ADDRESS,
  resolveFactoryAddress,
  resolveTestnetUsdcAddress,
} from "./contract/network";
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
import {
  newSavingsCircle,
  refreshSavings,
  savingsApprove,
  savingsCancel,
  savingsConfirm,
  savingsContribute,
  savingsDrop,
  savingsLeave,
  savingsRelease,
  savingsSetSchedule,
  savingsStart,
} from "./savings/mockSavings";
import { generateSavingsSchedule } from "./savings/schedule";
import { validateDisplayName } from "./metadata/typedData";
import type {
  Address,
  Circle,
  CircleDetails,
  Contribution,
  CreateCircleInput,
  CreateSavingsCircleInput,
  Member,
  Phase,
  RoundState,
} from "./types";
import { MOCK_USER_ADDRESS } from "./wallet";

// R7 D-8: the real helpers live in circleRules.ts. Re-exported so existing imports
// keep working; production code must import them from "./circleRules" directly.
export {
  canMemberLeave,
  canStartCircle,
  doesMemberOweRound,
  extractInviteCodeFromHash,
  generateInviteCode,
  getAllMembersArrears,
  getLeaveImpact,
  getMemberArrears,
  getMemberSlot,
  getMemberTotalPaidBaseUnits,
  MAX_CIRCLE_NAME_LENGTH,
  validateCircleName,
} from "./circleRules";
export { DEFAULT_CIRCLE_ID };

export const DEFAULT_VAULT_ADDRESS: Address =
  "0x04f1a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e6f708192a3b4c5d0001";
export const DEFAULT_INVITE_CODE = "a3f9c2e81b4d70965e2a8c1f4b7d9e03";

export const MOCK_USDC_ADDRESS: Address = FIXTURE_MOCK_USDC_ADDRESS;


const STORAGE_KEY = "savings-circle-mock-store-v4";


function makeMockAddress(index: number): Address {
  const hex = index.toString(16).padStart(2, "0");
  return `0x02a1b2c3d4e5f60718293a4b5c6d7e8f9a0b1c2d3e4f5a6b7c8d9e0f1a2b3c${hex}`;
}

function makeMockVaultAddress(seed: number): Address {
  const hex = (seed & 0xffffffff).toString(16).padStart(8, "0");
  return `0x04f1a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e6f708192a3b${hex}`;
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

function mockNowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

/** Stores a savings circle and returns it with fresh time-derived fields. */
function saveSavings(details: CircleDetails): CircleDetails {
  const store = readStore();
  writeStore({ ...store, [details.circle.id]: details });
  return refreshSavings(details, mockNowSeconds());
}

function findSavings(circleId: string): CircleDetails {
  const existing = findInStore(readStore(), circleId);
  if (!existing) throw new Error("Circle not found");
  if (existing.circle.mode !== "savings") throw new Error("Not a savings circle");
  return existing;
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

  async getChainTime(): Promise<number> {
    return Math.floor(Date.now() / 1000);
  }

  async getCircle(circleIdOrVault: string): Promise<CircleDetails | null> {
    const store = readStore();
    const found = findInStore(store, circleIdOrVault);
    if (found?.circle.mode === "savings") return refreshSavings(found, mockNowSeconds());
    return found;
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
    // Require a non-empty matching off-chain invite token (A-05).
    const validInviteCode = Boolean(
      inviteCode && inviteCode.trim() === details.circle.inviteCode
    );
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
    const inviteCode = generateInviteCode();
    const cleanCircleName = validateCircleName(input.name);
    const tokenAddress = resolveTestnetUsdcAddress();
    resolveFactoryAddress();

    if (
      !Number.isInteger(input.memberCapacity) ||
      input.memberCapacity < MIN_MEMBER_COUNT ||
      input.memberCapacity > MAX_MEMBER_COUNT
    ) {
      throw new RangeError(
        `${CONTRACT_ERRORS.INVALID_CONFIG}: memberCapacity must be between ${MIN_MEMBER_COUNT} and ${MAX_MEMBER_COUNT}`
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
      throw new Error(`${CONTRACT_ERRORS.INVALID_CONFIG}: Contribution must be greater than zero`);
    }

    const deadlines = generateDeadlines({
      periodKind: input.periodKind,
      roundCount: cleanNames.length,
      homeTimezone: input.homeTimezone,
      firstDeadlineDate: input.firstDeadlineDate,
      localTime: input.localTime,
    });

    const organizerIndex =
      input.organizerSlotIndex !== undefined &&
      Number.isInteger(input.organizerSlotIndex) &&
      input.organizerSlotIndex >= 0 &&
      input.organizerSlotIndex < cleanNames.length
        ? input.organizerSlotIndex
        : 0;

    let placeholderCounter = 20;
    const members: Member[] = cleanNames.map((displayName, idx) => ({
      address:
        idx === organizerIndex
          ? organizerAddress
          : makeMockAddress(placeholderCounter++),
      displayName,
      status: "approved",
      // Organizer auto-confirms initial proposal v1; other members must confirm before start().
      confirmedOrderVersion: idx === organizerIndex ? 1 : 0,
      exitEffectiveRound: 0,
    }));

    const payoutOrder = members.map((m) => m.address);

    const circle: Circle = {
      id,
      vaultAddress,
      inviteCode,
      name: cleanCircleName,
      organizer: organizerAddress,
      token: tokenAddress,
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
      throw new Error(`${CONTRACT_ERRORS.WRONG_PHASE}: Circle is no longer accepting join requests`);
    }

    const existingMember = existing.members.find((m) =>
      sameAddr(m.address, member.address)
    );
    if (
      existingMember &&
      (existingMember.status === "pending" || existingMember.status === "approved")
    ) {
      throw new Error(
        `${CONTRACT_ERRORS.BAD_MEMBER}: Address already has a pending request or approved membership`
      );
    }

    const updatedMembers: Member[] = existingMember
      ? existing.members.map((m) =>
          sameAddr(m.address, member.address)
            ? {
                ...m,
                displayName: member.displayName,
                status: "pending" as const,
                confirmedOrderVersion: 0,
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

    // Pending request does NOT change payoutOrder, size, or confirmations.
    const updated: CircleDetails = { ...existing, members: updatedMembers };
    writeStore({ ...store, [existing.circle.id]: updated });
    return updated;
  }

  /** Bulgu 5: idempotent organizer join (only the missing steps run). */
  async ensureOrganizerJoined(circleId: string): Promise<CircleDetails> {
    const existing = findInStore(readStore(), circleId);
    if (!existing) throw new Error("Circle not found");
    const organizer = existing.circle.organizer;
    const own = existing.members.find((m) => sameAddr(m.address, organizer));
    if (own?.status === "approved") return existing;
    if (own?.status !== "pending") {
      await this.requestJoin(circleId, { address: organizer, displayName: own?.displayName ?? "Organizer" });
    }
    return this.approveMember(circleId, organizer);
  }

  async approveMember(
    circleId: string,
    memberAddress: Address
  ): Promise<CircleDetails> {
    const store = readStore();
    const existing = findInStore(store, circleId);
    if (!existing) throw new Error("Circle not found");
    if (existing.circle.mode === "savings") return saveSavings(savingsApprove(existing, memberAddress));
    if (existing.circle.phase !== "Forming") {
      throw new Error(`${CONTRACT_ERRORS.WRONG_PHASE}: Members can only be approved during Forming`);
    }

    const target = existing.members.find((m) =>
      sameAddr(m.address, memberAddress)
    );
    if (!target || target.status !== "pending") {
      throw new Error(`${CONTRACT_ERRORS.BAD_MEMBER}: Pending join request not found`);
    }

    const approvedCount = existing.members.filter(
      (m) => m.status === "approved"
    ).length;
    if (approvedCount >= existing.circle.memberCapacity) {
      throw new Error(`${CONTRACT_ERRORS.FULL}: Circle has reached member capacity`);
    }

    // Per CONTRACT_INTERFACE.md & A-04:
    // Approving a member adds them to the roster, bumps orderVersion, invalidates the
    // proposed payout order & deadlines (NOT auto-appended), and resets all confirmations.
    const updatedMembers = resetConfirmations(
      existing.members.map((m) =>
        sameAddr(m.address, memberAddress) ? { ...m, status: "approved" as const } : m
      )
    );
    const nextApprovedCount = approvedCount + 1;

    const updated: CircleDetails = {
      ...existing,
      circle: {
        ...existing.circle,
        size: nextApprovedCount,
        orderVersion: existing.circle.orderVersion + 1,
        payoutOrder: [],
        deadlines: [],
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
    if (existing.circle.mode === "savings") return saveSavings(savingsDrop(existing, memberAddress, "rejected"));
    if (existing.circle.phase !== "Forming") {
      throw new Error(`${CONTRACT_ERRORS.WRONG_PHASE}: Requests can only be rejected during Forming`);
    }

    const target = existing.members.find((m) =>
      sameAddr(m.address, memberAddress)
    );
    if (!target || target.status !== "pending") {
      throw new Error(`${CONTRACT_ERRORS.BAD_MEMBER}: Pending join request not found`);
    }

    // Rejecting a pending request keeps roster, payoutOrder, and confirmations valid.
    const updatedMembers = existing.members.map((m) =>
      sameAddr(m.address, memberAddress)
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
    if (existing.circle.mode === "savings") return saveSavings(savingsDrop(existing, memberAddress, "removed"));
    if (existing.circle.phase !== "Forming") {
      throw new Error(`${CONTRACT_ERRORS.WRONG_PHASE}: Members can only be removed during Forming`);
    }
    if (sameAddr(existing.circle.organizer, memberAddress)) {
      throw new Error("Organizer cannot be removed");
    }

    const target = existing.members.find((m) =>
      sameAddr(m.address, memberAddress)
    );
    if (!target || target.status !== "approved") {
      throw new Error(`${CONTRACT_ERRORS.BAD_MEMBER}: Approved member not found`);
    }

    // Per CONTRACT_INTERFACE.md: removing an approved member bumps version, invalidates order, resets confirmations.
    const updatedMembers = resetConfirmations(
      existing.members.map((m) =>
        sameAddr(m.address, memberAddress)
          ? { ...m, status: "removed" as const }
          : m
      )
    );
    const nextApprovedCount = updatedMembers.filter(
      (m) => m.status === "approved"
    ).length;

    const updated: CircleDetails = {
      ...existing,
      circle: {
        ...existing.circle,
        size: nextApprovedCount,
        orderVersion: existing.circle.orderVersion + 1,
        payoutOrder: [],
        deadlines: [],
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
      throw new Error(`${CONTRACT_ERRORS.WRONG_PHASE}: Payout order can only be updated during Forming`);
    }

    const approved = existing.members.filter((m) => m.status === "approved");
    if (approved.length < MIN_MEMBER_COUNT || order.length !== approved.length) {
      throw new Error(`${CONTRACT_ERRORS.BAD_ORDER}: Order must be a permutation of all approved members (at least 2)`);
    }
    if (deadlines.length !== order.length) {
      throw new Error(`${CONTRACT_ERRORS.BAD_SCHEDULE}: Deadlines length must match order length`);
    }

    const approvedSet = new Set(approved.map((m) => m.address.toLowerCase()));
    const seen = new Set<string>();
    for (const addr of order) {
      const lower = addr.toLowerCase();
      if (!approvedSet.has(lower) || seen.has(lower)) {
        throw new Error(`${CONTRACT_ERRORS.BAD_ORDER}: Order must contain each approved member exactly once`);
      }
      seen.add(lower);
    }

    const nextVersion = existing.circle.orderVersion + 1;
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
      throw new Error(`${CONTRACT_ERRORS.WRONG_PHASE}: Order can only be confirmed during Forming`);
    }
    const approvedCount = existing.members.filter(
      (m) => m.status === "approved"
    ).length;
    if (
      existing.circle.payoutOrder.length !== approvedCount ||
      existing.circle.payoutOrder.length < MIN_MEMBER_COUNT
    ) {
      throw new Error(`${CONTRACT_ERRORS.BAD_ORDER}: No valid payout order is currently proposed`);
    }
    if (orderVersion !== existing.circle.orderVersion) {
      throw new Error(`${CONTRACT_ERRORS.STALE_VERSION}: Order version mismatch`);
    }

    const target = existing.members.find((m) =>
      sameAddr(m.address, memberAddress)
    );
    if (!target || target.status !== "approved") {
      throw new Error(`${CONTRACT_ERRORS.BAD_MEMBER}: Only approved members can confirm the payout order`);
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
    if (existing.circle.mode === "savings") return saveSavings(savingsStart(existing, mockNowSeconds()));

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

  async cancelCircle(circleId: string): Promise<CircleDetails> {
    const store = readStore();
    const existing = findInStore(store, circleId);
    if (!existing) throw new Error("Circle not found");
    if (existing.circle.mode === "savings") return saveSavings(savingsCancel(existing));
    if (existing.circle.phase !== "Forming") {
      throw new Error(`${CONTRACT_ERRORS.WRONG_PHASE}: Circle can only be cancelled during Forming`);
    }

    const updated: CircleDetails = {
      ...existing,
      circle: {
        ...existing.circle,
        phase: "Cancelled",
        currentRound: 0,
      },
    };
    writeStore({ ...store, [existing.circle.id]: updated });
    return updated;
  }

  async payArrears(
    circleId: string,
    round: number,
    memberAddress: Address
  ): Promise<PayContributionResult> {
    const store = readStore();
    const existing = findInStore(store, circleId);
    if (!existing) throw new Error("Circle not found");
    if (
      existing.circle.phase !== "Active" &&
      existing.circle.phase !== "Completed"
    ) {
      throw new Error(`${CONTRACT_ERRORS.WRONG_PHASE}: Arrears can only be paid when Active or Completed`);
    }

    const roundState = existing.rounds.find((r) => r.round === round);
    if (!roundState || !roundState.settled || roundState.forfeited) {
      throw new Error(`${CONTRACT_ERRORS.WRONG_ROUND}: Round is not a settled payable round`);
    }
    if (!doesMemberOweRound(existing, round, memberAddress)) {
      throw new Error(`${CONTRACT_ERRORS.BAD_MEMBER}: Member is not historically eligible for this round`);
    }
    if (hasMemberPaidRound(existing, round, memberAddress)) {
      throw new Error(`${CONTRACT_ERRORS.ALREADY_PAID}: Arrears already paid for this round`);
    }

    const calls = buildPayArrearsMulticall({
      tokenAddress: existing.circle.token,
      vaultAddress: existing.circle.vaultAddress,
      round,
      contributionBaseUnits: existing.circle.contribution,
    });

    const nowSeconds = Math.floor(Date.now() / 1000);
    const updatedContribution: Contribution = {
      round,
      member: memberAddress,
      paid: true,
      late: true,
      paidAt: nowSeconds,
    };

    const found = existing.contributions.some(
      (c) => c.round === round && sameAddr(c.member, memberAddress)
    );
    const nextContributions = found
      ? existing.contributions.map((c) =>
          c.round === round && sameAddr(c.member, memberAddress)
            ? updatedContribution
            : c
        )
      : [...existing.contributions, updatedContribution];

    // Per CONTRACT_INTERFACE.md: pay_arrears transfers directly to original recipient;
    // round total, collected payer count, and payout_owed remain unchanged.
    writeStore({
      ...store,
      [existing.circle.id]: {
        ...existing,
        contributions: nextContributions,
      },
    });

    return {
      contribution: updatedContribution,
      calls,
      roundSettled: true,
      payoutReleased: roundState.payoutReleased,
    };
  }

  async settleRound(
    circleId: string,
    round: number
  ): Promise<CircleDetails> {
    const store = readStore();
    const existing = findInStore(store, circleId);
    if (!existing) throw new Error("Circle not found");
    if (existing.circle.phase !== "Active") {
      throw new Error(`${CONTRACT_ERRORS.WRONG_PHASE}: Circle is not active`);
    }
    if (round !== existing.circle.currentRound) {
      throw new Error(`${CONTRACT_ERRORS.WRONG_ROUND}: Only the current cursor round can be settled`);
    }
    const targetRound = existing.rounds.find((r) => r.round === round);
    if (!targetRound || targetRound.settled) {
      throw new Error(`${CONTRACT_ERRORS.WRONG_ROUND}: Round is already settled`);
    }

    const payoutOwed = targetRound.forfeited
      ? "0"
      : computePotBaseUnits(
          existing.circle.contribution,
          targetRound.paidCount
        ).toString();

    const nextRounds = existing.rounds.map((r) =>
      r.round === round ? { ...r, settled: true, payoutOwed } : r
    );
    const isLast = round >= existing.circle.size;
    const updated: CircleDetails = {
      ...existing,
      circle: {
        ...existing.circle,
        phase: isLast ? "Completed" : "Active",
        currentRound: isLast ? 0 : round + 1,
      },
      rounds: nextRounds,
    };
    writeStore({ ...store, [existing.circle.id]: updated });
    return updated;
  }

  async closeRound(circleId: string, round: number): Promise<CircleDetails> {
    const settled = await this.settleRound(circleId, round);
    const owed = settled.rounds.find((r) => r.round === round)?.payoutOwed ?? "0";
    return BigInt(owed) > BigInt(0) ? this.releasePayout(circleId, round) : settled;
  }

  async leaveCircle(
    circleId: string,
    memberAddress: Address
  ): Promise<CircleDetails> {
    const store = readStore();
    const existing = findInStore(store, circleId);
    if (!existing) throw new Error("Circle not found");
    if (existing.circle.mode === "savings") return saveSavings(savingsLeave(existing, memberAddress, mockNowSeconds()));

    const impact = getLeaveImpact(existing, memberAddress);
    if (!impact.allowed) {
      throw new Error(`Cannot leave circle: ${impact.reason}`);
    }

    if (existing.circle.phase === "Forming") {
      const target = existing.members.find((m) =>
        sameAddr(m.address, memberAddress)
      );
      const wasApproved = target?.status === "approved";
      const updatedMembers = existing.members.map((m) =>
        sameAddr(m.address, memberAddress)
          ? { ...m, status: "left" as const, confirmedOrderVersion: 0 }
          : m
      );

      // Per CONTRACT_INTERFACE.md: only an approved departure bumps version & invalidates order.
      const finalMembers = wasApproved
        ? resetConfirmations(updatedMembers)
        : updatedMembers;
      const nextApprovedCount = finalMembers.filter(
        (m) => m.status === "approved"
      ).length;

      const updated: CircleDetails = {
        ...existing,
        circle: wasApproved
          ? {
              ...existing.circle,
              size: nextApprovedCount,
              orderVersion: existing.circle.orderVersion + 1,
              payoutOrder: [],
              deadlines: [],
            }
          : existing.circle,
        members: finalMembers,
      };
      writeStore({ ...store, [existing.circle.id]: updated });
      return updated;
    }

    // Active phase exit: member's own slot is strictly after the time-based cursor k.
    // Slot is forfeited, no refunds are issued, and debts through round k remain.
    const exitEffectiveRound = impact.exitEffectiveRound;
    const updatedMembers = existing.members.map((m) =>
      sameAddr(m.address, memberAddress)
        ? { ...m, status: "left" as const, exitEffectiveRound }
        : m
    );

    const updatedRounds = existing.rounds.map((r) => {
      if (sameAddr(r.recipient, memberAddress)) {
        return {
          ...r,
          forfeited: true,
          expectedPayers: 0,
        };
      }
      if (r.round >= exitEffectiveRound) {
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

  savingsAvailable(): boolean {
    return true;
  }

  async createSavingsCircle(
    input: CreateSavingsCircleInput,
    organizerAddress: Address
  ): Promise<CircleDetails> {
    if (
      !Number.isInteger(input.memberCapacity) ||
      input.memberCapacity < MIN_MEMBER_COUNT ||
      input.memberCapacity > MAX_MEMBER_COUNT
    ) {
      throw new Error(
        `${CONTRACT_ERRORS.INVALID_CONFIG}: memberCapacity must be between ${MIN_MEMBER_COUNT} and ${MAX_MEMBER_COUNT}`
      );
    }
    const store = readStore();
    const nowMs = Date.now();
    const id = `savings-${nowMs.toString(36)}`;
    const schedule = generateSavingsSchedule({
      periodKind: input.periodKind,
      roundCount: input.roundCount,
      homeTimezone: input.homeTimezone,
      firstDeadlineDate: input.firstDeadlineDate,
      localTime: input.localTime,
      unlockDelayDays: input.unlockDelayDays,
    });
    resolveFactoryAddress();
    const details = newSavingsCircle({
      id,
      vaultAddress: makeMockVaultAddress(nowMs + Object.keys(store).length + 11),
      inviteCode: generateInviteCode(),
      name: validateCircleName(input.name),
      organizer: organizerAddress,
      organizerName: validateDisplayName(input.organizerDisplayName),
      token: resolveTestnetUsdcAddress(),
      memberCapacity: input.memberCapacity,
      contributionBaseUnits: parseUsdcAmount(input.contributionUsdc),
      periodKind: input.periodKind,
      homeTimezone: input.homeTimezone,
      localTime: input.localTime,
      deadlines: schedule.deadlines,
      unlockAt: schedule.unlockAt,
    });
    return saveSavings(details);
  }

  async finishSavingsSetup(circleId: string): Promise<CircleDetails> {
    return refreshSavings(findSavings(circleId), mockNowSeconds());
  }

  async setSavingsSchedule(circleId: string, deadlines: number[], unlockAt: number): Promise<CircleDetails> {
    return saveSavings(savingsSetSchedule(findSavings(circleId), deadlines, unlockAt));
  }

  async confirmSavingsSchedule(
    circleId: string,
    memberAddress: Address,
    scheduleVersion: number
  ): Promise<CircleDetails> {
    return saveSavings(savingsConfirm(findSavings(circleId), memberAddress, scheduleVersion));
  }

  async contributeSavings(circleId: string, round: number, memberAddress: Address): Promise<CircleDetails> {
    return saveSavings(savingsContribute(findSavings(circleId), round, memberAddress, mockNowSeconds()));
  }

  async releaseSavings(circleId: string, memberAddress: Address): Promise<CircleDetails> {
    return saveSavings(savingsRelease(findSavings(circleId), memberAddress, mockNowSeconds()));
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
    // Off-chain invite token is carried in the URL fragment (#t=...) so it is never sent to servers or logs (A-05).
    return `${base}/join/${encodeURIComponent(vaultAddress)}#t=${encodeURIComponent(inviteCode)}`;
  }
}

export const circleService = new MockCircleService();

/**
 * Returns the circles currently held in this browser's mock session store.
 * Device-local only (simulated preview equivalent of InviteKeyring.listVaults).
 */
export function listLocalMockCircles(): Array<{
  id: string;
  name: string;
  phase: Phase;
}> {
  const store = readStore();
  return Object.values(store).map((details) => ({
    id: details.circle.id,
    name: details.circle.name,
    phase: details.circle.phase,
  }));
}
