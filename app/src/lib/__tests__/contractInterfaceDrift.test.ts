import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildApproveCall,
  buildApproveMemberCall,
  buildCancelCall,
  buildConfirmOrderCall,
  buildContributeCall,
  buildCreateCircleCall,
  buildLeaveCall,
  buildPayArrearsCall,
  buildPayArrearsMulticall,
  buildRejectRequestCall,
  buildReleasePayoutCall,
  buildRemoveMemberCall,
  buildRequestJoinCall,
  buildSetPayoutOrderCall,
  buildSettleRoundCall,
  buildStartCall,
  MAX_U128,
} from "../contract/callBuilder";
import {
  CONTRACT_CONSTANTS,
  CONTRACT_ERRORS,
  CONTRACT_EVENTS,
  FACTORY_ENTRYPOINTS,
  PERIOD_KIND_ENUM,
  PHASE_ENUM,
  VAULT_VIEW_ENTRYPOINTS,
  VAULT_WRITE_ENTRYPOINTS,
} from "../contract/names";
import { FIXTURE_FACTORY_ADDRESS, FIXTURE_MOCK_USDC_ADDRESS } from "../contract/network";
import { DEFAULT_VAULT_ADDRESS } from "../mock";

/**
 * Exact fixture copied from docs/CONTRACT_INTERFACE.md.
 * Any rename or drift in names.ts or callBuilder.ts fails this suite immediately.
 */
const CONTRACT_INTERFACE_FIXTURE = {
  factoryFunctions: [
    "vault_class_hash",
    "token",
    "is_circle",
    "create_circle",
  ],
  vaultViews: [
    "config",
    "organizer",
    "factory",
    "token",
    "phase",
    "size",
    "approved_count",
    "current_round",
    "started_at",
    "grace_seconds",
    "members",
    "order_version",
    "order_hash",
    "proposed_schedule",
    "is_pending",
    "is_member",
    "is_confirmed",
    "slot_of",
    "exit_round",
    "required_payers",
    "payout_owed",
    "round_info",
    "has_paid",
    "owes",
  ],
  vaultWrites: [
    "request_join",
    "approve_member",
    "reject_request",
    "remove_member",
    "set_payout_order",
    "confirm_order",
    "start",
    "leave",
    "cancel",
    "contribute",
    "settle_round",
    "release_payout",
    "pay_arrears",
  ],
  events: [
    "CircleCreated",
    "JoinRequested",
    "RequestRejected",
    "RequestWithdrawn",
    "MemberApproved",
    "MemberRemoved",
    "OrderSet",
    "OrderConfirmed",
    "Started",
    "MemberLeft",
    "Cancelled",
    "Completed",
    "Contributed",
    "RoundSettled",
    "PayoutReleased",
    "ArrearsPaid",
    "RoundSkipped",
  ],
  errors: [
    "INVALID_CONFIG",
    "WRONG_PHASE",
    "ORGANIZER_ONLY",
    "WRONG_ROUND",
    "BAD_MEMBER",
    "FULL",
    "BAD_ORDER",
    "BAD_SCHEDULE",
    "STALE_VERSION",
    "UNCONFIRMED",
    "EXIT_LOCKED",
    "TOO_EARLY",
    "ALREADY_PAID",
    "NOTHING_OWED",
    "TOKEN_FAILED",
    "BAD_AMOUNT",
    "BAD_TICKET",
    "REJECTED",
  ],
} as const;

