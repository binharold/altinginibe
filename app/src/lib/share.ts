/**
 * Pure URL builders for invite link sharing (WhatsApp, Telegram, SMS)
 * and feature detection for the Web Share API.
 */

export function buildWhatsAppShareUrl(text: string): string {
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}

export function buildTelegramShareUrl(url: string, text: string): string {
  return `https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(text)}`;
}

export function buildSmsShareUrl(text: string): string {
  return `sms:?&body=${encodeURIComponent(text)}`;
}

export function canUseWebShare(
  nav: { share?: unknown } | undefined = typeof navigator !== "undefined"
    ? navigator
    : undefined
): boolean {
  return typeof nav?.share === "function";
}
