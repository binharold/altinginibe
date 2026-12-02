/**
 * "Not crypto-looking" (owner review R8): amounts read as dollars ("$25", "$25.50"), with one
 * note that they are paid in USDC (1 USDC = $1) and that this test version uses test dollars.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { formatMoney } from "../dates";

const LOCALES = ["en", "ur", "tl"] as const;
type Tree = { [key: string]: string | Tree };

function leaves(tree: Tree, prefix = ""): Array<[string, string]> {
  return Object.entries(tree).flatMap(([key, value]) =>
    typeof value === "string" ? [[`${prefix}${key}`, value] as [string, string]] : leaves(value, `${prefix}${key}.`)
  );
}

function messages(locale: string): Tree {
  return JSON.parse(readFileSync(new URL(`../../../messages/${locale}.json`, import.meta.url), "utf8")) as Tree;
}

describe("money display", () => {
  it("formats 6-decimal USDC base units as dollars", () => {
    expect(formatMoney("25000000")).toBe("$25");
    expect(formatMoney(BigInt(1_250_000))).toBe("$1.25");
    expect(formatMoney("25500000")).toBe("$25.50");
    expect(formatMoney("1234567")).toBe("$1.234567");
    expect(formatMoney("0")).toBe("$0");
    expect(() => formatMoney("-1")).toThrow();
  });

  it.each(LOCALES)("%s: no amount is followed by a token unit any more", (locale) => {
    for (const [key, value] of leaves(messages(locale))) {
      // Kept on purpose: the private-mode balance figure (its {token} is an amount, not a unit) and
      // the public testnet stats page, which reports on-chain USDC totals as USDC.
      if (key === "privateMode.balancesResult" || key === "stats.usdcValue") continue;
      expect(value, key).not.toMatch(/\{amount\} (\{token\}|USDC)|\{token\}/);
    }
  });

  it.each(LOCALES)("%s: the money note names USDC and says these are test dollars", (locale) => {
    const common = messages(locale).common as Tree;
    expect(common.moneyNote).toContain("USDC");
    expect(common.moneyNote).toContain("1 USDC = $1");
    expect(typeof common.testMoneyNote).toBe("string");
  });

  it("the app cannot be pointed at mainnet, so the test-dollar note is always true", async () => {
    const { readChainConfig } = await import("../chain/config");
    expect(() =>
      readChainConfig({ NEXT_PUBLIC_STARKNET_NETWORK: "mainnet" } as unknown as NodeJS.ProcessEnv)
    ).toThrow();
  });
});
