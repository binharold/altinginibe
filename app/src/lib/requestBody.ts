type BodyRead =
  | { kind: "ok"; text: string }
  | { kind: "tooLarge" }
  | { kind: "unreadable" };

/** Enforce the byte budget while reading a Request or Response, including chunked streams without Content-Length. */
export async function readBoundedBody(
  message: Pick<Request, "headers" | "body" | "bodyUsed">,
  maxBytes: number
): Promise<BodyRead> {
  const declared = message.headers.get("content-length")?.trim();
  if (declared && /^\d+$/.test(declared) && Number(declared) > maxBytes) {
    return { kind: "tooLarge" };
  }
  if (message.bodyUsed || message.body?.locked) return { kind: "unreadable" };
  if (!message.body) return { kind: "ok", text: "" };

  const reader = message.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return { kind: "ok", text: text + decoder.decode() };
      bytes += value.byteLength;
      if (bytes > maxBytes) {
        void reader.cancel().catch(() => undefined);
        return { kind: "tooLarge" };
      }
      text += decoder.decode(value, { stream: true });
    }
  } catch {
    return { kind: "unreadable" };
  } finally {
    reader.releaseLock();
  }
}
