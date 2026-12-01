import { describe, expect, it, vi } from "vitest";
import { readBoundedBody } from "../requestBody";

function streamedRequest(stream: ReadableStream<Uint8Array>): Request {
  const init: RequestInit & { duplex: "half" } = { method: "POST", body: stream, duplex: "half" };
  return new Request("https://app.example.test", init);
}

describe("bounded request body", () => {
  it("counts raw bytes and preserves text split across chunks", async () => {
    const bytes = new TextEncoder().encode("ç");
    const request = streamedRequest(new ReadableStream({
      start(controller) {
        controller.enqueue(bytes.subarray(0, 1));
        controller.enqueue(bytes.subarray(1));
        controller.close();
      },
    }));
    await expect(readBoundedBody(request, 2)).resolves.toEqual({ kind: "ok", text: "ç" });
  });

  it("stops reading and cancels when the byte budget is crossed", async () => {
    const cancel = vi.fn();
    const request = streamedRequest(new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array(2));
        controller.enqueue(new Uint8Array(2));
      },
      cancel,
    }));
    await expect(readBoundedBody(request, 3)).resolves.toEqual({ kind: "tooLarge" });
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("cancels an unfinished body when its total read time expires", async () => {
    const cancel = vi.fn();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(new TextEncoder().encode("{")); },
      cancel,
    });

    await expect(readBoundedBody(streamedRequest(stream), 100, 10))
      .resolves.toEqual({ kind: "timedOut" });
    expect(cancel).toHaveBeenCalledOnce();
    expect(stream.locked).toBe(false);
  });

  it("never parses a partial body when the client aborts", async () => {
    const controller = new AbortController();
    const cancel = vi.fn();
    const request = new Request("https://app.example.test", {
      method: "POST",
      body: new ReadableStream<Uint8Array>({ cancel }),
      duplex: "half",
      signal: controller.signal,
    } as RequestInit);
    const result = readBoundedBody(request, 100);
    controller.abort();
    await expect(result).resolves.toEqual({ kind: "unreadable" });
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("distinguishes a read failure from an empty body", async () => {
    const failed = streamedRequest(new ReadableStream({
      start(controller) { controller.error(new Error("Disconnected")); },
    }));
    await expect(readBoundedBody(failed, 10)).resolves.toEqual({ kind: "unreadable" });
    await expect(readBoundedBody(new Request("https://app.example.test"), 10))
      .resolves.toEqual({ kind: "ok", text: "" });
  });
});
