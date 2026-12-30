/** Equal for texts that only differ in spaces, line breaks or upper case. */
export function textKey(text: string): string {
  return text.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();
}
