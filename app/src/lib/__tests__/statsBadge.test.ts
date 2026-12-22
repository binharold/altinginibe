import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import en from "../../../messages/en.json";
import { statsBadgeKey } from "../statsBadge";

describe("XST-4 stats network badge", () => {
  it("shows the neutral testnet badge while loading, on error and when unavailable", () => {
    expect(statsBadgeKey({ kind: "loading" })).toBe("testnetBadge");
    expect(statsBadgeKey({ kind: "error" })).toBe("testnetBadge");
    expect(statsBadgeKey({ kind: "unavailable" })).toBe("testnetBadge");
  });

  it("names the network only when the API answered ok", () => {
    expect(statsBadgeKey({ kind: "ok", data: { network: "devnet" } })).toBe("devnetBadge");
    expect(statsBadgeKey({ kind: "ok", data: { network: "sepolia" } })).toBe("sepoliaBadge");
    expect(statsBadgeKey({ kind: "ok", data: { network: "other" } })).toBe("testnetBadge");
  });

  it("has English strings for every badge key and the XST-1/XST-5 wording", () => {
    expect(en.stats.testnetBadge).toBe("Testnet only · test tokens, not real money");
    expect(en.stats.devnetBadge).toMatch(/devnet/);
    expect(en.stats.sepoliaBadge).toMatch(/Sepolia/);
    expect(en.stats.totalPaidOutLabel).toBe("Released from vaults");
    expect(en.stats.howComputedBody).toContain(
      "Includes test circles created by the team and by anyone on testnet; these are activity counts, not user counts."
    );
    expect(en.stats.howComputedBody).toContain(
      "direct arrears transfers are not included in the released total"
    );
  });
});

describe("XST-8 / XST-9 stats page semantics and accessibility", () => {
  const source = readFileSync(path.resolve(__dirname, "../../app/stats/page.tsx"), "utf8");

  it("uses useLocale, <dl>/<dt>/<dd>, <time dateTime=...>, and a 44px focus-visible retry button", () => {
    expect(source).toContain("useLocale()");
    expect(source).toContain("<dl ");
    expect(source).toContain("<dt ");
    expect(source).toContain("<dd ");
    expect(source).toContain("<time dateTime={new Date(state.data.asOfTimestamp * 1000).toISOString()}>");
    expect(source).toContain("focus-visible:ring-2");
    expect(source).toContain("min-h-[44px]");
    expect(source).toContain("state.data.partialCircles");
    expect(source).toContain("state.data.partialActivity");
  });
});
