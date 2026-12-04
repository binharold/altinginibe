import { spawnSync } from "node:child_process";
import path from "node:path";
import { expect, it } from "vitest";

it("resumes the shell keeper per factory and isolates failed releases", () => {
  const root = path.resolve(__dirname, "../../../..");
  const result = spawnSync("bash", ["scripts/tests/keeper.test.sh"], { cwd: root, encoding: "utf8" });
  expect(result.status, result.stderr || result.stdout).toBe(0);
});
