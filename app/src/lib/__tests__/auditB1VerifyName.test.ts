/**
 * 2026-12-01 audit (aq2) Bulgu 1: the verified re-claim after request_join runs in the
 * background, and on a phone a passkey prompt may need a user gesture, so the name can stay
 * unverified (and expire after an hour). "Verify my name" sends the claim from a tap.
 */
import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";
import enMessages from "../../../messages/en.json";
import { needsNameVerification, VerifyMyName } from "../../components/forming/VerifyMyName";
import { normalizeFelt } from "../chain/config";
import { MemoryInviteKeyring } from "../chain/keyring";
import { MemoryDisplayNameStore, StarknetCircleService } from "../chain/starknetCircleService";
import { handleRegister, type MetadataDeps } from "../metadata/handlers";
import { InProcessMetadataClient } from "../metadata/inProcessClient";
import { MemoryMetadataStore } from "../metadata/store";
import { buildCircleActionTypedData, sha256Hex } from "../metadata/typedData";
import type { Member } from "../types";
import { CHAIN_ID, FakeChain, FakeSigner, installVault, signTyped, TEST_CONFIG, VAULT } from "./fakeChain";

const ORG = "0xa11ce";
const ORG_KEY = "0x5eed";
const BOB = "0xb0b";
const BOB_KEY = "0xb0b5eed";
const CODE = "0123456789abcdef0123456789abcdef";
const NOW = 1_900_000_000;

function member(over: Partial<Member>): Member {
  return {
    address: BOB,
    displayName: "Bob",
    status: "pending",
    confirmedOrderVersion: 0,
    exitEffectiveRound: 0,
    nameVerified: false,
    nameSource: "unverifiable",
    claimMatched: true,
    ...over,
  };
}

describe("Bulgu 1: Verify my name", () => {
  it("asks only a linked member whose name is missing or unverified", () => {
    expect(needsNameVerification(member({}))).toBe(true);
    expect(needsNameVerification(member({ status: "approved", nameSource: undefined, claimMatched: false }))).toBe(true);
    expect(needsNameVerification(member({ nameVerified: true, nameSource: "signature" }))).toBe(false);
    expect(needsNameVerification(member({ nameSource: "private" }))).toBe(false);
    expect(needsNameVerification(member({ nameSource: "seed" }))).toBe(false);
    expect(needsNameVerification(member({ status: "left" }))).toBe(false);
    expect(needsNameVerification(undefined)).toBe(false);
  });

  it("one tap stores the name as verified for the connected account, with no background retry", async () => {
    const chain = new FakeChain();
    chain.addAccount(ORG, ORG_KEY);
    chain.addAccount(BOB, BOB_KEY);
    installVault(chain, { organizer: ORG, roster: [ORG] });
    chain.setView(VAULT, "is_pending", (cd) => (BigInt(cd[0]) === BigInt(BOB) ? ["0x1"] : ["0x0"]));
    const store = new MemoryMetadataStore();
    const deps: MetadataDeps = { config: TEST_CONFIG, rpc: chain, store, now: () => NOW };
    const fields = { name: "Our susu", homeTimezone: "UTC", localTime: "12:00", inviteCodeHash: await sha256Hex(CODE), organizerName: "Ada" };
    const td = buildCircleActionTypedData({ chainId: CHAIN_ID, action: "register", vault: normalizeFelt(VAULT), fields, issuedAt: NOW });
    expect((await handleRegister({ vault: VAULT, ...fields, address: ORG, issuedAt: NOW, signature: signTyped(td, ORG, ORG_KEY) }, deps)).status).toBe(200);
    const keyring = new MemoryInviteKeyring();
    keyring.set(VAULT, CODE);
    const sleep = vi.fn(async () => undefined);
    const names = new MemoryDisplayNameStore();
    const service = new StarknetCircleService({
      config: TEST_CONFIG,
      rpc: chain,
      getSigner: () => new FakeSigner(BOB, chain, BOB_KEY),
      metadata: new InProcessMetadataClient(deps),
      keyring,
      now: () => NOW,
      sleep,
      displayNames: names,
      warn: () => undefined,
    });
    expect(service.rememberedName(VAULT, BOB)).toBeNull();
    expect(await service.verifyOwnName(VAULT, "Bob")).toEqual({ verified: true });
    expect((await store.get(VAULT))!.claims[normalizeFelt(BOB)]).toMatchObject({ displayName: "Bob", verified: true });
    expect(service.rememberedName(VAULT, BOB)).toBe("Bob");
    expect(sleep).not.toHaveBeenCalled();
    expect(service.pendingNameReclaimForTests()).toBeNull();
  });

  it("renders the button with the stored name", () => {
    const providerProps = { locale: "en", messages: enMessages, timeZone: "UTC" } as unknown as ComponentProps<
      typeof NextIntlClientProvider
    >;
    const html = renderToStaticMarkup(
      createElement(
        NextIntlClientProvider,
        providerProps,
        createElement(VerifyMyName, { vault: VAULT, member: member({}), onUpdated: () => undefined })
      )
    );
    expect(html).toContain("Verify my name");
    expect(html).toContain('value="Bob"');
    expect(html).toContain("disappears after one hour");
  });

  it("the forming panel shows it for the connected member, not for a private identity", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const panel = fs.readFileSync(path.resolve(__dirname, "../../components/FormingConfirmationPanel.tsx"), "utf8");
    expect(panel).toContain('wallet.kind !== "private" && needsNameVerification(ownEntry)');
    expect(panel).toContain("<VerifyMyName");
  });

  it("the dashboard shows it after start too (Active and Completed), never in mock or private mode", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const home = fs.readFileSync(path.resolve(__dirname, "../../components/HomeDashboard.tsx"), "utf8");
    const rule = home.slice(home.indexOf("const ownNameToVerify ="), home.indexOf(": null;", home.indexOf("const ownNameToVerify =")));
    for (const part of ["!isMockMode", 'wallet.kind !== "private"', 'circle.phase === "Active"', 'circle.phase === "Completed"', "needsNameVerification(currentUserMember)"]) {
      expect(rule).toContain(part);
    }
    expect(home).toContain("<VerifyMyName");
  });
});
