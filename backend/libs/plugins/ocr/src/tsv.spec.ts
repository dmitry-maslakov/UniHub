import { parseTsv, textOf } from './tsv.js';

const HEADER =
  'level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext';
// a word row: level 5
const row = (
  block: number,
  paragraph: number,
  line: number,
  word: number,
  conf: number,
  text: string,
) =>
  `5\t1\t${block}\t${paragraph}\t${line}\t${word}\t0\t0\t10\t10\t${conf}\t${text}`;
const tsv = (...rows: string[]) => [HEADER, ...rows].join('\n') + '\n';

describe('textOf', () => {
  const words = (...rows: string[]) => parseTsv(tsv(...rows));

  it('drops words under confidence 40, and words with no letter or digit', () => {
    expect(
      textOf(
        words(
          row(1, 1, 1, 1, 39.9, 'noise'),
          row(1, 1, 1, 2, 40, 'kept'),
          row(1, 1, 1, 3, 95, '|'),
          row(1, 1, 1, 4, 95, '—'),
          row(1, 1, 1, 5, 95, '42,'),
          row(1, 1, 2, 1, 95, 'ž'),
        ),
      ),
    ).toBe('kept 42,\nž');
  });
});
