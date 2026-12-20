// the Cyrillic letters a Russian or Serbian keyboard types for the Latin
// ones a code shows, alike to the eye
const LOOKALIKES: Record<string, string> = {
  А: 'A',
  В: 'B',
  Е: 'E',
  Ј: 'J',
  К: 'K',
  М: 'M',
  Н: 'H',
  О: 'O',
  Р: 'P',
  С: 'C',
  Т: 'T',
  У: 'Y',
  Х: 'X',
};

// Codes as Better Auth makes them: letters and digits, typed with or without
// the dash or spaces a screen shows them with, in any case, on any keyboard
export const normalizeCode = (code: string) =>
  code
    .replace(/[\s-]/g, '')
    .toUpperCase()
    .replace(/[АВЕЈКМНОРСТУХ]/g, (letter) => LOOKALIKES[letter] ?? letter);

// "ABCDEFGH" as a screen shows it, "ABCD-EFGH"
export const displayCode = (code: string) =>
  code.length === 8 ? `${code.slice(0, 4)}-${code.slice(4)}` : code;
