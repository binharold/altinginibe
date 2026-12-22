// The CDN copy in netlify.toml is checked against these defaults in Vitest.
const keychain = "https://x.cartridge.gg";
const profile = "https://profile.cartridge.gg";
const api = "https://api.cartridge.gg";
// @cartridge/controller 0.13.x fetches preset configs and icons from here in the app page.
const staticAssets = "https://static.cartridge.gg";
const enforced = "frame-ancestors 'none'; base-uri 'self'; object-src 'none'";
const webauthn = `(self "${keychain}")`;

/**
 * Invite-only (RFP red line 4): pages that open or show a circle ask search engines not to
 * index them or follow their links. "/" shows a circle (?circle=), /join/* is the invite link
 * itself, /invite/* shows the share link. next.config.ts sends these on page responses.
 */
export const NOINDEX_PAGE_SOURCES = ["/", "/join/:path*", "/invite", "/invite/:path*"] as const;
export const NOINDEX_HEADER = { key: "X-Robots-Tag", value: "noindex, nofollow" } as const;

/**
 * Static headers for every response (next.config.ts, the Netlify CDN mirror and the edge
 * gate's own responses). The script policy is per page request: see pageScriptPolicy.
 */
export function securityHeaders() {
  return {
    "X-Frame-Options": "DENY",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
    "Permissions-Policy": [
      "camera=()", "microphone=()", "geolocation=()", "payment=()", "usb=()",
      `publickey-credentials-get=${webauthn}`, `publickey-credentials-create=${webauthn}`,
    ].join(", "),
    "Content-Security-Policy": enforced,
  };
}

/** 'enforce' (default) makes the browser apply the page policy; 'report' sends it as report-only. */
export type ScriptCspMode = "report" | "enforce";

/**
 * Server-only `CSP_SCRIPT_POLICY`, baked in at build time (next.config.ts `env`, like the
 * hosting marker), so every runtime that runs the proxy sees the same value. The policy is
 * enforced by default (2026-12-04 audit, finding 14: invite codes sit in localStorage). Only
 * the exact value "report" switches it back to report-only, as a rollback if a wallet flow
 * breaks on a phone.
 */
export function readScriptCspMode(): ScriptCspMode {
  // Literal process.env access so Next.js inlines the build-time value.
  return process.env.CSP_SCRIPT_POLICY === "report" ? "report" : "enforce";
}

export function scriptCspHeaderName(mode: ScriptCspMode) {
  return mode === "enforce" ? "Content-Security-Policy" : "Content-Security-Policy-Report-Only";
}

/** A fresh nonce per page response: 16 random bytes, base64 (Next.js accepts this form). */
export function createCspNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes));
}

/**
 * The page policy (A-5, R9-3, G5). Scripts run only with this response's nonce (Next.js puts it
 * on its own scripts) or when such a script loads them ('strict-dynamic'); no inline event
 * handlers and no eval outside development. It repeats the always-enforced directives, so an
 * enforced copy can never be weaker than the static header. connect-src adds the configured RPC
 * origin only (no path or query), so it has one source for both modes.
 */
export function pageScriptPolicy(nonce: string, rpcUrl?: string, options: { dev?: boolean } = {}): string {
  if (!/^[A-Za-z0-9+/]{22}==$/.test(nonce)) throw new Error("Expected a base64 nonce of 16 bytes");
  const connectSources = new Set(["'self'", api, staticAssets, "https://api.zan.top"]);
  if (rpcUrl?.trim()) {
    const rpc = new URL(rpcUrl);
    if (!["http:", "https:"].includes(rpc.protocol)) throw new Error("Expected an HTTP(S) RPC URL");
    connectSources.add(rpc.origin);
  }
  // React's development build needs eval for its debugging tools; never in production.
  const devEval = options.dev ? " 'unsafe-eval'" : "";
  return [
    enforced, "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' 'wasm-unsafe-eval'${devEval}`,
    "style-src 'self' 'unsafe-inline'", "font-src 'self' data:", `img-src 'self' data: blob: ${staticAssets}`,
    `frame-src 'self' ${keychain} ${profile}`, `connect-src ${[...connectSources].join(" ")}`,
    "worker-src 'self' blob:", "manifest-src 'self'", "form-action 'self'",
  ].join("; ");
}
