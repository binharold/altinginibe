/**
 * Product name (2026-12-01): every user-facing default says "Crewturn", in every language, while
 * the internal identifiers keep the working name so stored data and private-mode identities survive.
 */
import { describe, expect, it } from "vitest";
import enMessages from "../../../messages/en.json";
import tlMessages from "../../../messages/tl.json";
import urMessages from "../../../messages/ur.json";
import manifest from "../../app/manifest";
import { REDIS_KEY_PREFIX } from "../metadata/redisStore";
import { RATE_LIMIT_KEY_PREFIX } from "../rateLimit";
import { buildReminderUid, buildRoundReminderIcs } from "../reminders";
import { CLAIM_PROOF_TAG } from "../strk20/claimProof";
import { SHADOW_DAPP_NAME } from "../strk20/config";
import { SHADOW_NONCE_TAG } from "../strk20/shadowIdentity";

const VAULT = "0x0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

describe("product name: Crewturn", () => {
  it("is the brand and page title in every language", () => {
    for (const messages of [enMessages, tlMessages, urMessages]) {
      expect(messages.nav.brand).toBe("Crewturn");
      expect(messages.meta.title).toBe("Crewturn");
    }
  });

  it("names the home-screen app when no partner brand is set", () => {
    const m = manifest();
    expect(m.name).toBe("Crewturn");
    expect(m.short_name).toBe("Crewturn");
  });

  it("names the calendar reminder product", () => {
    const deadline = Date.UTC(2027, 2, 15, 12, 0, 0) / 1000;
    const ics = buildRoundReminderIcs({
      circleId: VAULT,
      vaultAddress: VAULT,
      circleName: "Family",
      round: 1,
      totalRounds: 3,
      contributionBaseUnits: "10000000",
      tokenSymbol: "USDC",
      deadline,
      homeTimezone: "Europe/London",
    });
    expect(ics).toContain("PRODID:-//Crewturn//Payment Reminder//EN");
    expect(ics).not.toContain("Savings Circle");
  });

  it("keeps the internal identifiers that stored data and private identities depend on", () => {
    expect(REDIS_KEY_PREFIX).toBe("altinginibe:v1:circle:");
    expect(RATE_LIMIT_KEY_PREFIX).toBe("altinginibe:v1:rl:");
    expect(buildReminderUid(VAULT, 1)).toBe(`${VAULT}-round-1@altinginibe.app`);
    expect(SHADOW_DAPP_NAME).toBe("altinginibe");
    expect(SHADOW_NONCE_TAG).toBe("altinginibe:circle-nonce:v1");
    expect(CLAIM_PROOF_TAG).toBe("altinginibe:claim-proof:v1");
  });
});
