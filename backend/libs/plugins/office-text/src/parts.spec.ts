import { MAX_PART } from '@app/plugin-sdk';
import { toParts } from './parts.js';

const page = (pageNumber: number, text: string) => ({
  text,
  metadata: { sourceType: 'pdf' as const, pageNumber },
});

const under = (closestHeading: string | undefined, text: string) => ({
  text,
  metadata: { sourceType: 'docx' as const, closestHeading },
});

// a document split by heading has no pages or slides to count
const headed = (...chunks: ReturnType<typeof under>[]) => ({
  chunks,
  units: 0,
});

describe('toParts', () => {
  it('puts a chunk without a number with the one before it', () => {
    const loose = { text: 'note', metadata: { sourceType: 'pdf' as const } };
    expect(
      toParts({ chunks: [loose, page(2, 'two'), loose], units: 2 }, 'page'),
    ).toEqual(['note', 'two\nnote']);
  });

  it('goes on with a long section in the next part', () => {
    const half = 'x'.repeat(MAX_PART / 2);
    expect(
      toParts(
        headed(under('A', half), under('A', half), under('A', 'end')),
        'heading',
      ),
    ).toEqual([half, `${half}\nend`]);
  });
});
