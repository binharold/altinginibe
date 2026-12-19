import fs from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import enMessages from "../../../messages/en.json";
import tlMessages from "../../../messages/tl.json";
import urMessages from "../../../messages/ur.json";
import { handlePrivateClaim, type MetadataDeps } from "../metadata/handlers";
import { MemoryMetadataStore } from "../metadata/store";
import { sha256Hex } from "../metadata/typedData";
import { STRK20_SEPOLIA } from "../strk20/config";
import type { CircleDetails } from "../types";
import { FakeChain, installVault, TEST_CONFIG, TOKEN, VAULT } from "./fakeChain";

vi.mock("next/dynamic", () => ({
  default: () => function MockPrivatePanel() {
    return createElement("div", { "data-testid": "mock-private-panel" }, "private-panel");
  },
}));

import {
  isCircleEligibleForPrivateMode,
  isPrivateModePanelAvailable,
  LazyPrivateModePanel,
  resolveJoinPrivateUi,
  type JoinPrivateCircleLike,
} from "../../components/private/LazyPrivateModePanel";

const ENV_ON = {
  NEXT_PUBLIC_PRIVATE_MODE: "1",
  NEXT_PUBLIC_WALLET_MODE: "starkzap",
  NEXT_PUBLIC_STARKNET_NETWORK: "sepolia",
};

const SRC = path.resolve(__dirname, "../..");
const NOW = 1_900_000_000;
const CODE = "0123456789abcdef0123456789abcdef";

function detailsFor(circle: JoinPrivateCircleLike): CircleDetails {
  return {
    circle: {
      id: VAULT,
      vaultAddress: VAULT,
      inviteCode: CODE,
      name: "Test Circle",
      organizer: "0xa11ce",
      token: TOKEN,
      tokenSymbol: "USDC",
      memberCapacity: 4,
      size: 0,
      contribution: "1000000",
      periodKind: "Weekly",
      homeTimezone: "UTC",
      localTime: "12:00",
      startedAt: 0,
      graceSeconds: 86400,
      phase: "Forming",
      currentRound: 0,
      orderVersion: 0,
      payoutOrder: [],
      deadlines: [],
      ...circle,
    },
    members: [],
    contributions: [],
    rounds: [],
  };
}

