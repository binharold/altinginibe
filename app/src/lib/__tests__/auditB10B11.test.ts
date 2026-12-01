/**
 * 2026-12-01 audit (aq2):
 * - Bulgu 10: dates on screen follow the active language (Urdu, Tagalog), not always English.
 * - Bulgu 11: the device keyring's invite-code map is bounded (least recently used go first).
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { MAX_STORED_INVITE_CODES, MemoryInviteKeyring } from "../chain/keyring";
import { formatDeadlineForViewer, formatLocalMonth } from "../dates";

const SRC = path.resolve(__dirname, "../..");
const UI_FILES = [
  "components/FormingConfirmationPanel.tsx",
  "components/PaymentReminderCard.tsx",
  "components/forming/OrderScheduleEditor.tsx",
  "components/HomeDashboard.tsx",
  "app/stats/page.tsx",
  "app/create/page.tsx",
  "app/join/[id]/page.tsx",
];

const vault = (i: number) => `0x${(0x7a0000 + i).toString(16)}`;

describe("Bulgu 10: dates in the active language", () => {
  it("no screen formats a date with a fixed English locale", () => {
    for (const file of UI_FILES) {
      const source = fs.readFileSync(path.join(SRC, file), "utf8");
      expect(source, file).not.toMatch(/format(?:Local\w*|DeadlineForViewer)\([^)]*"en-US"/);
      expect(source, file).toContain("useLocale()");
    }
  });

  it("the formatters render Urdu and Tagalog month names", () => {
    const march2030 = 1_900_000_000;
    expect(formatLocalMonth(march2030, "ur")).toContain("مارچ");
    expect(formatLocalMonth(march2030, "tl")).toContain("Marso");
    expect(formatDeadlineForViewer(march2030, "Asia/Karachi", "Asia/Karachi", "ur").local).toContain("مارچ");
  });
});

describe("Bulgu 11: the invite-code map is bounded", () => {
  it("keeps at most MAX_STORED_INVITE_CODES codes, dropping the least recently used", () => {
    const keyring = new MemoryInviteKeyring();
    const total = MAX_STORED_INVITE_CODES + 6;
    for (let i = 0; i < total; i += 1) keyring.set(vault(i), `code-${i}`);
    const stored = Array.from({ length: total }, (_, i) => keyring.get(vault(i)));
    expect(stored.filter((c) => c !== null)).toHaveLength(MAX_STORED_INVITE_CODES);
    expect(stored.slice(0, 6)).toEqual(Array(6).fill(null));
    expect(keyring.get(vault(total - 1))).toBe(`code-${total - 1}`);
  });

  it("a circle used again moves to the front and is kept", () => {
    const keyring = new MemoryInviteKeyring();
    keyring.set(vault(0), "first");
    for (let i = 1; i < MAX_STORED_INVITE_CODES; i += 1) keyring.set(vault(i), `code-${i}`);
    keyring.setLastUsed(vault(0));
    keyring.set(vault(1000), "newest");
    expect(keyring.get(vault(0))).toBe("first");
    expect(keyring.get(vault(1))).toBeNull();
    expect(keyring.get(vault(1000))).toBe("newest");
    expect(keyring.lastUsed()).toBe(vault(0));
  });
});
