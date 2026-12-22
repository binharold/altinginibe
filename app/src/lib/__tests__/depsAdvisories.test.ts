/**
 * 2026-12-20 dependency advisories: the lockfile must not install a version that a known
 * advisory covers, except the one documented exception below. Checks the lockfile only (no
 * network), so a dependency update that brings an affected version back fails here.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const APP_DIR = path.resolve(__dirname, "../../..");

type Version = [number, number, number];

function parse(version: string): Version {
  const [major, minor, patch] = version.split(/[.+-]/).map((part) => Number(part));
  return [major, minor, patch];
}

function lessThan(a: Version, b: Version): boolean {
  for (let i = 0; i < 3; i += 1) {
    if (a[i] !== b[i]) return a[i] < b[i];
  }
  return false;
}

/** Affected range per advisory: `from` inclusive, `fixed` exclusive. */
const ADVISORIES: { name: string; id: string; from: string; fixed: string }[] = [
  { name: "zod", id: "GHSA-mrhx-c7xc-m3w5", from: "0.0.0", fixed: "4.6.6" },
  { name: "semver", id: "GHSA-rfgr-cjwv-66j6", from: "7.0.0", fixed: "7.8.6" },
  { name: "cross-spawn", id: "GHSA-w3gc-668g-rf8f", from: "7.0.0", fixed: "7.1.1" },
  { name: "minimatch", id: "GHSA-3924-r96c-gp9w", from: "11.0.6", fixed: "11.0.10" },
  // abitype <= 1.0.9 is flagged only through its zod 3 peer.
  { name: "abitype", id: "GHSA-mrhx-c7xc-m3w5 (via zod)", from: "0.0.0", fixed: "1.0.10" },
];

/**
 * @reown/appkit-wallet pins zod 3.22.4 exactly (1.8.19 and the latest 2.0.0); no zod 3.x has the fix and
 * zod 4 is not API compatible. Cartridge's browser bundle never imports the WalletConnect
 * provider, so this copy is not part of the built app (see docs/DECISIONS.md, 2026-12-20).
 */
const ACCEPTED = new Set(["node_modules/@reown/appkit-wallet/node_modules/zod"]);

describe("dependency advisories", () => {
  const lock = JSON.parse(fs.readFileSync(path.join(APP_DIR, "package-lock.json"), "utf8")) as {
    packages: Record<string, { version?: string }>;
  };

  it("installs no affected version outside the documented exception", () => {
    const affected: string[] = [];
    for (const [location, entry] of Object.entries(lock.packages)) {
      if (!entry.version || ACCEPTED.has(location)) continue;
      const name = location.slice(location.lastIndexOf("node_modules/") + "node_modules/".length);
      for (const advisory of ADVISORIES) {
        if (advisory.name !== name) continue;
        const version = parse(entry.version);
        if (!lessThan(version, parse(advisory.from)) && lessThan(version, parse(advisory.fixed))) {
          affected.push(`${location}@${entry.version} (${advisory.id})`);
        }
      }
    }
    expect(affected).toEqual([]);
  });

  it("keeps the documented exception at the version the decision covers", () => {
    for (const location of ACCEPTED) {
      expect(lock.packages[location]?.version, location).toBe("3.22.4");
    }
  });
});
