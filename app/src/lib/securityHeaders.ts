// The CDN copy in netlify.toml is checked against these defaults in Vitest.
const keychain = "https://x.cartridge.gg";
const profile = "https://profile.cartridge.gg";
const api = "https://api.cartridge.gg";
// @cartridge/controller 0.13.x fetches preset configs and icons from here in the app page.
const staticAssets = "https://static.cartridge.gg";
const enforced = "frame-ancestors 'none'; base-uri 'self'; object-src 'none'";
const webauthn = `(self "${keychain}")`;

export function securityHeaders(rpcUrl?: string) {
  const connectSources = new Set([
    "'self'", api, staticAssets, "https://api.zan.top", "http://127.0.0.1:5050",
  ]);
  if (rpcUrl?.trim()) {
    const rpc = new URL(rpcUrl);
    if (!["http:", "https:"].includes(rpc.protocol)) throw new Error("Expected an HTTP(S) RPC URL");
    connectSources.add(rpc.origin);
  }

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
    "Content-Security-Policy-Report-Only": [
      enforced, "default-src 'self'", "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'",
      "style-src 'self' 'unsafe-inline'", "font-src 'self' data:", `img-src 'self' data: blob: ${staticAssets}`,
      `frame-src 'self' ${keychain} ${profile}`, `connect-src ${[...connectSources].join(" ")}`,
      "worker-src 'self' blob:", "manifest-src 'self'", "form-action 'self'",
    ].join("; "),
  };
}
