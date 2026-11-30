import fs from "node:fs";
import path from "node:path";
import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, describe, expect, it, vi } from "vitest";
import enMessages from "../../../messages/en.json";
import { isPrivateModePanelAvailable } from "../../components/private/LazyPrivateModePanel";
import { nameClaimMessageKey, PrivateNameClaim } from "../../components/private/PrivateNameClaim";
import { PrivateModeWarning } from "../../components/private/PrivateModeWarning";
import { PrivateWalletChooser } from "../../components/private/PrivateWalletChooser";
import { getMemberVerificationInfo, memberBadgeKind } from "../../components/forming/formingModel";
import { PRIVATE_TX_ERROR_KEYS } from "../chain/errors";
import { HttpMetadataClient } from "../metadata/client";

const fakeService = vi.hoisted(() => ({
  pending: null as null | { displayName: string; inFlight: boolean },
}));
vi.mock("../services", () => ({
  getChainCircleService: () => ({
    pendingPrivateClaim: () => fakeService.pending,
    retryPrivateClaim: async () => ({ status: "stored", attempts: 1 }),
  }),
  getCircleService: () => ({}),
}));

const SRC = path.join(__dirname, "..", "..");
const read = (rel: string) => fs.readFileSync(path.join(SRC, rel), "utf8");

function render(element: ReturnType<typeof createElement>): string {
  // Children go in as the third argument (lint); the cast covers the provider's
  // required `children` prop type.
  const providerProps = { locale: "en", messages: enMessages, timeZone: "UTC" } as unknown as ComponentProps<
    typeof NextIntlClientProvider
  >;
  return renderToStaticMarkup(createElement(NextIntlClientProvider, providerProps, element));
}

function renderWarning(readOnly = false): string {
  return render(createElement(PrivateModeWarning, { readOnly }));
}

describe("private mode warning screen", () => {
  const html = renderWarning();

  it("covers the viewing-key backup in Ready and Xverse", () => {
    expect(html).toContain("Back up your viewing key first.");
    expect(html).toContain("Export viewing key");
    expect(html).toContain("Export private viewing key");
  });

  it("says that vault amounts are public and that fixed amounts and dates weaken privacy", () => {
    expect(html).toContain("Circle amounts stay public.");
    expect(html).toContain("Fixed amounts and dates weaken privacy.");
  });

  it("says to use a nickname: unverified, fixed, and visible to invite holders and the server (review A2)", () => {
    expect(html).toContain("Use a nickname; it cannot be verified.");
    expect(html).toContain("cannot be changed later");
    expect(html).toContain("Everyone with the invite link, and this app&#x27;s server, sees it");
  });

  it("says that this is a testnet beta", () => {
    expect(html).toContain("Testnet beta.");
    expect(html).toContain("Sepolia");
  });

  it("needs an explicit tick before continuing", () => {
    expect(html).toMatch(/type="checkbox"/);
    expect(html).toMatch(/<button[^>]*disabled/);
    expect(renderWarning(true)).not.toMatch(/type="checkbox"/);
  });
});

describe("Private member badge", () => {
  it("marks STRK20 shadow-account names as Private member, never verified", () => {
    const member = { nameVerified: false, nameSource: "private" as const };
    expect(memberBadgeKind(member)).toBe("private");
    expect(getMemberVerificationInfo(member).verified).toBe(false);
    expect(enMessages.forming.privateMemberBadge).toBe("Private member");
  });

  it("leaves the other badges unchanged", () => {
    expect(memberBadgeKind({ nameVerified: true, nameSource: "signature" })).toBe("verified");
    expect(memberBadgeKind({ nameVerified: false, nameSource: "unverifiable" })).toBe("unverified");
    expect(memberBadgeKind({ nameVerified: false, nameSource: "seed" })).toBe("unverified");
  });
});

