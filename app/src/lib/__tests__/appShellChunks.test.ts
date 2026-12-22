import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const read = (rel: string) => readFileSync(join(__dirname, "..", "..", rel), "utf8");

describe("app shell chunks", () => {
  it("keeps the wallet parts out of the static shell, so /blocked does not load starknet.js", () => {
    const shell = read("components/AppShell.tsx");
    // A static import would put the wallet SDKs back into every page's first chunk,
    // including the minimal /blocked shell (measured: 971 KiB → 521 KiB of JS without them).
    expect(shell).not.toMatch(/^import[^;]*from "\.\/(WalletBar|TxStatusToast|navInvite|shellWallet)"/m);
    expect(shell).not.toMatch(/^import[^;]*from "@\/lib\/(wallets|chain|services|strk20)/m);
    for (const name of ["WalletBar", "TxStatusToast", "NavInvite"]) {
      expect(shell).toContain(`const ${name} = dynamic(() => import("./shellWallet")`);
    }
  });
});
