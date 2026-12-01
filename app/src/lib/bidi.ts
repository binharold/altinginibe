/** Remove directional formatting controls without changing the underlying script. */
export function stripBidiControls(text: string): string {
  return text.replace(/\p{Bidi_Control}/gu, "");
}