describe("private mode wiring", () => {
  it("has an English message for every private error key", () => {
    for (const key of PRIVATE_TX_ERROR_KEYS) {
      expect((enMessages.txErrors as Record<string, string>)[key], key).toBeTruthy();
    }
    for (const key of ["PRIVATE_WRONG_NETWORK", "PRIVATE_NO_ACCOUNT", "PRIVATE_WALLET_CHANGED"]) {
      expect((enMessages.privateMode.errors as Record<string, string>)[key], key).toBeTruthy();
    }
    for (const label of ["returnToPrivate", "privateMint", "privateShield"]) {
      expect((enMessages.tx.labels as Record<string, string>)[label], label).toBeTruthy();
    }
  });

  it("puts the lazily loaded panel on the join page and the circle dashboard (review O3)", () => {
    const join = read("app/join/[id]/page.tsx");
    expect(join).toMatch(/<LazyPrivateModePanel[\s\S]*mode="join"[\s\S]*onSuggestName=\{setJoinName\}/);
    expect(read("components/HomeDashboard.tsx")).toMatch(/<LazyPrivateModePanel[\s\S]*mode="home"/);
    const lazy = read("components/private/LazyPrivateModePanel.tsx");
    expect(lazy).toMatch(/dynamic\(\s*\(\) => import\("\.\/PrivateModePanel"\)/);
    expect(lazy).toContain("ssr: false");
  });

  it("keeps private-mode code out of the shared bundle when the flag is off (review O3)", () => {
    for (const file of ["app/join/[id]/page.tsx", "components/HomeDashboard.tsx", "components/WalletBar.tsx"]) {
      const text = read(file);
      expect(text, file).not.toMatch(/from "[^"]*private\/PrivateModePanel"/);
      expect(text, file).not.toMatch(/strk20\/privateSession/);
    }
  });

  it("offers the panel only when private mode is fully available", () => {
    const on = {
      NEXT_PUBLIC_PRIVATE_MODE: "1",
      NEXT_PUBLIC_WALLET_MODE: "starkzap",
      NEXT_PUBLIC_STARKNET_NETWORK: "sepolia",
    };
    expect(isPrivateModePanelAvailable(on)).toBe(true);
    expect(isPrivateModePanelAvailable({ ...on, NEXT_PUBLIC_PRIVATE_MODE: "" })).toBe(false);
    expect(isPrivateModePanelAvailable({ ...on, NEXT_PUBLIC_PRIVATE_MODE: "true" })).toBe(false);
    expect(isPrivateModePanelAvailable({ ...on, NEXT_PUBLIC_WALLET_MODE: "cartridge" })).toBe(false);
    expect(isPrivateModePanelAvailable({ ...on, NEXT_PUBLIC_STARKNET_NETWORK: "devnet" })).toBe(false);
  });

  it("re-reads the shadow balance on a value key, not on every details object (review O2)", () => {
    const panel = read("components/private/PrivateModePanel.tsx");
    expect(panel).toContain("[mode, shadowAddress, balanceKey, balanceNonce]");
    expect(panel).not.toMatch(/\[mode, shadowAddress, details\]/);
  });

  it("hides the passkey join button while a private identity is active (no mixed identities)", () => {
    const join = read("app/join/[id]/page.tsx");
    expect(join).toMatch(/wallet\.kind === "private" \?[\s\S]*privateModeActiveNote[\s\S]*continuePasskey/);
  });

  it("keeps organizer flows on signing accounts", () => {
    expect(read("app/create/page.tsx")).toContain('wallet.kind === "private"');
  });

  it("loads the privacy wallet code only from private-mode modules", () => {
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (entry.name !== "__tests__") walk(full);
        } else if (/\.(ts|tsx)$/.test(entry.name)) {
          const text = fs.readFileSync(full, "utf8");
          if (/WalletAccountV6|strk20InvokeTransaction/.test(text) && !full.includes(`${path.sep}strk20${path.sep}`)) {
            offenders.push(path.relative(SRC, full));
          }
        }
      }
    };
    walk(SRC);
    expect(offenders).toEqual([]);
  });
});

