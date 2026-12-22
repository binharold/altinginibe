import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import enMessages from "../../../messages/en.json";
import { eventHistoryNotice, eventHistoryNoticeBodyKey } from "../circleRules";
import { HttpMetadataClient } from "../metadata/client";
import type { CircleMetadataClient } from "../metadata/types";

const CHAIN_DIR = path.join(__dirname, "..", "chain");
const COMPONENTS_DIR = path.join(__dirname, "..", "..", "components");

describe("R8 round 4 follow-up (a): Forming-specific truncated-history text", () => {
  const home = enMessages.home as Record<string, string>;

  it("uses the Forming body only for a truncated scan in the Forming phase", () => {
    expect(eventHistoryNoticeBodyKey("truncated", "Forming")).toBe("historyTruncatedFormingBody");
    expect(eventHistoryNoticeBodyKey("truncated", "Active")).toBe("historyTruncatedBody");
    expect(eventHistoryNoticeBodyKey("truncated", "Completed")).toBe("historyTruncatedBody");
    expect(eventHistoryNoticeBodyKey("truncated", "Cancelled")).toBe("historyTruncatedBody");
    expect(eventHistoryNoticeBodyKey("unavailable", "Forming")).toBe("historyUnavailableBody");
    expect(eventHistoryNoticeBodyKey("unavailable", "Active")).toBe("historyUnavailableBody");
  });

  it("maps a Forming circle with the F1 truncated flag to the Forming text", () => {
    const circle = { eventHistoryAvailable: true, eventHistoryTruncated: true, phase: "Forming" as const };
    const notice = eventHistoryNotice(circle);
    expect(notice).toBe("truncated");
    expect(eventHistoryNoticeBodyKey(notice!, circle.phase)).toBe("historyTruncatedFormingBody");
  });

  it("the Forming text exists and does not talk about rounds that do not exist yet", () => {
    const body = home.historyTruncatedFormingBody;
    expect(typeof body).toBe("string");
    expect(body).not.toMatch(/late flag/i);
    expect(body).not.toMatch(/payout release/i);
    // The Active / Completed text is unchanged.
    expect(home.historyTruncatedBody).toMatch(/Late flags and some payout releases/);
  });

  it("HomeDashboard picks the body through the phase-aware helper", () => {
    const src = fs.readFileSync(path.join(COMPONENTS_DIR, "HomeDashboard.tsx"), "utf8");
    expect(src).toContain("eventHistoryNoticeBodyKey(historyNotice, circle.phase)");
    expect(src).not.toContain('tHome("historyTruncatedBody")');
  });
});

describe("R8 round 4 follow-up (b): serverOffsetSeconds lives on the shared interface", () => {
  it("HttpMetadataClient satisfies CircleMetadataClient including the optional hint", () => {
    const client: CircleMetadataClient = new HttpMetadataClient("", () => 1_000);
    expect(client.serverOffsetSeconds?.()).toBeNull();
  });

  it("a fake without the hint still type-checks as a CircleMetadataClient", () => {
    const fake: CircleMetadataClient = {
      register: async () => {},
      view: async () => null,
      claim: async () => ({ verified: false }),
      addInviteCode: async () => {},
    };
    expect(fake.serverOffsetSeconds).toBeUndefined();
  });

  it("starknetCircleService no longer declares its own clock-hint type", () => {
    const src = fs.readFileSync(path.join(CHAIN_DIR, "starknetCircleService.ts"), "utf8");
    expect(src).not.toContain("ServerClockHint");
    expect(src).toContain("this.metadata.serverOffsetSeconds?.()");
  });
});

describe("R8 round 4 follow-up (c): no personal machine paths in the repo", () => {
  const ROOT = path.join(__dirname, "..", "..", "..", "..");
  const SKIP = new Set(["node_modules", ".next", ".open-next", ".wrangler", ".git", "target", "out", "coverage", ".snfoundry_cache"]);

  function walk(dir: string, out: string[]): void {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (SKIP.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full, out);
      else if (/\.(md|ts|tsx|js|mjs|cjs|json|sh|yml|yaml|txt)$/.test(entry.name)) out.push(full);
    }
  }

  it("app/, docs/, scripts/ and README.md hold no /Users/<real-name>/ path", () => {
    const files: string[] = [path.join(ROOT, "README.md")];
    for (const dir of ["app", "docs", "scripts"]) walk(path.join(ROOT, dir), files);
    const offenders: string[] = [];
    for (const file of files) {
      const lines = fs.readFileSync(file, "utf8").split("\n");
      lines.forEach((line, i) => {
        // Placeholders such as /Users/<user-name>/ are fine; a real name is not.
        if (/\/Users\/(?!<)[A-Za-z0-9._-]+/.test(line)) {
          offenders.push(`${path.relative(ROOT, file)}:${i + 1}`);
        }
      });
    }
    expect(offenders).toEqual([]);
  });
});
