import { plainText } from './plain-text.js';

const char = (code: number) => String.fromCharCode(code);
const NUL = char(0);
const RIGHT_TO_LEFT = char(0x202e);
const ZERO_WIDTH = char(0x200b);

describe('plainText', () => {
  it('keeps a trusted connector to one line, cut short', () => {
    expect(plainText('a token\nof\tanother' + NUL + 'site', 'trusted')).toBe(
      'a token of another site',
    );
    expect(plainText('x'.repeat(600), 'trusted')).toHaveLength(500);
    expect(plainText('see https://canvas.example.edu', 'trusted')).toBe(
      'see https://canvas.example.edu',
    );
  });

  it("leaves no links or markup in a personal connector's words", () => {
    const text = plainText(
      '<b>Sign in</b> at [the hub](https://evil.example/login) or www.evil.example now *please*',
      'personal',
    );
    expect(text).not.toMatch(/https?:|www\.|[<>[\]*]/);
    expect(text).toContain('Sign in');
  });

  it('drops invisible and bidi characters', () => {
    expect(
      plainText('a' + RIGHT_TO_LEFT + 'b' + ZERO_WIDTH + 'c', 'personal'),
    ).toBe('a b c');
  });

  it('says something even when nothing is left', () => {
    expect(plainText('\n' + NUL, 'personal')).toBe('the connector refused it');
  });
});