describe("wallet chooser (review A3)", () => {
  const option = (id: string, name: string, extra: Record<string, unknown> = {}) => ({
    id,
    name,
    icon: null,
    walletApiId: null,
    walletVersion: null,
    duplicateName: false,
    ...extra,
  });

  it("lists every wallet and warns with id and version when two share a name", () => {
    const html = render(
      createElement(PrivateWalletChooser, {
        wallets: [
          option("w1", "Ready", { duplicateName: true, walletApiId: "evil", walletVersion: "9.9" }),
          option("w2", "Ready", { duplicateName: true, walletApiId: "ready", walletVersion: "5.4.1" }),
          option("w3", "Xverse"),
        ],
        onConnect: () => undefined,
      })
    );
    expect(html.match(/Connect Ready/g)).toHaveLength(2);
    expect(html).toContain("Two or more wallets use the same name.");
    expect(html).toContain("Wallet id: evil · version: 9.9");
    expect(html).toContain("Wallet id: ready · version: 5.4.1");
    expect(html).not.toContain("Wallet id: null");
  });

  it("shows no warning for distinct wallets", () => {
    const html = render(
      createElement(PrivateWalletChooser, { wallets: [option("w1", "Ready"), option("w2", "Xverse")], onConnect: () => undefined })
    );
    expect(html).not.toContain("Two or more wallets use the same name.");
    expect(html).not.toContain("Wallet id:");
  });
});

describe("Save my name (review A1)", () => {
  const props = {
    vault: "0x7a017",
    shadowAddress: "0x5ad0",
    nameStored: false,
    busy: null,
    run: async () => undefined,
    onNotice: () => undefined,
    onError: () => undefined,
  };

  afterEach(() => {
    fakeService.pending = null;
  });

  it("offers to save a pending name with the name prefilled", () => {
    fakeService.pending = { displayName: "Calm Otter 42", inFlight: false };
    const html = render(createElement(PrivateNameClaim, props));
    expect(html).toContain("Save my name");
    expect(html).toContain('value="Calm Otter 42"');
  });

  it("shows recovery only when the name is unstored and no claim is pending", () => {
    fakeService.pending = { displayName: "Calm Otter 42", inFlight: true };
    expect(render(createElement(PrivateNameClaim, props))).toBe("");
    fakeService.pending = { displayName: "Calm Otter 42", inFlight: false };
    expect(render(createElement(PrivateNameClaim, { ...props, nameStored: true }))).toBe("");
    fakeService.pending = null;
    expect(render(createElement(PrivateNameClaim, props))).toContain("name proof is unavailable");
  });

  it("explains every outcome in plain words", () => {
    expect(nameClaimMessageKey({ status: "stored", attempts: 1 })).toBe("nameClaimStored");
    expect(nameClaimMessageKey({ status: "failed", attempts: 1, reason: "nameTaken", httpStatus: 409 })).toBe("nameClaimNameTaken");
    expect(nameClaimMessageKey({ status: "failed", attempts: 1, reason: "proof", httpStatus: 422 })).toBe("nameClaimFinal");
    expect(nameClaimMessageKey({ status: "failed", attempts: 1, reason: "exists", httpStatus: 409 })).toBe("nameClaimFinal");
    expect(nameClaimMessageKey({ status: "failed", attempts: 0, reason: "noJoin" })).toBe("nameClaimNotYet");
    expect(nameClaimMessageKey({ status: "failed", attempts: 3, reason: "http", httpStatus: 403 })).toBe("nameClaimNotYet");
    expect(nameClaimMessageKey({ status: "failed", attempts: 3, reason: "network" })).toBe("nameClaimFailed");
    for (const key of ["nameClaimStored", "nameClaimNameTaken", "nameClaimFinal", "nameClaimNotYet", "nameClaimFailed"]) {
      expect((enMessages.privateMode as Record<string, unknown>)[key], key).toBeTruthy();
    }
  });
});

describe("private claim HTTP client", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("posts the unsigned claim to the private-claims route", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const body = {
      address: "0x5ad0",
      commitment: "0xc0ffee",
      inviteCode: "code",
      displayName: "Zeynep",
      joinTx: "0x10a1",
      claimSecret: "0x5ec2e7",
    };
    await new HttpMetadataClient("https://example.test").privateClaim("0x7a017", body);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://example.test/api/circles/0x7a017/private-claims");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual(body);
  });

  it("keeps the server's status and NAME_TAKEN code", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ error: "Name already taken in this circle.", code: "NAME_TAKEN" }), { status: 409 }))
    );
    await expect(
      new HttpMetadataClient().privateClaim("0x7a017", {
        address: "0x5ad0",
        commitment: "0x1",
        inviteCode: "c",
        displayName: "n",
        joinTx: "0x2",
        claimSecret: "0x3",
      })
    ).rejects.toMatchObject({ status: 409, code: "NAME_TAKEN" });
  });
});
