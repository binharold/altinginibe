import { describe, expect, it } from "vitest";
import {
  buildSmsShareUrl,
  buildTelegramShareUrl,
  buildWhatsAppShareUrl,
  canUseWebShare,
} from "../share";

describe("invite share URL builders", () => {
  const inviteUrl = "https://circle.example.com/join/our-circle-001?ref=a&b=2";
  const shareText =
    'Join "Our circle" · 100 USDC/month (10 members) & save #together:\n' +
    inviteUrl;

  it("encodes WhatsApp share text properly", () => {
    const href = buildWhatsAppShareUrl(shareText);
    expect(href.startsWith("https://wa.me/?text=")).toBe(true);
    const parsed = new URL(href);
    expect(parsed.searchParams.get("text")).toBe(shareText);
  });

  it("encodes Telegram share url and text parameters properly", () => {
    const href = buildTelegramShareUrl(inviteUrl, shareText);
    expect(href.startsWith("https://t.me/share/url?url=")).toBe(true);
    const parsed = new URL(href);
    expect(parsed.searchParams.get("url")).toBe(inviteUrl);
    expect(parsed.searchParams.get("text")).toBe(shareText);
  });

  it("encodes SMS body parameter properly", () => {
    const href = buildSmsShareUrl(shareText);
    expect(href.startsWith("sms:?&body=")).toBe(true);
    const bodyParam = href.slice("sms:?&body=".length);
    expect(decodeURIComponent(bodyParam)).toBe(shareText);
    expect(bodyParam).not.toContain("&");
    expect(bodyParam).not.toContain("#");
    expect(bodyParam).not.toContain("\n");
  });

  it("detects Web Share API availability safely", () => {
    expect(canUseWebShare(undefined)).toBe(false);
    expect(canUseWebShare({})).toBe(false);
    expect(canUseWebShare({ share: () => Promise.resolve() })).toBe(true);
  });
});
