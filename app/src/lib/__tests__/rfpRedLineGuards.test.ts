import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import pkg from "../../../package.json";

/**
 * Static guards for two RFP red lines that no contract or browser test can see in the app
 * code ("The rules that keep it legal", docs/RFP_EVIDENCE.md):
 * - 6: no yield on pooled money, no sellable credits or points. The app has no DeFi,
 *   lending, staking or swap dependency and calls no such API.
 * - 3: the platform never picks the payout order. Randomness exists only for secrets and
 *   retry jitter, in an explicit allow-list; a new use must be reviewed and added here.
 * Message wording for both is checked in securityBoundaries.test.ts (Test 22).
 */

const SRC = path.resolve(__dirname, "../..");

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== "__tests__") out.push(...sourceFiles(full));
    } else if (/\.(ts|tsx)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

const FILES = sourceFiles(SRC).map((file) => ({
  rel: path.relative(SRC, file).split(path.sep).join("/"),
  text: fs.readFileSync(file, "utf8"),
}));

/** Lending, yield, staking, DEX and points protocols on Starknet (SDK package or name). */
const DEFI = /vesu|endur|nostra|zklend|ekubo|avnu|jediswap|myswap|haiko|nimbora|strkfarm|troves|opus-|carmine/i;

describe("RFP red line 6: no yield, lending, staking, swap or points in the app", () => {
  it("has no DeFi protocol among the app's direct dependencies", () => {
    const names = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((name) => DEFI.test(name))).toEqual([]);
  });

  it("imports no DeFi protocol package and calls no stake, lend, borrow or swap API", () => {
    expect(FILES.length).toBeGreaterThan(50);
    const hits: string[] = [];
    for (const { rel, text } of FILES) {
      for (const m of text.matchAll(/(?:from\s+|import\s*\(?\s*|require\(\s*)["']([^"']+)["']/g)) {
        if (DEFI.test(m[1])) hits.push(`${rel}: import ${m[1]}`);
      }
      for (const m of text.matchAll(/\.(stake|unstake|lend|borrow|swap|claimRewards?)\s*\(/g)) {
        hits.push(`${rel}: .${m[1]}(`);
      }
    }
    expect(hits).toEqual([]);
  });
});

describe("RFP red line 3: no draw of the payout order", () => {
  it("uses randomness only in the reviewed places, none of which touches the payout order", () => {
    // file -> why it needs randomness
    const allowed: Record<string, string> = {
      "lib/circleRules.ts": "invite code secret",
      "lib/securityHeaders.ts": "CSP nonce",
      "lib/strk20/claimProof.ts": "private name-claim secret",
      "lib/strk20/privateFlow.ts": "suggested private nickname",
      "lib/metadata/redisStore.ts": "retry back-off jitter",
      "lib/chain/starknetCircleService.ts": "rate-limit retry jitter",
    };
    const users = FILES.filter(({ text }) => /Math\.random\s*\(|getRandomValues\s*\(|randomUUID\s*\(|randomBytes\s*\(/.test(text))
      .map(({ rel }) => rel)
      .sort();
    expect(users).toEqual(Object.keys(allowed).sort());
    // No shuffle helper anywhere: an order is always the organizer's proposal, confirmed by
    // every member on-chain.
    expect(FILES.filter(({ text }) => /shuffle/i.test(text)).map(({ rel }) => rel)).toEqual([]);
  });
});
