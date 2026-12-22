import type { MetadataRoute } from "next";
import { BRAND } from "@/lib/brand";

const DEFAULT_NAME = "Crewturn";

/** Short home-screen label: the whole name when it fits, else its first word. */
function shortName(name: string): string {
  const chars = Array.from(name);
  if (chars.length <= 12) return name;
  return Array.from(name.split(" ")[0]).slice(0, 12).join("");
}

// Served at /manifest.webmanifest (Next adds the <link rel="manifest">). Name and theme colour
// follow the white-label settings in lib/brand.ts; without them the product name is Crewturn.
export default function manifest(): MetadataRoute.Manifest {
  const name = BRAND.name ?? DEFAULT_NAME;
  return {
    name,
    short_name: shortName(name),
    description: "Invite-only savings circles where the group agrees the rules up front.",
    start_url: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#f8fafc",
    theme_color: BRAND.color,
    icons: [
      { src: "/icons/icon-192.svg", sizes: "192x192", type: "image/svg+xml", purpose: "maskable" },
      { src: "/icons/icon-192.svg", sizes: "192x192", type: "image/svg+xml", purpose: "any" },
      { src: "/icons/icon-512.svg", sizes: "512x512", type: "image/svg+xml", purpose: "maskable" },
      { src: "/icons/icon-512.svg", sizes: "512x512", type: "image/svg+xml", purpose: "any" },
    ],
  };
}
