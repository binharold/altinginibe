import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import enMessages from "../../../messages/en.json";

function collectSourceFiles(dir: string): string[] {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const files: string[] = [];

  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "__tests__") continue;
      files.push(...collectSourceFiles(fullPath));
    } else if (entry.isFile() && /\.(ts|tsx)$/.test(entry.name)) {
      files.push(fullPath);
    }
  }

  return files;
}

function getNestedValue(
  obj: Record<string, unknown>,
  keyPath: string
): unknown {
  return keyPath.split(".").reduce<unknown>((acc, part) => {
    if (acc && typeof acc === "object" && part in acc) {
      return (acc as Record<string, unknown>)[part];
    }
    return undefined;
  }, obj);
}

describe("i18n message coverage", () => {
  it("contains every UI string key referenced in src/ inside messages/en.json", () => {
    const srcDir = path.resolve(__dirname, "../..");
    const files = collectSourceFiles(srcDir);
    expect(files.length).toBeGreaterThan(0);

    const missingKeys: string[] = [];
    let checkedKeyCount = 0;

    for (const filePath of files) {
      const content = fs.readFileSync(filePath, "utf8");
      const translatorDeclRegex =
        /const\s+(\w+)\s*=\s*(?:await\s+)?(?:useTranslations|getTranslations)\(\s*["']([^"']+)["']\s*\)/g;

      const namespaces = new Map<string, string>();
      for (const match of content.matchAll(translatorDeclRegex)) {
        namespaces.set(match[1], match[2]);
      }

      for (const [varName, namespace] of namespaces.entries()) {
        const callRegex = new RegExp(
          `\\b${varName}\\(\\s*["']([^"']+)["']`,
          "g"
        );
        for (const callMatch of content.matchAll(callRegex)) {
          const fullKey = `${namespace}.${callMatch[1]}`;
          checkedKeyCount += 1;
          const value = getNestedValue(
            enMessages as unknown as Record<string, unknown>,
            fullKey
          );
          if (typeof value !== "string" || value.trim().length === 0) {
            missingKeys.push(`${path.relative(srcDir, filePath)}: ${fullKey}`);
          }
        }
      }
    }

    expect(checkedKeyCount).toBeGreaterThan(20);
    expect(missingKeys).toEqual([]);
  });

  it("includes dynamic period keys in messages/en.json", () => {
    expect(enMessages.common.weekly).toBeTruthy();
    expect(enMessages.common.monthly).toBeTruthy();
  });

  it("contains no red-line wording (yield, interest, auction, bid, lottery, shuffle)", () => {
    const serialized = JSON.stringify(enMessages);
    expect(serialized).not.toMatch(
      /\b(yield|interest|apy|apr|auction|bid|bidding|lottery|shuffle)\b/i
    );
  });
});
