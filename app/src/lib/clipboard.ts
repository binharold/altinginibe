/**
 * Copies text on phones where the async Clipboard API is missing or refused (older iOS,
 * in-app browsers, pages without clipboard permission): falls back to a hidden textarea and
 * document.execCommand("copy"), which must run inside the tap that asked for the copy.
 * Returns false when neither works, so the caller can ask the user to copy by hand.
 */
export async function copyText(text: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && typeof navigator.clipboard?.writeText === "function") {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to the legacy path.
    }
  }
  return legacyCopy(text);
}

function legacyCopy(text: string): boolean {
  if (typeof document === "undefined" || typeof document.execCommand !== "function") return false;
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  // Off screen, but not display:none (a hidden element cannot be selected).
  area.style.position = "fixed";
  area.style.top = "0";
  area.style.left = "-9999px";
  area.style.opacity = "0";
  // iOS zooms into inputs under 16px; this one is never seen, keep the page still.
  area.style.fontSize = "16px";
  document.body.appendChild(area);
  try {
    area.focus();
    area.select();
    area.setSelectionRange(0, text.length);
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    area.remove();
  }
}