describe("STRK20 private mode join eligibility and panel gating", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("disables panel availability when V2 invite tickets are enabled", () => {
    expect(isPrivateModePanelAvailable(ENV_ON)).toBe(true);
    expect(isPrivateModePanelAvailable({ ...ENV_ON, NEXT_PUBLIC_INVITE_TICKETS: "1" })).toBe(false);
    expect(isPrivateModePanelAvailable({ ...ENV_ON, NEXT_PUBLIC_INVITE_TICKETS: " 1 " })).toBe(false);
    expect(isPrivateModePanelAvailable({ ...ENV_ON, NEXT_PUBLIC_INVITE_TICKETS: "0" })).toBe(true);
  });

  it("marks only non-savings, non-invite-ticket circles as eligible", () => {
    expect(isCircleEligibleForPrivateMode({}, ENV_ON)).toBe(true);
    expect(isCircleEligibleForPrivateMode({ mode: "rotating" }, ENV_ON)).toBe(true);
    expect(isCircleEligibleForPrivateMode({ mode: "savings" }, ENV_ON)).toBe(false);
    expect(isCircleEligibleForPrivateMode({ mode: "rotating", requiresInviteTicket: true }, ENV_ON)).toBe(false);
    expect(
      isCircleEligibleForPrivateMode({ mode: "rotating" }, { ...ENV_ON, NEXT_PUBLIC_INVITE_TICKETS: "1" })
    ).toBe(false);
    expect(isCircleEligibleForPrivateMode(null, ENV_ON)).toBe(false);
    expect(isCircleEligibleForPrivateMode(undefined, ENV_ON)).toBe(false);
  });

  it("never directs users to a non-existent private panel across all combinations", () => {
    const envs = [
      ENV_ON,
      { ...ENV_ON, NEXT_PUBLIC_PRIVATE_MODE: "0" },
      { ...ENV_ON, NEXT_PUBLIC_STARKNET_NETWORK: "devnet" },
      { ...ENV_ON, NEXT_PUBLIC_WALLET_MODE: "cartridge" },
      { ...ENV_ON, NEXT_PUBLIC_INVITE_TICKETS: "1" },
    ];
    const circles: JoinPrivateCircleLike[] = [
      {},
      { mode: "rotating" },
      { mode: "savings" },
      { mode: "rotating", requiresInviteTicket: true },
      { mode: "savings", requiresInviteTicket: true },
    ];

    for (const env of envs) {
      for (const circle of circles) {
        for (const isPrivateWallet of [false, true]) {
          const ui = resolveJoinPrivateUi({ isPrivateWallet, circle, env });
          if (!ui.showPrivatePanel) {
            expect(ui.kind).not.toBe("privatePanelBelow");
            if (ui.kind === "privateUnsupported") {
              expect(ui.noticeKey).not.toBe("privateModeActiveNote");
            }
          }
          if (ui.kind === "privatePanelBelow") {
            expect(ui.showPrivatePanel).toBe(true);
            expect(ui.noticeKey).toBe("privateModeActiveNote");
          }
        }
      }
    }
  });

  it("returns the exact unsupported reason and notice key for savings, V2 invites, and unavailable envs", () => {
    expect(
      resolveJoinPrivateUi({ isPrivateWallet: true, circle: { mode: "rotating" }, env: ENV_ON })
    ).toEqual({
      kind: "privatePanelBelow",
      showPrivatePanel: true,
      noticeKey: "privateModeActiveNote",
    });

    expect(
      resolveJoinPrivateUi({ isPrivateWallet: true, circle: { mode: "savings" }, env: ENV_ON })
    ).toEqual({
      kind: "privateUnsupported",
      showPrivatePanel: false,
      reason: "savings",
      noticeKey: "privateModeSavingsUnsupportedNote",
    });

    expect(
      resolveJoinPrivateUi({
        isPrivateWallet: true,
        circle: { mode: "rotating", requiresInviteTicket: true },
        env: ENV_ON,
      })
    ).toEqual({
      kind: "privateUnsupported",
      showPrivatePanel: false,
      reason: "inviteTicket",
      noticeKey: "privateModeInviteTicketUnsupportedNote",
    });

    expect(
      resolveJoinPrivateUi({
        isPrivateWallet: true,
        circle: { mode: "rotating" },
        env: { ...ENV_ON, NEXT_PUBLIC_INVITE_TICKETS: "1" },
      })
    ).toEqual({
      kind: "privateUnsupported",
      showPrivatePanel: false,
      reason: "inviteTicket",
      noticeKey: "privateModeInviteTicketUnsupportedNote",
    });

    expect(
      resolveJoinPrivateUi({
        isPrivateWallet: true,
        circle: { mode: "rotating" },
        env: { ...ENV_ON, NEXT_PUBLIC_PRIVATE_MODE: "0" },
      })
    ).toEqual({
      kind: "privateUnsupported",
      showPrivatePanel: false,
      reason: "unavailable",
      noticeKey: "privateModeUnsupportedNote",
    });

    expect(
      resolveJoinPrivateUi({ isPrivateWallet: false, circle: { mode: "savings" }, env: ENV_ON })
    ).toEqual({
      kind: "standard",
      showPrivatePanel: false,
    });

    expect(
      resolveJoinPrivateUi({
        isPrivateWallet: false,
        circle: { mode: "rotating", requiresInviteTicket: true },
        env: ENV_ON,
      })
    ).toEqual({
      kind: "standard",
      showPrivatePanel: false,
    });
  });

  it("renders LazyPrivateModePanel only for eligible V1 rotating circles", () => {
    for (const [k, v] of Object.entries(ENV_ON)) vi.stubEnv(k, v);
    vi.stubEnv("NEXT_PUBLIC_INVITE_TICKETS", "");

    expect(
      renderToStaticMarkup(
        createElement(LazyPrivateModePanel, {
          vault: VAULT,
          mode: "join",
          details: detailsFor({ mode: "rotating" }),
        })
      )
    ).toContain("mock-private-panel");

    expect(
      renderToStaticMarkup(
        createElement(LazyPrivateModePanel, {
          vault: VAULT,
          mode: "join",
          details: detailsFor({ mode: "savings" }),
        })
      )
    ).toBe("");

    expect(
      renderToStaticMarkup(
        createElement(LazyPrivateModePanel, {
          vault: VAULT,
          mode: "join",
          details: detailsFor({ mode: "rotating", requiresInviteTicket: true }),
        })
      )
    ).toBe("");

    vi.stubEnv("NEXT_PUBLIC_INVITE_TICKETS", "1");
    expect(
      renderToStaticMarkup(
        createElement(LazyPrivateModePanel, {
          vault: VAULT,
          mode: "join",
          details: detailsFor({ mode: "rotating" }),
        })
      )
    ).toBe("");
    expect(
      renderToStaticMarkup(
        createElement(LazyPrivateModePanel, {
          vault: VAULT,
          mode: "home",
          details: null,
        })
      )
    ).toBe("");
  });

  it("keeps unsupported notices free of 'below' directions in English, Urdu, and Tagalog", () => {
    const required = [
      "privateModeSavingsUnsupportedNote",
      "privateModeInviteTicketUnsupportedNote",
      "privateModeUnsupportedNote",
      "signOutPrivateMode",
    ] as const;
    const unsupportedKeys = [
      "privateModeSavingsUnsupportedNote",
      "privateModeInviteTicketUnsupportedNote",
      "privateModeUnsupportedNote",
    ] as const;
    for (const messages of [enMessages, urMessages, tlMessages]) {
      const join = messages.join as Record<string, string>;
      for (const key of required) {
        expect(join[key], key).toBeTruthy();
      }
      for (const key of unsupportedKeys) {
        expect(join[key], key).not.toMatch(/\bbelow\b|نیچے|sa ibaba/i);
      }
    }
  });

  it("refuses private claims server-side when inviteTickets mode is enabled", async () => {
    const chain = new FakeChain();
    installVault(chain, { organizer: "0xa11ce" });
    const store = new MemoryMetadataStore();
    await store.put({
      vault: VAULT,
      name: "V2 Circle",
      homeTimezone: "UTC",
      localTime: "12:00",
      inviteCodeHash: await sha256Hex(CODE),
      organizer: "0xa11ce",
      createdAt: NOW,
      claims: {},
    });
    const deps: MetadataDeps = {
      config: { ...TEST_CONFIG, inviteTickets: true },
      rpc: chain,
      store,
      strk20: STRK20_SEPOLIA,
      now: () => NOW,
    };
    const res = await handlePrivateClaim(
      VAULT,
      {
        address: "0x5ad0",
        commitment: "0xc0ffee",
        inviteCode: CODE,
        displayName: "Calm Otter 42",
        joinTx: "0x7001",
        claimSecret: "0x1234",
      },
      deps
    );
    expect(res.status).toBe(403);
  });

  it("leaves metadata deps strk20 null when NEXT_PUBLIC_INVITE_TICKETS=1", async () => {
    vi.resetModules();
    vi.stubEnv("NEXT_PUBLIC_PRIVATE_MODE", "1");
    vi.stubEnv("NEXT_PUBLIC_WALLET_MODE", "starkzap");
    vi.stubEnv("NEXT_PUBLIC_STARKNET_NETWORK", "sepolia");
    vi.stubEnv("NEXT_PUBLIC_STARKNET_RPC_URL", "https://rpc.invalid/rpc/v0_10");
    vi.stubEnv("NEXT_PUBLIC_CIRCLE_FACTORY_ADDRESS", "0xfac7");
    vi.stubEnv("NEXT_PUBLIC_USDC_TOKEN_ADDRESS", TOKEN);
    vi.stubEnv("NEXT_PUBLIC_VAULT_CLASS_HASH", "0xc1a55");
    vi.stubEnv("NEXT_PUBLIC_INVITE_TICKETS", "1");
    const { getMetadataDeps } = await import("../metadata/server");
    const deps = await getMetadataDeps();
    expect(deps).not.toBeNull();
    expect(deps?.strk20).toBeNull();
  });

  it("wires join/[id]/page.tsx through resolveJoinPrivateUi and explicit disconnectWallet without privateSession import", () => {
    const join = fs.readFileSync(path.join(SRC, "app/join/[id]/page.tsx"), "utf8");
    expect(join).toContain("resolveJoinPrivateUi");
    expect(join).toContain('privateJoinUi.kind === "privatePanelBelow"');
    expect(join).toContain("{privateJoinUi.showPrivatePanel && (");
    expect(join).toContain("disconnectWallet()");
    expect(join).toContain('if (joining || wallet.kind === "private") return;');
    expect(join).not.toMatch(/strk20\/privateSession/);
    expect(join).not.toMatch(/from "[^"]*private\/PrivateModePanel"/);
  });
});
