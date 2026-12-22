import { expect, test } from "@playwright/test";

// A-5: every page response carries the script policy with a fresh nonce, every script tag the
// server renders carries that nonce, and the browser refuses nothing. The policy is enforced by default;
// CSP_SCRIPT_POLICY=report sends the same policy as report-only (docs/DEPLOY.md, "Page script policy").
type WithViolations = Window & { __cspViolations?: string[] };

for (const path of ["/", "/create", "/stats"]) {
  test(`page policy on ${path}: the nonce on every rendered script and no violation`, async ({ page }) => {
    const origin = `http://127.0.0.1:${process.env.APP_PORT}`;
    const consoleReports: string[] = [];
    await page.addInitScript(() => {
      const w = window as WithViolations;
      w.__cspViolations = [];
      document.addEventListener("securitypolicyviolation", (e) => {
        w.__cspViolations!.push(`${e.effectiveDirective} ${e.blockedURI || "inline"}`);
      });
    });
    page.on("console", (msg) => {
      if (/Content Security Policy|Refused to/i.test(msg.text())) consoleReports.push(msg.text());
    });

    const response = await page.goto(origin + path, { waitUntil: "networkidle" });
    const headers = response!.headers();
    const policy = headers["content-security-policy-report-only"] ?? headers["content-security-policy"] ?? "";
    const nonce = /'nonce-([^']+)'/.exec(policy)?.[1];
    expect(nonce).toBeTruthy();
    expect(policy).toContain("'strict-dynamic'");

    // A second load gets a different nonce.
    const again = await page.request.get(origin + path);
    const againPolicy = again.headers()["content-security-policy-report-only"] ?? again.headers()["content-security-policy"] ?? "";
    expect(/'nonce-([^']+)'/.exec(againPolicy)?.[1]).not.toBe(nonce);

    // Every script tag the server rendered carries this response's nonce. Scripts a trusted script
    // adds later (chunk loading) need none under 'strict-dynamic'; the violation check covers them.
    const tags = (await response!.text()).match(/<script\b[^>]*>/g) ?? [];
    expect(tags.length).toBeGreaterThan(0);
    expect(tags.filter((tag) => !tag.includes(`nonce="${nonce}"`))).toEqual([]);
    const violations = await page.evaluate(() => (window as WithViolations).__cspViolations ?? []);
    expect([...violations, ...consoleReports]).toEqual([]);
  });
}

// RFP red line 4 (invite-only): pages that open or show a circle tell search engines not to index
// them or follow their links; the public create and stats pages stay indexable.
test("circle and invite pages send noindex, public pages do not", async ({ request }) => {
  const origin = `http://127.0.0.1:${process.env.APP_PORT}`;
  const vault = "0x0123456789abcdef";
  for (const path of ["/", `/?circle=${vault}`, `/join/${vault}`, "/invite", `/invite/${vault}`]) {
    const res = await request.get(origin + path);
    expect(res.headers()["x-robots-tag"], path).toBe("noindex, nofollow");
  }
  for (const path of ["/create", "/stats"]) {
    const res = await request.get(origin + path);
    expect(res.headers()["x-robots-tag"], path).toBeUndefined();
  }
});
