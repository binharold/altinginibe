import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { describe, expect, it, vi } from "vitest";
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

  it("uses a generic offline response for navigation and cleans only its own legacy caches", async () => {
    const swPath = path.resolve(__dirname, "../../../public/sw.js");
    type WorkerEvent = Record<string, unknown>;
    const handlers = new Map<string, (event: WorkerEvent) => void>();
    const unreachable = vi.fn().mockRejectedValue(new Error("offline"));
    const removeCache = vi.fn().mockResolvedValue(true);
    vm.runInNewContext(fs.readFileSync(swPath, "utf8"), {
      self: {
        location: { origin: "https://circle.example.com" },
        clients: { claim: vi.fn().mockResolvedValue(undefined) },
        addEventListener: (event: string, fn: (input: WorkerEvent) => void) => handlers.set(event, fn),
      },
      caches: { keys: async () => ["savings-circle-shell-v2", "another-app-v1"], delete: removeCache },
      fetch: unreachable,
      URL,
      Response,
    });

    const waitUntil = vi.fn<(promise: Promise<void>) => void>();
    handlers.get("activate")?.({ waitUntil });
    await waitUntil.mock.calls[0][0];
    expect(removeCache.mock.calls).toEqual([["savings-circle-shell-v2"]]);

    const respondWith = vi.fn<(promise: Promise<Response>) => void>();
    const navigate = (url: string, mode = "navigate") =>
      handlers.get("fetch")?.({ request: { method: "GET", mode, url }, respondWith });
    navigate("https://circle.example.com/api/circles");
    navigate("https://circle.example.com/_next/static/entry.js", "same-origin");
    navigate("https://elsewhere.example/path");
    expect(respondWith).not.toHaveBeenCalled();

    navigate("https://circle.example.com/join/0x123");
    const response = await respondWith.mock.calls[0][0];
    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const page = await response.text();
    expect(page).toContain("You are offline");
    expect(page).not.toContain("0x123");

    // An installed app has no reload button of its own: the page offers one and reloads when the
    // connection returns. Only its one inline script may run (hash in the policy, no
    // 'unsafe-inline'), and it uses location.reload() so an invite's #t= fragment is kept.
    const policy = response.headers.get("content-security-policy") ?? "";
    // Its one inline style is allowed the same way (by hash, never 'unsafe-inline').
    expect(policy).toMatch(
      /^default-src 'none'; script-src 'sha256-[A-Za-z0-9+/]+=*'; style-src 'sha256-[A-Za-z0-9+/]+=*'; frame-ancestors 'none'$/
    );
    expect(policy).not.toContain("unsafe");
    const scripts = [...page.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
    expect(scripts).toHaveLength(1);
    const digest = crypto.createHash("sha256").update(scripts[0], "utf8").digest("base64");
    expect(policy).toContain(`'sha256-${digest}'`);
    expect(page).toContain('<button id="retry" type="button">Try again</button>');

    const listeners = new Map<string, () => void>();
    const reload = vi.fn();
    const elements: Record<string, { textContent: string; addEventListener?: (type: string, fn: () => void) => void }> = {
      title: { textContent: "" },
      body: { textContent: "" },
      retry: { textContent: "", addEventListener: (type, fn) => listeners.set(`retry:${type}`, fn) },
    };
    const documentStub = {
      cookie: "other=1; NEXT_LOCALE=ur",
      documentElement: { lang: "en", dir: "ltr" },
      title: "",
      getElementById: (id: string) => elements[id] ?? null,
    };
    vm.runInNewContext(scripts[0], {
      document: documentStub,
      navigator: { languages: ["en-GB"] },
      addEventListener: (type: string, fn: () => void) => listeners.set(`window:${type}`, fn),
      location: { reload },
    });
    // The app's language cookie wins over the browser's languages; Urdu reads right to left.
    expect(documentStub.documentElement).toEqual({ lang: "ur", dir: "rtl" });
    expect(elements.retry.textContent).toBe("دوبارہ کوشش کریں");
    expect(documentStub.title).toBe(elements.title.textContent);

    // Only the three app languages are chosen; any other cookie value falls back to English.
    for (const cookie of ["NEXT_LOCALE=constructor", "NEXT_LOCALE=xx", ""]) {
      const fallback = { ...documentStub, cookie, documentElement: { lang: "", dir: "" } };
      vm.runInNewContext(scripts[0], {
        document: fallback,
        navigator: { languages: ["de-DE"] },
        addEventListener: () => undefined,
        location: { reload },
      });
      expect(fallback.documentElement).toEqual({ lang: "en", dir: "ltr" });
      expect(elements.title.textContent).toBe("You are offline");
    }
    listeners.get("retry:click")?.();
    listeners.get("window:online")?.();
    expect(reload).toHaveBeenCalledTimes(2);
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
