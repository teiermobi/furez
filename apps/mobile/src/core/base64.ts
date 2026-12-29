const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const VALUES = new Map(Array.from(LETTERS, (letter, value) => [letter, value]));

/** Bytes go to the native side as Base64. */
export function toBase64(bytes: Uint8Array): string {
  let text = '';
  for (let at = 0; at < bytes.length; at += 3) {
    const [a = 0, b, c] = bytes.subarray(at, at + 3);
    const word = (a << 16) | ((b ?? 0) << 8) | (c ?? 0);
    text += LETTERS.charAt(word >> 18) + LETTERS.charAt((word >> 12) & 63);
    text += b === undefined ? '=' : LETTERS.charAt((word >> 6) & 63);
    text += c === undefined ? '=' : LETTERS.charAt(word & 63);
  }
  return text;
}

/** Throws when the text is not whole Base64: half a settings file must not pass for one. */
export function fromBase64(text: string): Uint8Array {
  if (text.length % 4 !== 0) throw new Error('Base64: length');
  const padding = text.endsWith('==') ? 2 : text.endsWith('=') ? 1 : 0;
  const bytes = new Uint8Array((text.length / 4) * 3 - padding);
  let at = 0;
  let word = 0;
  for (let index = 0; index < text.length; index++) {
    const letter = text.charAt(index);
    const value = letter === '=' && index >= text.length - padding ? 0 : VALUES.get(letter);
    if (value === undefined) throw new Error('Base64: letter');
    word = (word << 6) | value;
    if (index % 4 === 3) {
      for (const shift of [16, 8, 0]) if (at < bytes.length) bytes[at++] = (word >> shift) & 0xff;
      word = 0;
    }
  }
  return bytes;
}
