import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";
import { CLOUDFLARE_PLATFORM, resolveBuildHostingPlatform } from "./src/lib/hostingPlatform";
import { NOINDEX_HEADER, NOINDEX_PAGE_SOURCES, securityHeaders } from "./src/lib/securityHeaders";

const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

const hostingPlatform = resolveBuildHostingPlatform(process.env);

const nextConfig: NextConfig = {
  // No "X-Powered-By: Next.js" header (R9-4: less fingerprinting).
  poweredByHeader: false,
  async headers() {
    // OpenNext lets these headers overwrite the proxy's, the reverse of Next.js, so the static
    // Content-Security-Policy would replace the page script policy. On Cloudflare the Worker entry
    // adds it instead, to responses that carry no policy (src/lib/cloudflareGate.ts).
    const values = Object.entries(securityHeaders()).filter(
      ([key]) => hostingPlatform !== CLOUDFLARE_PLATFORM || key !== "Content-Security-Policy"
    );
    return [
      {
        source: "/:path*",
        headers: values.map(([key, value]) => ({ key, value })),
      },
      // Invite-only: circle and invite pages are never indexed (src/lib/securityHeaders.ts).
      ...NOINDEX_PAGE_SOURCES.map((source) => ({ source, headers: [NOINDEX_HEADER] })),
    ];
  },
  // Server-side hosting marker, baked at build time (see src/lib/hostingPlatform.ts).
  // Netlify sets NETLIFY=true during the build but not inside functions at runtime, and
  // open-next.config.ts sets HOSTING_PLATFORM_TARGET=cloudflare for the Cloudflare build, so the
  // value is inlined here. It is not a secret ("netlify", "cloudflare" or "") and no request can
  // change it.
  env: {
    HOSTING_PLATFORM_BUILD_MARKER: hostingPlatform,
    // Page script policy mode (src/lib/securityHeaders.ts): enforced unless exactly "report".
    // Baked in at build time so the proxy reads the same value on every platform; not a secret.
    CSP_SCRIPT_POLICY: process.env.CSP_SCRIPT_POLICY === "report" ? "report" : "enforce",
    // Mock-mode opt-in for a testnet preview (src/lib/wallet.ts). The browser must see it too:
    // without it, a page rendered on the server crashed on hydration. Not a secret ("1" or "").
    ALLOW_MOCK_IN_PRODUCTION: process.env.ALLOW_MOCK_IN_PRODUCTION === "1" ? "1" : "",
  },
  // Dev-only: hide the Next.js "N" indicator so local demo recordings stay clean.
  devIndicators: false,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default withNextIntl(nextConfig);
