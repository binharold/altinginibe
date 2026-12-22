import { spawnSync } from "node:child_process";
import path from "node:path";
import { expect, it } from "vitest";

// The shell suite runs 26 keeper scenarios in child processes: about 6 s alone, more while the
// rest of the suite runs in parallel. Vitest's default 5 s limit timed it out under load.
const KEEPER_SUITE_TIMEOUT_MS = 60_000;

it("resumes the shell keeper per factory and isolates failed releases", () => {
  const root = path.resolve(__dirname, "../../../..");
  const result = spawnSync("bash", ["scripts/tests/keeper.test.sh"], { cwd: root, encoding: "utf8" });
  expect(result.status, result.stderr || result.stdout).toBe(0);
}, KEEPER_SUITE_TIMEOUT_MS);
