import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

const nextConfig: NextConfig = {
  // Server-side hosting marker, baked at build time (see src/lib/hostingPlatform.ts).
  // Netlify sets NETLIFY=true during the build but not inside functions at runtime, so the
  // value is inlined here. It is not a secret ("netlify" or "") and no request can change it.
  env: {
    HOSTING_PLATFORM_BUILD_MARKER: process.env.NETLIFY === "true" ? "netlify" : "",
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
