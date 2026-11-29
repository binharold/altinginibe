import { afterEach, describe, expect, it, vi } from "vitest";
import { BLOCKED_API_ERROR } from "../countryBlock";
import { HttpMetadataClient, metadataErrorMessage } from "../metadata/client";
import { MetadataError } from "../metadata/types";

const VAULT = "0x0123abc";
const CLAIM = {
  address: "0x1",
  inviteCode: "code",
  displayName: "Ada",
  issuedAt: 1,
  signature: ["0x1", "0x2"],
};

/** The prerendered not-found page a host can serve in place of a JSON 404 (F1). */
function htmlNotFound(): Response {
  return new Response("<!DOCTYPE html><html><body>404: This page could not be found.</body></html>", {
    status: 404,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function mockFetch(response: () => Response) {
  const fetchMock = vi.fn(async () => response());
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

async function claimError(client: HttpMetadataClient): Promise<MetadataError> {
  const err = await client.claim(VAULT, CLAIM as never).catch((e: unknown) => e);
  expect(err).toBeInstanceOf(MetadataError);
  return err as MetadataError;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("metadataErrorMessage", () => {
  it("prefers the server's JSON error", () => {
    expect(metadataErrorMessage(404, { error: "Unknown circle." }, "x")).toBe("Unknown circle.");
  });

  it("falls back to a status message when the body has no usable error", () => {
    expect(metadataErrorMessage(404, {}, "Claim failed")).toBe("Not found.");
    expect(metadataErrorMessage(404, { error: 42 }, "Claim failed")).toBe("Not found.");
    expect(metadataErrorMessage(404, { error: "  " }, "Claim failed")).toBe("Not found.");
    expect(metadataErrorMessage(451, null, "Claim failed")).toBe(BLOCKED_API_ERROR);
    expect(metadataErrorMessage(503, {}, "Claim failed")).toBe(
      "Circle metadata is temporarily unavailable."
    );
  });

  it("uses the caller's fallback for other statuses", () => {
    expect(metadataErrorMessage(500, {}, "Claim failed")).toBe("Claim failed");
  });
});

describe("HttpMetadataClient with a host-replaced HTML error page (F1)", () => {
  it("view returns null for an HTML 404, same as for the JSON 404", async () => {
    const client = new HttpMetadataClient();
    mockFetch(htmlNotFound);
    await expect(client.view(VAULT, "code")).resolves.toBeNull();
    mockFetch(() => json(404, { error: "Not found." }));
    await expect(client.view(VAULT, "code")).resolves.toBeNull();
  });

  it("claim keeps the 404 meaning instead of a generic 'Claim failed'", async () => {
    const client = new HttpMetadataClient();
    mockFetch(htmlNotFound);
    const err = await claimError(client);
    expect(err.status).toBe(404);
    expect(err.message).toBe("Not found.");
  });

  it("claim still shows the server's JSON message when it arrives", async () => {
    const client = new HttpMetadataClient();
    mockFetch(() => json(401, { error: "Signature expired." }));
    const err = await claimError(client);
    expect(err.status).toBe(401);
    expect(err.message).toBe("Signature expired.");
  });

  it("claim keeps the generic message for an unexpected non-JSON 500", async () => {
    const client = new HttpMetadataClient();
    mockFetch(() => new Response("Internal Server Error", { status: 500 }));
    const err = await claimError(client);
    expect(err.message).toBe("Claim failed");
  });

  it("claim returns the verified flag on success and posts JSON to the claims route", async () => {
    const client = new HttpMetadataClient("https://example.test");
    const fetchMock = mockFetch(() => json(200, { verified: true }));
    await expect(client.claim(VAULT, CLAIM as never)).resolves.toEqual({ verified: true });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`https://example.test/api/circles/${VAULT}/claims`);
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toMatchObject({ inviteCode: "code" });
  });

  it("register and addInviteCode map an HTML 404 to the status message too", async () => {
    const client = new HttpMetadataClient();
    mockFetch(htmlNotFound);
    await expect(client.register({} as never)).rejects.toMatchObject({ status: 404, message: "Not found." });
    mockFetch(htmlNotFound);
    await expect(client.addInviteCode(VAULT, {} as never)).rejects.toMatchObject({
      status: 404,
      message: "Not found.",
    });
  });

  it("carries the server's NAME_TAKEN code on MetadataError (O-2) and ignores unknown codes", async () => {
    const client = new HttpMetadataClient();
    mockFetch(() => json(409, { error: "Name already taken in this circle.", code: "NAME_TAKEN" }));
    const err = await claimError(client);
    expect(err).toMatchObject({ status: 409, code: "NAME_TAKEN", message: "Name already taken in this circle." });

    mockFetch(() => json(409, { error: "Stale or replayed signature.", code: "SOMETHING_ELSE" }));
    expect((await claimError(client)).code).toBeUndefined();
    mockFetch(() => json(409, { error: "Stale or replayed signature." }));
    expect((await claimError(client)).code).toBeUndefined();

    mockFetch(() => json(409, { error: "Name already taken in this circle.", code: "NAME_TAKEN" }));
    await expect(client.register({} as never)).rejects.toMatchObject({ code: "NAME_TAKEN" });
  });

  it("maps a 429 with no JSON body to the rate-limit message", async () => {
    const client = new HttpMetadataClient();
    mockFetch(() => new Response("", { status: 429, headers: { "retry-after": "30" } }));
    expect((await claimError(client)).message).toBe("Too many requests. Try again later.");
  });
});
