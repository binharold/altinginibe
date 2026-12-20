import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import enMessages from "../../../messages/en.json";
import tlMessages from "../../../messages/tl.json";
import urMessages from "../../../messages/ur.json";
import { copyText } from "../clipboard";
import { detectInAppBrowser } from "../inAppBrowser";

const SRC = path.resolve(__dirname, "../..");
const read = (rel: string) => readFileSync(path.join(SRC, rel), "utf8");

// Synthetic user agents in the shape each app sends.
const UA = {
  safariIphone:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
  chromeIphone:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/126.0.6478.54 Mobile/15E148 Safari/604.1",
  firefoxIphone:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/127.0 Mobile/15E148 Safari/605.1.15",
  chromeAndroid:
    "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36",
  samsungAndroid:
    "Mozilla/5.0 (Linux; Android 14; SM-S921B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/25.0 Chrome/121.0.0.0 Mobile Safari/537.36",
  desktopChrome:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
  instagramIphone:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 330.0.0.0.0 (iPhone15,2; iOS 17_5; en_US; en; scale=3.00; 1179x2556)",
  facebookIphone:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/470.0.0.0;FBBV/1;FBDV/iPhone15,2;FBMD/iPhone;FBSN/iOS;FBSV/17.5;FBSS/3;FBLC/en_US]",
  facebookAndroid:
    "Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/AP2A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/126.0.0.0 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/470.0.0.0;]",
  tiktokAndroid:
    "Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/AP2A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/126.0.0.0 Mobile Safari/537.36 musical_ly_2023405030 BytedanceWebview/d8a21c6",
  lineIphone:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Safari Line/14.9.0",
  androidWebview:
    "Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/AP2A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/126.0.0.0 Mobile Safari/537.36",
  iosWebview:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148",
};

describe("in-app browser detection", () => {
  it("names the chat and social app browsers where passkeys often fail", () => {
    expect(detectInAppBrowser(UA.instagramIphone)).toBe("instagram");
    expect(detectInAppBrowser(UA.facebookIphone)).toBe("facebook");
    expect(detectInAppBrowser(UA.facebookAndroid)).toBe("facebook");
    expect(detectInAppBrowser(UA.tiktokAndroid)).toBe("tiktok");
    expect(detectInAppBrowser(UA.lineIphone)).toBe("line");
    expect(detectInAppBrowser(UA.androidWebview)).toBe("android-webview");
    expect(detectInAppBrowser(UA.iosWebview)).toBe("ios-webview");
  });

  it("leaves the phone's own browsers and desktops alone", () => {
    for (const ua of [
      UA.safariIphone,
      UA.chromeIphone,
      UA.firefoxIphone,
      UA.chromeAndroid,
      UA.samsungAndroid,
      UA.desktopChrome,
    ]) {
      expect(detectInAppBrowser(ua), ua).toBeNull();
    }
    expect(detectInAppBrowser("")).toBeNull();
    expect(detectInAppBrowser(undefined)).toBeNull();
  });

  it("does not flag the installed home-screen app, whose iOS user agent has no Safari token", () => {
    expect(detectInAppBrowser(UA.iosWebview, true)).toBeNull();
    // A named in-app browser is still named.
    expect(detectInAppBrowser(UA.instagramIphone, true)).toBe("instagram");
  });

  it("reads at most 1 KB of the user agent", () => {
    expect(detectInAppBrowser(`${"x".repeat(2000)} Instagram`)).toBeNull();
  });
});

