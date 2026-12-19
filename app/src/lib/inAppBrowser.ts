/**
 * Detects the built-in browsers of social and chat apps (Facebook, Instagram, TikTok, …) and
 * plain app web views. Invite links are usually opened from a chat, and inside these browsers
 * passkeys (WebAuthn in Cartridge's sign-in frame) and pop-up sign-in often do not work, and a
 * passkey or invite code saved there is not shared with the phone's own browser.
 *
 * The result only adds an "open this in your browser" hint. Nothing is blocked on it, so a
 * wrong guess never stops anyone from signing in.
 */

export type InAppBrowserKind =
  | "facebook"
  | "instagram"
  | "tiktok"
  | "snapchat"
  | "line"
  | "linkedin"
  | "wechat"
  | "android-webview"
  | "ios-webview";

const NAMED: ReadonlyArray<[InAppBrowserKind, RegExp]> = [
  // Facebook and Messenger (FBAN/FBAV on iOS, FB_IAB on Android).
  ["facebook", /\bFBAN\/|\bFBAV\/|\bFB_IAB\b|\bFBIOS\b/],
  ["instagram", /\bInstagram\b/],
  ["tiktok", /\bmusical_ly\b|\bBytedanceWebview\b|\bTikTok\b/i],
  ["snapchat", /\bSnapchat\b/],
  ["line", /\bLine\/\d/],
  ["linkedin", /\bLinkedInApp\b/],
  ["wechat", /\bMicroMessenger\//],
];

/** Android System WebView marks itself with "; wv)" in the platform part of the user agent. */
const ANDROID_WEBVIEW = /\bAndroid\b[^)]*;\s*wv\)/;

/** iPhone, iPad or iPod user agents. */
const IOS = /\b(iPhone|iPad|iPod)\b/;

/**
 * Browsers on iOS that put their own token in the user agent. Safari, Chrome (CriOS),
 * Firefox (FxiOS), Edge (EdgiOS), Opera (OPiOS) and the Google app (GSA) all add "Safari/".
 */
const IOS_BROWSER = /\bSafari\/|\bCriOS\/|\bFxiOS\/|\bEdgiOS\/|\bOPiOS\//;

/**
 * @param userAgent navigator.userAgent
 * @param standalone true when the page runs as the installed home-screen app (its iOS user
 *   agent has no "Safari/" token but passkeys work there)
 */
export function detectInAppBrowser(
  userAgent: string | null | undefined,
  standalone = false
): InAppBrowserKind | null {
  const ua = typeof userAgent === "string" ? userAgent.slice(0, 1024) : "";
  if (!ua) return null;
  for (const [kind, pattern] of NAMED) {
    if (pattern.test(ua)) return kind;
  }
  if (ANDROID_WEBVIEW.test(ua)) return "android-webview";
  if (!standalone && IOS.test(ua) && !IOS_BROWSER.test(ua)) return "ios-webview";
  return null;
}

/** Browser-only wrapper: reads the user agent and the installed-app display mode. */
export function currentInAppBrowser(): InAppBrowserKind | null {
  if (typeof window === "undefined" || typeof navigator === "undefined") return null;
  let standalone = false;
  try {
    standalone =
      (navigator as Navigator & { standalone?: boolean }).standalone === true ||
      (typeof window.matchMedia === "function" && window.matchMedia("(display-mode: standalone)").matches);
  } catch {
    standalone = false;
  }
  return detectInAppBrowser(navigator.userAgent, standalone);
}
