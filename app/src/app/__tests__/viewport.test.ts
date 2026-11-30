import { describe, expect, it, vi } from "vitest";

// layout.tsx pulls in fonts, next-intl and client components; only the static viewport
// export matters here, so stub the rest.
vi.mock("geist/font/sans", () => ({ GeistSans: { variable: "geist" } }));
vi.mock("geist/font/mono", () => ({ GeistMono: { variable: "geist-mono" } }));
vi.mock("next-intl", () => ({ NextIntlClientProvider: () => null }));
vi.mock("next-intl/server", () => ({
  getLocale: async () => "en",
  getMessages: async () => ({}),
  getTranslations: async () => (key: string) => key,
}));
vi.mock("@/components/AppShell", () => ({ AppShell: () => null }));
vi.mock("@/components/ServiceWorkerRegistrar", () => ({ ServiceWorkerRegistrar: () => null }));
vi.mock("../globals.css", () => ({}));

describe("root viewport", () => {
  it("opts into edge-to-edge drawing so iOS safe-area insets apply", async () => {
    const { viewport } = await import("../layout");
    expect(viewport).toMatchObject({
      viewportFit: "cover",
      width: "device-width",
      initialScale: 1,
    });
  });
});