describe("copyText", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function fakeDocument(execResult: boolean | "throw") {
    const removed: unknown[] = [];
    const area = {
      value: "",
      style: {} as Record<string, string>,
      setAttribute: vi.fn(),
      focus: vi.fn(),
      select: vi.fn(),
      setSelectionRange: vi.fn(),
      remove: vi.fn(() => removed.push(area)),
    };
    const doc = {
      createElement: vi.fn(() => area),
      body: { appendChild: vi.fn() },
      execCommand: vi.fn(() => {
        if (execResult === "throw") throw new Error("blocked");
        return execResult;
      }),
    };
    return { doc, area, removed };
  }

  it("uses the Clipboard API when it works", async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    const { doc } = fakeDocument(false);
    vi.stubGlobal("document", doc);
    await expect(copyText("https://example.test/join/0x1#t=abc")).resolves.toBe(true);
    expect(writeText).toHaveBeenCalledWith("https://example.test/join/0x1#t=abc");
    expect(doc.execCommand).not.toHaveBeenCalled();
  });

  it("falls back to a hidden text field when the Clipboard API is missing or refused", async () => {
    vi.stubGlobal("navigator", {});
    const missing = fakeDocument(true);
    vi.stubGlobal("document", missing.doc);
    await expect(copyText("link-1")).resolves.toBe(true);
    expect(missing.area.value).toBe("link-1");
    expect(missing.doc.execCommand).toHaveBeenCalledWith("copy");
    expect(missing.removed).toHaveLength(1);

    vi.stubGlobal("navigator", { clipboard: { writeText: vi.fn(async () => Promise.reject(new Error("denied"))) } });
    const refused = fakeDocument(true);
    vi.stubGlobal("document", refused.doc);
    await expect(copyText("link-2")).resolves.toBe(true);
    expect(refused.area.value).toBe("link-2");
  });

  it("reports failure so the screen can ask the user to copy by hand", async () => {
    vi.stubGlobal("navigator", {});
    const refused = fakeDocument(false);
    vi.stubGlobal("document", refused.doc);
    await expect(copyText("link")).resolves.toBe(false);
    expect(refused.removed).toHaveLength(1);

    const throwing = fakeDocument("throw");
    vi.stubGlobal("document", throwing.doc);
    await expect(copyText("link")).resolves.toBe(false);
    expect(throwing.removed).toHaveLength(1);
  });
});

describe("join and invite screens on a phone", () => {
  const join = read("app/join/[id]/page.tsx");
  const invite = read("components/InviteView.tsx");

  it("the join button explains a missing name instead of staying disabled, and the Go key submits", () => {
    expect(join).not.toContain("disabled={joining || joinName.trim().length === 0}");
    expect(join).toMatch(/<form[\s\S]*onSubmit=[\s\S]*handleChainJoin[\s\S]*type="submit"[\s\S]*<\/form>/);
    expect(join).toContain('enterKeyHint="go"');
    expect(join).toContain('t("nameRequired")');
  });

  it("a member who opens the invite again is sent to the circle without a second request", () => {
    expect(join).toMatch(/signedInMember \?[\s\S]*t\("alreadyMember"\)[\s\S]*tInvite\("backToHomeButton"\)/);
    // A returning member is checked before the name is required, so no name is needed.
    const handler = join.slice(join.indexOf("async function handleChainJoin"));
    expect(handler.indexOf("const alreadyIn = isListedMember")).toBeLessThan(handler.indexOf("if (nameMissing) {"));
  });

  it("the in-app browser hint only adds information and is limited to the passkey build", () => {
    expect(join).toContain('wallet.mode === "starkzap" && inAppBrowser');
    expect(join).toMatch(/data-testid="in-app-browser-hint"/);
    // It never disables the passkey button.
    expect(join).not.toMatch(/disabled=\{[^}]*inAppBrowser/);
  });

  it("the invite link copy no longer fails silently", () => {
    expect(invite).toContain("await copyText(inviteUrl)");
    expect(invite).toContain('tCommon("copyFailedHint")');
    expect(invite).not.toContain("navigator.clipboard.writeText");
  });

  it("the new texts exist in every language", () => {
    for (const messages of [enMessages, tlMessages, urMessages]) {
      expect(messages.common.copyFailedHint.length).toBeGreaterThan(0);
      for (const key of ["inAppTitle", "inAppBody", "copyInviteLink", "copiedInviteLink", "nameRequired"] as const) {
        expect(messages.join[key].length, key).toBeGreaterThan(0);
      }
    }
    // A sign-in that did not finish tells the user what to do next.
    expect(enMessages.wallet.cartridgeUnavailable).toContain(enMessages.wallet.signInPasskey);
    expect(tlMessages.wallet.cartridgeUnavailable).toContain(tlMessages.wallet.signInPasskey);
    expect(urMessages.wallet.cartridgeUnavailable).toContain(urMessages.wallet.signInPasskey);
  });
});
