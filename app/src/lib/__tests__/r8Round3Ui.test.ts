import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import enMessages from "../../../messages/en.json";

const COMPONENTS_DIR = path.join(__dirname, "..", "..", "components");

function readComponent(fileName: string): string {
  return fs.readFileSync(path.join(COMPONENTS_DIR, fileName), "utf8");
}

function extractFunctionBody(source: string, fnSignature: string): string {
  const start = source.indexOf(fnSignature);
  if (start === -1) {
    throw new Error(`Could not find ${fnSignature}`);
  }
  const braceStart = source.indexOf("{", start);
  let depth = 0;
  for (let i = braceStart; i < source.length; i += 1) {
    if (source[i] === "{") depth += 1;
    else if (source[i] === "}") {
      depth -= 1;
      if (depth === 0) {
        return source.slice(braceStart, i + 1);
      }
    }
  }
  throw new Error(`Unclosed brace for ${fnSignature}`);
}

describe("R8 round 3 UI wiring (Start nits 1-4 & leave S-1)", () => {
  const homeSource = readComponent("HomeDashboard.tsx");
  const formingSource = readComponent("FormingConfirmationPanel.tsx");

  it("Nit 3: handleRefreshSession only calls ensureSessionCovers and never auto-retries a vault write", () => {
    const forbiddenWrites = [
      "payContribution",
      "payArrears",
      "releasePayout",
      "settleRound",
      "leaveCircle",
      "startCircle",
      "confirmOrder",
      "setPayoutOrder",
      "approveMember",
      "rejectRequest",
      "removeMember",
      "cancelCircle",
    ];

    for (const [name, src] of [
      ["HomeDashboard", homeSource],
      ["FormingConfirmationPanel", formingSource],
    ] as const) {
      const body = extractFunctionBody(src, "async function handleRefreshSession()");
      expect(body, `${name} must call ensureSessionCovers`).toContain(
        "await ensureSessionCovers(vault)"
      );
      for (const writeName of forbiddenWrites) {
        expect(
          body,
          `${name}.handleRefreshSession must not auto-retry ${writeName}`
        ).not.toContain(writeName);
      }
    }
  });

  it("Nit 3: FormingConfirmationPanel cleans up its 30s start-gate interval on unmount", () => {
    expect(formingSource).toContain("window.setInterval");
    expect(formingSource).toContain("30_000");
    expect(formingSource).toContain("return () => window.clearInterval(timer)");
  });

  it("Nit 2: refreshingSession disables action buttons and guards handlers in both components", () => {
    // FormingConfirmationPanel
    expect(formingSource).toContain("const actionBusy = busy || refreshingSession;");
    expect(formingSource).toContain("if (busy || refreshingSession) return;");
    expect(formingSource).toContain("disabled={!startGate.canClickStart || actionBusy}");
    expect(formingSource).toContain("busy={actionBusy}");

    // HomeDashboard
    expect(homeSource).toContain(
      "if (!details || payingRound !== null || refreshingSession) return;"
    );
    expect(homeSource).toContain(
      "if (!details || releasingRound !== null || refreshingSession) return;"
    );
    expect(homeSource).toContain(
      "if (!details || settlingRound !== null || refreshingSession) return;"
    );
    expect(homeSource).toContain(
      "if (!details || leaving || refreshingSession) return;"
    );
    expect(homeSource).toContain("disabled={payingRound !== null || refreshingSession}");
    expect(homeSource).toContain("disabled={settlingRound !== null || refreshingSession}");
    expect(homeSource).toContain("disabled={releasingRound !== null || refreshingSession}");
    expect(homeSource).toContain(
      "disabled={leaving || refreshingSession || !leaveImpact.allowed}"
    );
  });

  it("Nit 1 & Nit 4: FormingConfirmationPanel gates deadline banners via getStartWindowBanner and uses estimateChainNowSeconds", () => {
    expect(formingSource).toContain("estimateChainNowSeconds({");
    expect(formingSource).toContain(
      "const startWindowBanner = getStartWindowBanner(chainMode, proposedValidation);"
    );
  });

  it("S-1: HomeDashboard re-checks leave impact before sending and uses en.json for the changed notice", () => {
    expect(homeSource).toContain("confirmLeaveWithFreshCheck({");
    expect(homeSource).toContain("estimateChainNowSeconds({");
    expect(homeSource).toContain('tHome("leaveImpactChangedNotice")');
    expect(enMessages.home.leaveImpactChangedNotice).toBeTruthy();
  });
});
