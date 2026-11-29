import { describe, expect, it } from "vitest";
import {
  assertExactApproveCall,
  buildApproveCall,
  buildContributeMulticall,
  buildMockMintCall,
  combineU256,
  MAX_U256,
  TEST_USDC_MINT_AMOUNT,
} from "../contract/callBuilder";
import {
  ERC20_ENTRYPOINTS,
  MOCK_TOKEN_ENTRYPOINTS,
  VAULT_ENTRYPOINTS,
} from "../contract/names";
import { DEFAULT_VAULT_ADDRESS, MOCK_USDC_ADDRESS } from "../mock";

describe("contract call-builder multicall and exact approve assertions", () => {
  it("builds [approve(vault, exact), contribute(r)] for non-final payers", () => {
    const calls = buildContributeMulticall({
      tokenAddress: MOCK_USDC_ADDRESS,
      vaultAddress: DEFAULT_VAULT_ADDRESS,
      round: 2,
      contributionBaseUnits: "100000000",
      includeReleasePayout: false,
    });

    expect(calls).toHaveLength(2);
    expect(calls[0]).toEqual({
      contractAddress: MOCK_USDC_ADDRESS,
      entrypoint: ERC20_ENTRYPOINTS.approve,
      calldata: [DEFAULT_VAULT_ADDRESS, "100000000", "0"],
    });
    expect(calls[1]).toEqual({
      contractAddress: DEFAULT_VAULT_ADDRESS,
      entrypoint: VAULT_ENTRYPOINTS.contribute,
      calldata: ["2"],
    });

    // Verify u256 round-trip equals exact contribution
    expect(combineU256(calls[0].calldata[1], calls[0].calldata[2])).toBe(
      BigInt("100000000")
    );
  });

  it("bundles [approve(vault, exact), contribute(r), release_payout(r)] for the last payer", () => {
    const calls = buildContributeMulticall({
      tokenAddress: MOCK_USDC_ADDRESS,
      vaultAddress: DEFAULT_VAULT_ADDRESS,
      round: 3,
      contributionBaseUnits: BigInt("250500000"),
      includeReleasePayout: true,
    });

    expect(calls).toHaveLength(3);
    expect(calls[0].entrypoint).toBe(ERC20_ENTRYPOINTS.approve);
    expect(calls[1].entrypoint).toBe(VAULT_ENTRYPOINTS.contribute);
    expect(calls[2]).toEqual({
      contractAddress: DEFAULT_VAULT_ADDRESS,
      entrypoint: VAULT_ENTRYPOINTS.releasePayout,
      calldata: ["3"],
    });

    expect(() =>
      assertExactApproveCall(calls, DEFAULT_VAULT_ADDRESS, "250500000")
    ).not.toThrow();
  });

  it("never permits zero, negative, or unlimited (MAX_U256) approve amounts", () => {
    expect(() =>
      buildApproveCall(MOCK_USDC_ADDRESS, DEFAULT_VAULT_ADDRESS, BigInt(0))
    ).toThrow();
    expect(() =>
      buildApproveCall(MOCK_USDC_ADDRESS, DEFAULT_VAULT_ADDRESS, BigInt(-1))
    ).toThrow();
    expect(() =>
      buildApproveCall(MOCK_USDC_ADDRESS, DEFAULT_VAULT_ADDRESS, MAX_U256)
    ).toThrow();
  });

  it("throws in assertExactApproveCall if approve != contribution or spender mismatches", () => {
    const calls = buildContributeMulticall({
      tokenAddress: MOCK_USDC_ADDRESS,
      vaultAddress: DEFAULT_VAULT_ADDRESS,
      round: 1,
      contributionBaseUnits: "100000000",
      includeReleasePayout: false,
    });

    expect(() =>
      assertExactApproveCall(calls, DEFAULT_VAULT_ADDRESS, "200000000")
    ).toThrow(/must equal exact contribution/i);

    expect(() =>
      assertExactApproveCall(calls, "0x0999", "100000000")
    ).toThrow(/spender does not match/i);
  });

  it("builds MockUSDC mint(recipient, u256) using MOCK_TOKEN_ENTRYPOINTS without touching ERC20_ENTRYPOINTS", () => {
    const recipient = "0x0abc";
    const call = buildMockMintCall(MOCK_USDC_ADDRESS, recipient);
    expect(call).toEqual({
      contractAddress: MOCK_USDC_ADDRESS,
      entrypoint: MOCK_TOKEN_ENTRYPOINTS.mint,
      calldata: [recipient, TEST_USDC_MINT_AMOUNT.toString(10), "0"],
    });
    expect(Object.values(ERC20_ENTRYPOINTS)).not.toContain("mint");
    expect(() => buildMockMintCall(MOCK_USDC_ADDRESS, recipient, BigInt(0))).toThrow();
    expect(() => buildMockMintCall(MOCK_USDC_ADDRESS, recipient, MAX_U256)).toThrow();
  });
});
