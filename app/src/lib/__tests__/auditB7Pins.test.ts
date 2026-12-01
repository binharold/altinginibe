/**
 * 2026-12-01 audit (aq2) Bulgu 7: the bounded Cartridge session relies on how Starkzap 4.0.1
 * forwards a non-array policy object (r9SecurityReview.test.ts checks the installed code). Keep
 * both SDKs on exact versions, so an update is a deliberate change that reruns those checks.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const APP_DIR = path.resolve(__dirname, "../../..");

describe("Bulgu 7: wallet SDKs are pinned exactly", () => {
  it("package.json and the lockfile name the exact Starkzap and Cartridge versions", () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(APP_DIR, "package.json"), "utf8"));
    const lock = JSON.parse(fs.readFileSync(path.join(APP_DIR, "package-lock.json"), "utf8"));
    const pins = { starkzap: "4.0.1", "@cartridge/controller": "0.13.16" };
    for (const [name, version] of Object.entries(pins)) {
      expect(pkg.dependencies[name], name).toBe(version);
      expect(lock.packages[`node_modules/${name}`]?.version, name).toBe(version);
    }
  });
});
