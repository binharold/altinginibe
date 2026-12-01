/**
 * Direction controls and invisible format characters in user-chosen names (2026-12-01 audit,
 * Bulgu 4). Client-safe: shared by the name validators and plain-text outputs.
 *
 * An unclosed U+202E (right-to-left override) inside a name flips the text after it, such as a
 * payout-order badge ("#1 · name"), a WhatsApp reminder or a calendar summary, and invisible
 * characters make two names look the same. Every Bidi_Control character is refused, and so is
 * every other Default_Ignorable_Code_Point except the few real names and emoji need: ZWNJ
 * (U+200C, used in Urdu and Persian), ZWJ (U+200D, emoji sequences), the variation selectors
 * (U+FE00-U+FE0F, U+E0100-U+E01EF) and the emoji tag characters (U+E0020-U+E007F, flags such
 * as England's).
 */
const KEPT_IGNORABLE = /[\u200C\u200D\uFE00-\uFE0F\u{E0020}-\u{E007F}\u{E0100}-\u{E01EF}]/u;
const HIDDEN_FORMAT = /\p{Bidi_Control}|\p{Default_Ignorable_Code_Point}/gu;

/** True when `text` holds a direction control or a refused invisible format character. */
export function hasHiddenFormatCharacters(text: string): boolean {
  for (const match of text.matchAll(HIDDEN_FORMAT)) {
    if (/\p{Bidi_Control}/u.test(match[0]) || !KEPT_IGNORABLE.test(match[0])) return true;
  }
  return false;
}

/**
 * Removes direction controls and refused invisible characters for plain-text output (reminder
 * texts, calendar files), where markup such as <bdi> cannot isolate a name. Names stored before
 * the validators refused these characters stay harmless there.
 */
export function stripHiddenFormatCharacters(text: string): string {
  return text.replace(HIDDEN_FORMAT, (ch) => (/\p{Bidi_Control}/u.test(ch) || !KEPT_IGNORABLE.test(ch) ? "" : ch));
}
