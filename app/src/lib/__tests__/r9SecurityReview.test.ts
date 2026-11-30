import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildSessionPolicies } from "../wallets/starkzapWallet";
import { ERC20_ENTRYPOINTS, VAULT_WRITE_ENTRYPOINTS } from "../contract/names";

// docs/reviews/R9-security-review.md

describe("R9 security review", () => {
  it("R9-4: Next.js does not send X-Powered-By", () => {
    const config = fs.readFileSync(path.resolve(__dirname, "../../../next.config.ts"), "utf8");
    expect(config).toMatch(/poweredByHeader:\s*false/);
  });

  // R9-1 and R9-2 are open (they need the phone passkey test). These assertions pin the
  // current policy shape so the fix has to update them on purpose.
  it("R9-1/R9-2 (open): the session policy still allows token approve and leave by method name only", () => {
    const token = "0x0abc";
    const vault = "0x0def";
    const policies = buildSessionPolicies(
      { factoryAddress: "0x0123", tokenAddress: token, network: "sepolia" },
      [vault]
    );
    const approve = policies.find((p) => p.method === ERC20_ENTRYPOINTS.approve);
    expect(approve).toEqual({ target: token, method: "approve" });
    expect(policies.some((p) => p.method === VAULT_WRITE_ENTRYPOINTS.leave)).toBe(true);
  });
});
