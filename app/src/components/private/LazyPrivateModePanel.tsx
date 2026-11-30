"use client";

import dynamic from "next/dynamic";
import { publicEnv } from "@/lib/chain/config";
import { privateModeAvailability } from "@/lib/strk20/config";
import type { PrivateModePanelProps } from "./PrivateModePanel";

/**
 * PR1 review O3: the private-mode panel, wallet discovery and the STRK20 session code are
 * a separate chunk, fetched only when private mode is available on this deployment
 * (NEXT_PUBLIC_PRIVATE_MODE=1, starkzap wallet mode, Sepolia). Otherwise this renders
 * nothing and the chunk is never requested. Client-only: wallet discovery needs `window`.
 */
const PrivateModePanel = dynamic(() => import("./PrivateModePanel").then((m) => m.PrivateModePanel), {
  ssr: false,
  loading: () => null,
});

export function isPrivateModePanelAvailable(env: Record<string, string | undefined> = publicEnv()): boolean {
  try {
    return privateModeAvailability(env) === "on";
  } catch {
    return false;
  }
}

export function LazyPrivateModePanel(props: PrivateModePanelProps) {
  if (!isPrivateModePanelAvailable()) return null;
  return <PrivateModePanel {...props} />;
}
