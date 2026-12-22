/**
 * 2026-12-01 audit (aq2) Bulgu 4: names may not carry direction controls (U+202E and friends)
 * or invisible format characters, plain-text outputs strip them from names stored earlier, and
 * the UI isolates names with <bdi> and keeps addresses left-to-right in the Urdu (RTL) layout.
 */
import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it } from "vitest";
import urMessages from "../../../messages/ur.json";
import { MemberIdentityBadge } from "../../components/forming/MemberIdentityBadge";
import { validateCircleName } from "../circleRules";
import { normalizeFelt } from "../chain/config";
import { handleClaim, handleRegister, type MetadataDeps } from "../metadata/handlers";
import { MemoryMetadataStore } from "../metadata/store";
import { buildCircleActionTypedData, sha256Hex, validateDisplayName } from "../metadata/typedData";
import { buildRoundReminderIcs, buildWhatsAppReminderText } from "../reminders";
import { hasHiddenFormatCharacters, stripHiddenFormatCharacters } from "../textSafety";
import { CHAIN_ID, FakeChain, installVault, signTyped, TEST_CONFIG, VAULT } from "./fakeChain";

const RLO = "\u202E";
const REFUSED = [
  "\u202A", "\u202B", "\u202C", "\u202D", RLO, // embeddings and overrides
  "\u2066", "\u2067", "\u2068", "\u2069", // isolates
  "\u200E", "\u200F", "\u061C", // direction marks
  "\u200B", "\uFEFF", "\u2060", "\u00AD", "\u3164", "\u115F", "͏", "᠎", // invisible
];
const KEPT = [
  "Ada",
  "Zeynep Öztürk",
  "Juan dela Cruz",
  "محمد علی",
  "می\u200Cخواهم", // ZWNJ inside a Persian/Urdu word
  "Family \u{1F468}\u200D\u{1F469}\u200D\u{1F467}", // ZWJ emoji sequence
  "Love ❤\uFE0F", // variation selector 16
  "\u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F} fan", // England flag (tag characters)
];

describe("Bulgu 4: direction controls and invisible characters in names", () => {
  it("flags every direction control and invisible filler, but not what real names need", () => {
    for (const ch of REFUSED) {
      expect(hasHiddenFormatCharacters(`Ad${ch}a`), ch.codePointAt(0)!.toString(16)).toBe(true);
    }
    for (const name of KEPT) expect(hasHiddenFormatCharacters(name), name).toBe(false);
  });

  it("both validators refuse them and keep real names unchanged", () => {
    for (const ch of REFUSED) {
      expect(() => validateDisplayName(`A${ch}da`)).toThrow(/invisible or text-direction/);
      expect(() => validateCircleName(`Our ${ch}susu`)).toThrow(/invisible or text-direction/);
    }
    for (const name of KEPT) {
      expect(validateDisplayName(name)).toBe(name);
      expect(validateCircleName(name)).toBe(name);
    }
  });

  it("the server refuses a claim whose name carries U+202E", async () => {
    const chain = new FakeChain();
    const ORG = "0xa11ce";
    const ORG_KEY = "0x5eed";
    chain.addAccount(ORG, ORG_KEY);
    installVault(chain, { organizer: ORG, roster: [ORG] });
    const code = "0123456789abcdef0123456789abcdef";
    const deps: MetadataDeps = { config: TEST_CONFIG, rpc: chain, store: new MemoryMetadataStore(), now: () => 1_900_000_000 };
    const fields = {
      name: "Our susu",
      homeTimezone: "UTC",
      localTime: "12:00",
      inviteCodeHash: await sha256Hex(code),
      organizerName: `Ada${RLO}`,
    };
    const td = buildCircleActionTypedData({ chainId: CHAIN_ID, action: "register", vault: normalizeFelt(VAULT), fields, issuedAt: 1_900_000_000 });
    const res = await handleRegister(
      { vault: VAULT, ...fields, address: ORG, issuedAt: 1_900_000_000, signature: signTyped(td, ORG, ORG_KEY) },
      deps
    );
    expect(res).toEqual({ status: 400, body: { error: "Invalid name." } });
    const claim = await handleClaim(VAULT, { inviteCode: code, address: ORG, displayName: `x${RLO}`, issuedAt: 1_900_000_000, signature: ["0x1", "0x2"] }, deps);
    expect(claim.status).toBe(404); // nothing registered: the RLO name never got in
  });

  it("reminder texts and calendar files never carry a direction control from a stored name", () => {
    const input = {
      circleId: VAULT,
      vaultAddress: VAULT,
      circleName: `Our ${RLO}susu\u2066`,
      round: 1,
      totalRounds: 3,
      contributionBaseUnits: "25000000",
      tokenSymbol: "USDC" as const,
      deadline: 1_900_000_000,
      homeTimezone: "Asia/Karachi",
    };
    const text = buildWhatsAppReminderText(input);
    const ics = buildRoundReminderIcs(input);
    for (const out of [text, ics]) {
      expect(out).not.toMatch(/[\u202A-\u202E\u2066-\u2069]/u);
      expect(out).toContain("Our susu");
    }
    expect(stripHiddenFormatCharacters(`A${RLO}b\u200Cc`)).toBe("Ab\u200Cc");
  });

  it("the member badge isolates the name and keeps the address left-to-right (Urdu layout)", () => {
    const providerProps = { locale: "ur", messages: urMessages, timeZone: "UTC" } as unknown as ComponentProps<
      typeof NextIntlClientProvider
    >;
    const html = renderToStaticMarkup(
      createElement(
        NextIntlClientProvider,
        providerProps,
        createElement(MemberIdentityBadge, {
          member: { address: "0x57d2dfa181d1a798259710db34351ae740453dbb", displayName: "Sam", nameVerified: true, nameSource: "signature" },
          prefix: "#1 · ",
        })
      )
    );
    expect(html).toContain("#1 · <bdi>Sam</bdi>");
    // Raw 0x address stays inside the Details disclosure and keeps dir="ltr" in Urdu (RTL).
    expect(html).toContain("<details");
    expect(html).toMatch(/<p[^>]*dir="ltr"[^>]*>0x57d2dfa181d1a798259710db34351ae740453dbb<\/p>/);
  });
});