describe("CONTRACT_INTERFACE.md alignment and drift guard", () => {
  it("matches every factory function name exactly", () => {
    expect(Object.values(FACTORY_ENTRYPOINTS).sort()).toEqual(
      [...CONTRACT_INTERFACE_FIXTURE.factoryFunctions].sort()
    );
  });

  it("matches every vault view name exactly", () => {
    expect(Object.values(VAULT_VIEW_ENTRYPOINTS).sort()).toEqual(
      [...CONTRACT_INTERFACE_FIXTURE.vaultViews].sort()
    );
  });

  it("matches all 13 vault lifecycle write names exactly", () => {
    expect(Object.values(VAULT_WRITE_ENTRYPOINTS).sort()).toEqual(
      [...CONTRACT_INTERFACE_FIXTURE.vaultWrites].sort()
    );
    expect(Object.values(VAULT_WRITE_ENTRYPOINTS)).toHaveLength(13);
  });

  it("matches every event name exactly", () => {
    expect(Object.values(CONTRACT_EVENTS).sort()).toEqual(
      [...CONTRACT_INTERFACE_FIXTURE.events].sort()
    );
  });

  it("matches every error code exactly", () => {
    expect(Object.values(CONTRACT_ERRORS).sort()).toEqual(
      [...CONTRACT_INTERFACE_FIXTURE.errors].sort()
    );
    // Phase 1: every contract error constant is mirrored and NOT_IMPLEMENTED is gone.
    const cairo = fs.readFileSync(
      path.resolve(__dirname, "../../../../contracts/src/errors.cairo"),
      "utf8"
    );
    const cairoErrors = Array.from(
      cairo.matchAll(/pub const ([A-Z_]+): felt252 = '([A-Z_]+)';/g),
      (m) => m[2]
    ).sort();
    expect(cairoErrors.length).toBeGreaterThan(0);
    expect(Object.values(CONTRACT_ERRORS).sort()).toEqual(cairoErrors);
    expect(Object.keys(CONTRACT_ERRORS)).not.toContain("NOT_IMPLEMENTED");
  });

  it("matches enum tags and protocol constants", () => {
    expect(PERIOD_KIND_ENUM).toEqual({ Weekly: 0, Monthly: 1 });
    expect(PHASE_ENUM).toEqual({
      Forming: 0,
      Active: 1,
      Completed: 2,
      Cancelled: 3,
    });
    expect(CONTRACT_CONSTANTS.MIN_MEMBERS).toBe(2);
    expect(CONTRACT_CONSTANTS.MAX_MEMBERS).toBe(30);
    expect(CONTRACT_CONSTANTS.GRACE_SECONDS).toBe(86_400);
    expect(CONTRACT_CONSTANTS.USDC_DECIMALS).toBe(6);
  });

  it("encodes create_circle with (u16 capacity, u128 contribution, PeriodKind) in 3 felts", () => {
    const call = buildCreateCircleCall(
      FIXTURE_FACTORY_ADDRESS,
      10,
      "100000000",
      "Monthly"
    );
    expect(call.entrypoint).toBe("create_circle");
    expect(call.calldata).toEqual(["10", "100000000", "1"]);

    // Contribution > u128::MAX must be rejected
    expect(() =>
      buildCreateCircleCall(
        FIXTURE_FACTORY_ADDRESS,
        10,
        MAX_U128 + BigInt(1),
        "Weekly"
      )
    ).toThrow(/u128/i);
  });

  it("validates u16 bounds for round arguments and u256 encoding for ERC-20 approve", () => {
    expect(buildContributeCall(DEFAULT_VAULT_ADDRESS, 1).calldata).toEqual(["1"]);
    expect(buildSettleRoundCall(DEFAULT_VAULT_ADDRESS, 2).calldata).toEqual(["2"]);
    expect(buildReleasePayoutCall(DEFAULT_VAULT_ADDRESS, 3).calldata).toEqual(["3"]);
    expect(buildPayArrearsCall(DEFAULT_VAULT_ADDRESS, 4).calldata).toEqual(["4"]);

    expect(() => buildContributeCall(DEFAULT_VAULT_ADDRESS, 0)).toThrow();
    expect(() => buildContributeCall(DEFAULT_VAULT_ADDRESS, 65_536)).toThrow();

    const approve = buildApproveCall(
      FIXTURE_MOCK_USDC_ADDRESS,
      DEFAULT_VAULT_ADDRESS,
      "100000000"
    );
    expect(approve.calldata).toEqual([DEFAULT_VAULT_ADDRESS, "100000000", "0"]);

    const arrearsMulticall = buildPayArrearsMulticall({
      tokenAddress: FIXTURE_MOCK_USDC_ADDRESS,
      vaultAddress: DEFAULT_VAULT_ADDRESS,
      round: 1,
      contributionBaseUnits: "100000000",
    });
    expect(arrearsMulticall.map((c) => c.entrypoint)).toEqual([
      "approve",
      "pay_arrears",
    ]);
  });

  it("builds all Forming lifecycle calls with exact argument order", () => {
    const m1 = "0x01";
    const m2 = "0x02";
    expect(buildRequestJoinCall(DEFAULT_VAULT_ADDRESS).entrypoint).toBe("request_join");
    expect(buildApproveMemberCall(DEFAULT_VAULT_ADDRESS, m1).calldata).toEqual([m1]);
    expect(buildRejectRequestCall(DEFAULT_VAULT_ADDRESS, m1).calldata).toEqual([m1]);
    expect(buildRemoveMemberCall(DEFAULT_VAULT_ADDRESS, m1).calldata).toEqual([m1]);
    expect(
      buildSetPayoutOrderCall(DEFAULT_VAULT_ADDRESS, [m1, m2], [1700000000, 1700604800])
        .calldata
    ).toEqual(["2", m1, m2, "2", "1700000000", "1700604800"]);
    expect(buildConfirmOrderCall(DEFAULT_VAULT_ADDRESS, 2).calldata).toEqual(["2"]);
    expect(buildStartCall(DEFAULT_VAULT_ADDRESS).calldata).toEqual([]);
    expect(buildLeaveCall(DEFAULT_VAULT_ADDRESS).calldata).toEqual([]);
    expect(buildCancelCall(DEFAULT_VAULT_ADDRESS).calldata).toEqual([]);
  });
});
