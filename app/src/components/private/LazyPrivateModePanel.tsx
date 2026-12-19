"use client";

import dynamic from "next/dynamic";
import { publicEnv } from "@/lib/chain/config";
import { PRIVATE_MODE_ON_VALUE, privateModeAvailability } from "@/lib/strk20/config";
import type { CircleMode } from "@/lib/types";
import type { PrivateModePanelProps } from "./PrivateModePanel";

/**
 * PR1 review O3: the private-mode panel, wallet discovery and the STRK20 session code are
 * a separate chunk, fetched only when private mode is available on this deployment
 * (NEXT_PUBLIC_PRIVATE_MODE=1, starkzap wallet mode, Sepolia, non-ticket mode). Otherwise
 * this renders nothing and the chunk is never requested. Client-only: wallet discovery
 * needs `window`.
 */
const PrivateModePanel = dynamic(() => import("./PrivateModePanel").then((m) => m.PrivateModePanel), {
  ssr: false,
  loading: () => null,
});

export interface JoinPrivateCircleLike {
  mode?: CircleMode;
  /** Optional per-circle V2 invite ticket flag (compatible with V2 circle models). */
  requiresInviteTicket?: boolean;
}

export type JoinPrivateUiState =
  | { kind: "standard"; showPrivatePanel: boolean }
  | { kind: "privatePanelBelow"; showPrivatePanel: true; noticeKey: "privateModeActiveNote" }
  | {
      kind: "privateUnsupported";
      showPrivatePanel: false;
      reason: "savings" | "inviteTicket" | "unavailable";
      noticeKey:
        | "privateModeSavingsUnsupportedNote"
        | "privateModeInviteTicketUnsupportedNote"
        | "privateModeUnsupportedNote";
    };

export function isPrivateModePanelAvailable(env: Record<string, string | undefined> = publicEnv()): boolean {
  try {
    return privateModeAvailability(env) === "on";
  } catch {
    return false;
  }
}

export function isCircleEligibleForPrivateMode(
  circle: JoinPrivateCircleLike | null | undefined,
  env: Record<string, string | undefined> = publicEnv()
): boolean {
  if (!circle) return false;
  if (circle.mode === "savings") return false;
  if (circle.requiresInviteTicket) return false;
  if (env.NEXT_PUBLIC_INVITE_TICKETS?.trim() === PRIVATE_MODE_ON_VALUE) return false;
  return true;
}

export function resolveJoinPrivateUi(input: {
  isPrivateWallet: boolean;
  circle: JoinPrivateCircleLike;
  env?: Record<string, string | undefined>;
}): JoinPrivateUiState {
  const env = input.env ?? publicEnv();
  const panelAvailable = isPrivateModePanelAvailable(env);
  const isSavings = input.circle.mode === "savings";
  const isInviteTicket =
    Boolean(input.circle.requiresInviteTicket) ||
    env.NEXT_PUBLIC_INVITE_TICKETS?.trim() === PRIVATE_MODE_ON_VALUE;
  const showPrivatePanel = panelAvailable && !isSavings && !isInviteTicket;

  if (!input.isPrivateWallet) {
    return { kind: "standard", showPrivatePanel };
  }
  if (showPrivatePanel) {
    return {
      kind: "privatePanelBelow",
      showPrivatePanel: true,
      noticeKey: "privateModeActiveNote",
    };
  }
  if (isSavings) {
    return {
      kind: "privateUnsupported",
      showPrivatePanel: false,
      reason: "savings",
      noticeKey: "privateModeSavingsUnsupportedNote",
    };
  }
  if (isInviteTicket) {
    return {
      kind: "privateUnsupported",
      showPrivatePanel: false,
      reason: "inviteTicket",
      noticeKey: "privateModeInviteTicketUnsupportedNote",
    };
  }
  return {
    kind: "privateUnsupported",
    showPrivatePanel: false,
    reason: "unavailable",
    noticeKey: "privateModeUnsupportedNote",
  };
}

export function LazyPrivateModePanel(props: PrivateModePanelProps) {
  if (!isPrivateModePanelAvailable()) return null;
  if (props.details && !isCircleEligibleForPrivateMode(props.details.circle)) return null;
  return <PrivateModePanel {...props} />;
}
