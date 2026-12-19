import { afterEach, describe, expect, it, vi } from "vitest";
import { BLOCKED_API_ERROR } from "../countryBlock";
import {
  HttpMetadataClient,
  METADATA_HTTP_TIMEOUT_MS,
  metadataErrorMessage,
  SERVER_TIME_HEADER,
} from "../metadata/client";
import { MetadataError, MetadataTransportError } from "../metadata/types";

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

describe("HttpMetadataClient response contracts and transport constraints", () => {
  it("claim treats only boolean verified === true as verified and keeps false valid", async () => {
    const client = new HttpMetadataClient("https://example.test");
    mockFetch(() => json(200, { verified: true }));
    await expect(client.claim(VAULT, CLAIM as never)).resolves.toEqual({ verified: true });

    mockFetch(() => json(200, { verified: false }));
    await expect(client.claim(VAULT, CLAIM as never)).resolves.toEqual({ verified: false });

    const invalidBodies: Array<() => Response> = [
      () => json(200, { verified: "false" }),
      () => json(200, { verified: "true" }),
      () => json(200, { verified: 1 }),
      () => json(200, { verified: 0 }),
      () => json(200, {}),
      () => json(200, null),
      () => json(200, []),
      () =>
        new Response("<!DOCTYPE html><html><body>ok</body></html>", {
          status: 200,
          headers: { "content-type": "text/html" },
        }),
    ];
    for (const makeResponse of invalidBodies) {
      mockFetch(makeResponse);
      await expect(client.claim(VAULT, CLAIM as never)).resolves.toEqual({ verified: false });
    }
  });

  it("keeps view, releaseClaim, register, addInviteCode, and rotateInviteCode contracts unchanged", async () => {
    const client = new HttpMetadataClient("https://example.test");
    const sampleView = {
      vault: VAULT,
      name: "Synthetic Circle",
      homeTimezone: "UTC",
      localTime: "12:00",
      organizer: "0x1",
      claims: [],
    };
    mockFetch(() => json(200, sampleView));
    await expect(client.view(VAULT, "code")).resolves.toEqual(sampleView);

    mockFetch(() => json(200, { released: true }));
    await expect(client.releaseClaim(VAULT, { inviteCode: "code", address: "0x1" })).resolves.toEqual({
      released: true,
    });
    mockFetch(() => json(200, { released: false }));
    await expect(client.releaseClaim(VAULT, { inviteCode: "code", address: "0x1" })).resolves.toEqual({
      released: false,
    });
    mockFetch(() => json(200, null));
    await expect(client.releaseClaim(VAULT, { inviteCode: "code", address: "0x1" })).resolves.toEqual({
      released: false,
    });
    mockFetch(() => json(200, { released: "true" }));
    await expect(client.releaseClaim(VAULT, { inviteCode: "code", address: "0x1" })).resolves.toEqual({
      released: false,
    });

    // These void methods do not adopt the strict privateClaim { ok: true } rule.
    for (const body of [{}, { ok: true }]) {
      mockFetch(() => json(200, body));
      await expect(client.register({} as never)).resolves.toBeUndefined();
      mockFetch(() => json(200, body));
      await expect(client.addInviteCode(VAULT, {} as never)).resolves.toBeUndefined();
      mockFetch(() => json(200, body));
      await expect(client.rotateInviteCode(VAULT, {} as never)).resolves.toBeUndefined();
    }
  });

  it("sets cache, redirect, referrerPolicy, timeout, baseUrl, and encoded vault on all methods", async () => {
    const baseUrl = "https://example.test";
    const vault = "0x7a017/special";
    const encoded = encodeURIComponent(vault);
    const timeoutSpy = vi.spyOn(AbortSignal, "timeout");
    const now = 1_900_000_000;
    const client = new HttpMetadataClient(baseUrl, () => now);

    const calls: Array<{
      name: string;
      method: "POST" | "PATCH";
      url: string;
      responseBody: unknown;
      invoke: () => Promise<unknown>;
    }> = [
      {
        name: "register",
        method: "POST",
        url: `${baseUrl}/api/circles`,
        responseBody: { ok: true },
        invoke: () => client.register({ vault } as never),
      },
      {
        name: "view",
        method: "POST",
        url: `${baseUrl}/api/circles/${encoded}/view`,
        responseBody: { vault, name: "C", homeTimezone: "UTC", localTime: "12:00", organizer: "0x1", claims: [] },
        invoke: () => client.view(vault, "code"),
      },
      {
        name: "claim",
        method: "POST",
        url: `${baseUrl}/api/circles/${encoded}/claims`,
        responseBody: { verified: true },
        invoke: () => client.claim(vault, CLAIM as never),
      },
      {
        name: "addInviteCode",
        method: "POST",
        url: `${baseUrl}/api/circles/${encoded}/codes`,
        responseBody: { ok: true },
        invoke: () => client.addInviteCode(vault, {} as never),
      },
      {
        name: "rotateInviteCode",
        method: "PATCH",
        url: `${baseUrl}/api/circles/${encoded}/codes`,
        responseBody: { ok: true },
        invoke: () => client.rotateInviteCode(vault, {} as never),
      },
      {
        name: "releaseClaim",
        method: "POST",
        url: `${baseUrl}/api/circles/${encoded}/claims/release`,
        responseBody: { released: true },
        invoke: () => client.releaseClaim(vault, { inviteCode: "code", address: "0x1" }),
      },
      {
        name: "privateClaim",
        method: "POST",
        url: `${baseUrl}/api/circles/${encoded}/private-claims`,
        responseBody: { ok: true },
        invoke: () =>
          client.privateClaim(vault, {
            address: "0x5ad0",
            commitment: "0xc0ffee",
            inviteCode: "code",
            displayName: "Calm Otter 42",
            joinTx: "0x7001",
            claimSecret: "0x5ec2e7",
          }),
      },
    ];

    for (const c of calls) {
      const fetchMock = vi.fn(
        async () => new Response(JSON.stringify(c.responseBody), { status: 200, headers: { [SERVER_TIME_HEADER]: String(now + 4) } })
      );
      vi.stubGlobal("fetch", fetchMock);
      await c.invoke();
      const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
      expect(url, c.name).toBe(c.url);
      expect(init.method, c.name).toBe(c.method);
      expect(init.cache, c.name).toBe("no-store");
      expect(init.redirect, c.name).toBe("error");
      expect(init.referrerPolicy, c.name).toBe("no-referrer");
      expect(init.headers, c.name).toEqual({ "content-type": "application/json" });
      expect(init.signal, c.name).toBeInstanceOf(AbortSignal);
      expect(client.serverOffsetSeconds(), c.name).toBe(4);
    }
    expect(timeoutSpy).toHaveBeenCalledTimes(calls.length);
    expect(timeoutSpy).toHaveBeenCalledWith(METADATA_HTTP_TIMEOUT_MS);
  });

  it("maps a rejected redirect fetch to MetadataTransportError on POST and PATCH", async () => {
    const client = new HttpMetadataClient("https://example.test");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      })
    );
    await expect(client.claim(VAULT, CLAIM as never)).rejects.toBeInstanceOf(MetadataTransportError);
    await expect(client.rotateInviteCode(VAULT, {} as never)).rejects.toBeInstanceOf(MetadataTransportError);
  });

  it("preserves 403, 451, 503, and 429 Retry-After behavior across common post()", async () => {
    const client = new HttpMetadataClient("https://example.test");
    mockFetch(() => json(403, { error: "Forbidden." }));
    await expect(client.claim(VAULT, CLAIM as never)).rejects.toMatchObject({
      status: 403,
      message: "Forbidden.",
    });

    mockFetch(() => new Response("", { status: 451 }));
    await expect(client.claim(VAULT, CLAIM as never)).rejects.toMatchObject({
      status: 451,
      message: BLOCKED_API_ERROR,
    });

    mockFetch(() => new Response("", { status: 503 }));
    await expect(client.claim(VAULT, CLAIM as never)).rejects.toMatchObject({
      status: 503,
      message: "Circle metadata is temporarily unavailable.",
    });

    mockFetch(() => new Response("", { status: 429, headers: { "retry-after": "33" } }));
    await expect(client.rotateInviteCode(VAULT, {} as never)).rejects.toMatchObject({
      status: 429,
      retryAfterSeconds: 33,
      message: "Too many requests. Try again later.",
    });
  });
});
