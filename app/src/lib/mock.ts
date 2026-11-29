import type {
  CircleService,
  InviteLookupResult,
  PayContributionResult,
} from "./circleService";
import {
  buildContributeMulticall,
  buildPayArrearsMulticall,
} from "./contract/callBuilder";
import { CONTRACT_ERRORS } from "./contract/names";
import {
  FIXTURE_FACTORY_ADDRESS,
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
export const DEFAULT_INVITE_CODE = "a3f9c2e81b4d70965e2a8c1f4b7d9e03";

export const MOCK_FACTORY_ADDRESS: Address = FIXTURE_FACTORY_ADDRESS;
export const MOCK_USDC_ADDRESS: Address = FIXTURE_MOCK_USDC_ADDRESS;

export const MAX_CIRCLE_NAME_LENGTH = 60;

const STORAGE_KEY = "savings-circle-mock-store-v4";

/**
 * Generates a 128-bit cryptographically random off-chain invite token (32 hex chars).
 */
export function generateInviteCode(): string {
  const bytes = new Uint8Array(16);
  // The invite code is the only secret behind invite-only access: never fall back
  // to a non-cryptographic generator (F2-REV). Every supported browser and Node has it.
  if (typeof globalThis.crypto === "undefined" || !globalThis.crypto.getRandomValues) {
    throw new Error("A cryptographically secure random generator is required for invite codes.");
  }
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Extracts the off-chain invite code from a URL fragment (`#t=<token>`).
 */
export function extractInviteCodeFromHash(hash: string): string | null {
  if (!hash) return null;
  const trimmed = hash.startsWith("#") ? hash.slice(1) : hash;
  const params = new URLSearchParams(trimmed);
  const token = params.get("t")?.trim();
  return token && token.length > 0 ? token : null;
}

/**
 * Sanitizes and validates a circle name (A-11):
 * - Strips control characters and newlines
 * - Rejects empty strings, names > 60 chars, URLs, HTML tags, or 0x addresses
 */
export function validateCircleName(rawName: string): string {
  const cleaned = rawName.replace(/[\r\n\t\x00-\x1f\x7f]+/g, " ").trim();
  if (cleaned.length === 0) {
    throw new Error("Circle name cannot be empty");
  }
  if (cleaned.length > MAX_CIRCLE_NAME_LENGTH) {
    throw new Error(
      `Circle name must be at most ${MAX_CIRCLE_NAME_LENGTH} characters`
    );
  }
  if (/https?:\/\/|www\./i.test(cleaned)) {
    throw new Error("Circle name cannot contain URLs");
  }
  if (/0x[0-9a-fA-F]{6,}/.test(cleaned)) {
    throw new Error("Circle name cannot contain contract addresses");
  }
  if (/[<>]/.test(cleaned)) {
    throw new Error("Circle name cannot contain angle brackets");
  }
  return cleaned;
}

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
  try {
    return BigInt(a) === BigInt(b);
  } catch {
    return a.toLowerCase() === b.toLowerCase();
  }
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
  const { circle, members, rounds } = details;
  if (circle.phase !== "Active" && circle.phase !== "Completed") return false;
  if (round < 1 || round > circle.size) return false;
  const roundState = rounds.find((r) => r.round === round);
  if (roundState?.forfeited) return false;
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
 * Excludes forfeited rounds, the member's own recipient round and any rounds after their exitEffectiveRound.
 */
export function getMemberArrears(
  details: CircleDetails,
  memberAddress: Address
): MemberArrears {
  const { circle, rounds } = details;
  const maxPastRound =
    circle.phase === "Completed"
      ? circle.size
      : Math.max(0, circle.currentRound - 1);

  const unpaidRounds: number[] = [];
  for (let r = 1; r <= maxPastRound; r += 1) {
    const roundState = rounds.find((rs) => rs.round === r);
    if (roundState && (!roundState.settled || roundState.forfeited)) {
      continue;
    }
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
  const slotRound = details.rounds.find((r) => r.round === slot);
  if (slotRound?.settled) {
    return { allowed: false, reason: "slotNotInFuture" };
  }
  return { allowed: true };
}

export interface LeaveImpact {
  allowed: boolean;
  reason?: CanLeaveResult["reason"];
  phase: Phase;
  /** Exact non-refundable USDC base units already paid by the member (forfeited on Active exit). */
  forfeitedPaidBaseUnits: string;
  /** Exact refund amount returned on exit (always "0" per CONTRACT_INTERFACE.md: no refunds). */
  refundBaseUnits: string;
  /** 1-based payout slot forfeited (0 in Forming). */
  forfeitedSlot: number;
  /** Explicit UTC deadline of the forfeited slot, if any. */
  forfeitedSlotDeadline: number | null;
  /** First exempt round after exit (currentRound + 1 in Active, 0 in Forming). */
  exitEffectiveRound: number;
  /** Unpaid arrears that remain owed after leaving. */
  remainingDebtBaseUnits: string;
}

/**
 * Computes the exact financial and schedule impact of leaving the circle per CONTRACT_INTERFACE.md:
 * - Forming: 0 paid, 0 forfeited, 0 refunded, effective round 0.
 * - Active: no refunds ("0"), all prior paid contributions are forfeited, future payout slot is forfeited,
 *   debts through the current round remain owed.
 */
export function getLeaveImpact(
  details: CircleDetails,
  memberAddress: Address
): LeaveImpact {
  const eligibility = canMemberLeave(details, memberAddress);
  const { circle } = details;
  const totalPaid = getMemberTotalPaidBaseUnits(details, memberAddress);
  const arrears = getMemberArrears(details, memberAddress);

  if (circle.phase === "Forming") {
    return {
      allowed: eligibility.allowed,
      reason: eligibility.reason,
      phase: circle.phase,
      forfeitedPaidBaseUnits: "0",
      refundBaseUnits: "0",
      forfeitedSlot: 0,
      forfeitedSlotDeadline: null,
      exitEffectiveRound: 0,
      remainingDebtBaseUnits: "0",
    };
  }

  const slot = getMemberSlot(circle, memberAddress);
  const slotDeadline =
    slot >= 1 ? (circle.deadlines[slot - 1] ?? null) : null;

  return {
    allowed: eligibility.allowed,
    reason: eligibility.reason,
    phase: circle.phase,
    forfeitedPaidBaseUnits: totalPaid.toString(),
    refundBaseUnits: "0",
    forfeitedSlot: slot,
    forfeitedSlotDeadline: slotDeadline,
    exitEffectiveRound: circle.phase === "Active" ? circle.currentRound + 1 : 0,
    remainingDebtBaseUnits: arrears.totalOwedBaseUnits,
  };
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

  async approveMember(
    circleId: string,
    memberAddress: Address
  ): Promise<CircleDetails> {
    const store = readStore();
    const existing = findInStore(store, circleId);
    if (!existing) throw new Error("Circle not found");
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

    // Active phase exit: member's own slot is strictly in the future.
    // Slot is forfeited, no refunds are issued, and debts up through currentRound remain.
    const exitEffectiveRound = existing.circle.currentRound + 1;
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
