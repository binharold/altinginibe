type HttpBody = Pick<Request, "headers" | "body" | "bodyUsed"> & { signal?: AbortSignal };

type BodyRead =
  | { kind: "ok"; text: string }
  | { kind: "tooLarge" }
  | { kind: "timedOut" }
  | { kind: "unreadable" };

const BODY_READ_TIMEOUT_MS = 5_000;

/** Bound the read of a Request or Response by bytes and elapsed time, including chunked bodies. */
export async function readBoundedBody(
  message: HttpBody,
  maxBytes: number,
  timeoutMs = BODY_READ_TIMEOUT_MS
): Promise<BodyRead> {
  const declared = message.headers.get("content-length")?.trim();
  if (declared && /^\d+$/.test(declared) && Number(declared) > maxBytes) {
    return { kind: "tooLarge" };
  }
  if (message.bodyUsed || message.body?.locked || message.signal?.aborted) {
    return { kind: "unreadable" };
  }
  if (!message.body) return { kind: "ok", text: "" };

  const reader = message.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const cancel = () => { void reader.cancel().catch(() => undefined); };
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    cancel();
  }, timeoutMs);
  message.signal?.addEventListener("abort", cancel, { once: true });
  let bytes = 0;
  let text = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (timedOut) return { kind: "timedOut" };
      if (message.signal?.aborted) return { kind: "unreadable" };
      if (done) return { kind: "ok", text: text + decoder.decode() };
      bytes += value.byteLength;
      if (bytes > maxBytes) {
        cancel();
        return { kind: "tooLarge" };
      }
      text += decoder.decode(value, { stream: true });
    }
  } catch {
    cancel();
    return { kind: timedOut ? "timedOut" : "unreadable" };
  } finally {
    clearTimeout(timer);
    message.signal?.removeEventListener("abort", cancel);
    reader.releaseLock();
  }
}
