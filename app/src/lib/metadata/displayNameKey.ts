/**
 * Shared by the metadata server (uniqueness check) and the client (R8 round 5 F3:
 * spotting an unverified name squat before request_join). No server-only imports.
 */

/**
 * Comparison key for display-name uniqueness (O-2): NFKC (folds full-width and other
 * compatibility forms), drop invisible characters, trim, collapse whitespace, case-fold.
 * "Ada", " ADA ", "Ａｄａ" and "A\u00adda" are the same name.
 */
export function displayNameKey(name: string): string {
  return name
    .normalize("NFKC")
    // Invisible characters (zero-width space/joiners, soft hyphen, variation selectors,
    // BOM, Hangul fillers) would otherwise make "Ada" and "Ada\u200b" two names that look
    // the same on screen (R7 cross-review X-5). Removed from the comparison key only.
    .replace(/\p{Bidi_Control}|\p{Default_Ignorable_Code_Point}/gu, "")
    .trim()
    .replace(/\s+/gu, " ")
    .toLowerCase()
    .normalize("NFKC");
}
