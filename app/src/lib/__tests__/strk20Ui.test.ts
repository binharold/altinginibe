import fs from "node:fs";
import path from "node:path";
import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, describe, expect, it, vi } from "vitest";
import enMessages from "../../../messages/en.json";
import { PrivateModeWarning } from "../../components/private/PrivateModeWarning";
import { getMemberVerificationInfo, memberBadgeKind } from "../../components/forming/formingModel";
import { PRIVATE_TX_ERROR_KEYS } from "../chain/errors";
import { HttpMetadataClient } from "../metadata/client";

const SRC = path.join(__dirname, "..", "..");
const read = (rel: string) => fs.readFileSync(path.join(SRC, rel), "utf8");

function renderWarning(readOnly = false): string {
  // Children go in as the third argument (lint); the cast covers the provider's
  // required `children` prop type.
  const providerProps = { locale: "en", messages: enMessages, timeZone: "UTC" } as unknown as ComponentProps<
    typeof NextIntlClientProvider
  >;
  return renderToStaticMarkup(
    createElement(NextIntlClientProvider, providerProps, createElement(PrivateModeWarning, { readOnly }))
  );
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

  it("says that names are unverified and that this is a testnet beta", () => {
    expect(html).toContain("Your name is not verified.");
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

  it("puts the panel on the join page and the circle dashboard", () => {
    expect(read("app/join/[id]/page.tsx")).toMatch(/<PrivateModePanel[\s\S]*mode="join"/);
    expect(read("components/HomeDashboard.tsx")).toMatch(/<PrivateModePanel[\s\S]*mode="home"/);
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

describe("private claim HTTP client", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("posts the unsigned claim to the private-claims route", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const body = { address: "0x5ad0", commitment: "0xc0ffee", inviteCode: "code", displayName: "Zeynep" };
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
      })
    ).rejects.toMatchObject({ status: 409, code: "NAME_TAKEN" });
  });
});
