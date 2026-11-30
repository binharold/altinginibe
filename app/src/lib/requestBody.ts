type BodyRead =
  | { kind: "ok"; text: string }
  | { kind: "tooLarge" }
  | { kind: "unreadable" };

/** Enforce the byte budget while reading, including requests without Content-Length. */
export async function readBoundedBody(request: Request, maxBytes: number): Promise<BodyRead> {
  const declared = request.headers.get("content-length");
  if (declared && /^\d+$/.test(declared) && Number(declared) > maxBytes) {
    return { kind: "tooLarge" };
  }
  if (request.bodyUsed || request.body?.locked) return { kind: "unreadable" };
  if (!request.body) return { kind: "ok", text: "" };

  const reader = request.body.getReader();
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
