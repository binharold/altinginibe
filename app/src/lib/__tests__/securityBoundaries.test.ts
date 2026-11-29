import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import enMessages from "../../../messages/en.json";
import {
  buildSmsShareUrl,
  buildTelegramShareUrl,
  buildWhatsAppShareUrl,
} from "../share";

function collectFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "__tests__") continue;
      out.push(...collectFiles(full));
    } else if (entry.isFile() && /\.(ts|tsx)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

describe("static security, privacy, red-line, and PWA guards (Tests 8, 13, 17, 22, 23)", () => {
  it("Test 8: no file under src/ imports a private-key signer or starkCurve signing API", () => {
    const srcDir = path.resolve(__dirname, "../..");
    const files = collectFiles(srcDir);
    expect(files.length).toBeGreaterThan(0);

    const forbidden = [
      /\bnew\s+Account\s*\(/,
      /ec\.starkCurve\.sign/,
      /\bPRIVATE_KEY\b/,
      /\bSEED_PHRASE\b/,
    ];

    // Single audited exception: the devnet local test wallet builds an Account from
    // the devnet's own runtime fixture keys (never bundled, never NEXT_PUBLIC_).
    const devnetWallet = path.join("lib", "wallets", "devnetWallet.ts");

    for (const file of files) {
      const content = fs.readFileSync(file, "utf8");
      const rel = path.relative(srcDir, file);
      if (rel === devnetWallet) {
        expect(content).toContain("devnet_getConfig");
        expect(content).toContain("devnet_getPredeployedAccounts");
        expect(content).toMatch(/config\.network !== "devnet"/);
        expect(content).not.toMatch(/NEXT_PUBLIC_[A-Z_]*KEY/);
        expect(content).not.toMatch(/0x[0-9a-fA-F]{60,}/);
        continue;
      }
      for (const pattern of forbidden) {
        expect(content, `${rel} matched ${pattern}`).not.toMatch(
          pattern
        );
      }
    }
  });

  it("Test 17 (A-05): pre-sign-in join page does not render payoutOrder, member displayNames, or vault deposit address", () => {
    const joinPagePath = path.resolve(__dirname, "../../app/join/[id]/page.tsx");
    const source = fs.readFileSync(joinPagePath, "utf8");
    const jsxSection = source.slice(source.lastIndexOf("return ("));

    expect(source).not.toContain("circle.payoutOrder");
    expect(source).not.toContain("members.map");
    expect(jsxSection).not.toContain("displayName");
    expect(jsxSection).not.toContain("vaultAddress");
    expect(source).toContain("extractInviteCodeFromHash");
  });

  it("Test 22 (A-19): messages/en.json contains no red-line wording (lottery, raffle, shuffle, random, bid, auction, yield, interest, APY, %)", () => {
    const values: string[] = [];
    const walk = (obj: unknown) => {
      if (typeof obj === "string") {
        values.push(obj);
      } else if (obj && typeof obj === "object") {
        for (const v of Object.values(obj)) walk(v);
      }
    };
    walk(enMessages);

    for (const text of values) {
      // Allow only the explicit red-line disclaimer ("never a percentage of the pot")
      const normalized = text.replace(/never a percentage/gi, "");
      expect(normalized).not.toMatch(
        /\b(lottery|raffle|shuffle|random|bid|bidding|auction|yield|interest|apy|apr)\b|%/i
      );
    }
  });

  it("Test 23 (A-10): public/sw.js bypasses /api/* and cross-origin requests and documents never caching API/RPC data", () => {
    const swPath = path.resolve(__dirname, "../../../public/sw.js");
    const swSource = fs.readFileSync(swPath, "utf8");

    expect(swSource).toContain('url.pathname.startsWith("/api/")');
    expect(swSource).toContain("url.origin !== self.location.origin");
    expect(swSource.toLowerCase()).toContain("never cache api");
  });

  it("Test 13: share URL builders round-trip &, #, ?, +, newlines, emoji, and RTL text", () => {
    const inviteUrl =
      "https://circle.example.com/join/0x04f1#t=a3f9c2e81b4d70965e2a8c1f4b7d9e03";
    const complexText =
      "Join جمعية العائلة 🎉 & save #together? +100 USDC/mo\n" + inviteUrl;

    const wa = new URL(buildWhatsAppShareUrl(complexText));
    expect(wa.searchParams.get("text")).toBe(complexText);

    const tg = new URL(buildTelegramShareUrl(inviteUrl, "Join جمعية العائلة 🎉"));
    expect(tg.searchParams.get("url")).toBe(inviteUrl);
    expect(tg.searchParams.get("text")).toBe("Join جمعية العائلة 🎉");

    const sms = buildSmsShareUrl(complexText);
    expect(decodeURIComponent(sms.slice("sms:?&body=".length))).toBe(complexText);
  });
});
