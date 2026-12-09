import { PluginName } from '@app/kernel';
import { sha256 } from '../../../test/sha256.js';
import { CHUNK_CHARS, HIGHLIGHT } from './chunks.js';
import { POST_TEXT_VERSION } from './post-text.js';
import {
  manifestOf,
  MAX_NAMES,
  textEntry,
  textKey,
  titleEntry,
  titleKey,
  titleNames,
  treeEntry,
  treeKey,
} from './records.js';
import type { Unpacking } from './unpacking.js';

const lecture = sha256('%PDF lecture');
const exam = sha256('<p>Exam</p>');

describe('records', () => {
  // a text is the same for its hash: only the rule it is read by changes it
  it('keys a text by its hash and the version of the rule it is read by', () => {
    expect(textKey(exam)).toEqual({
      kind: 'text',
      id: exam,
      fingerprint: `${POST_TEXT_VERSION}`,
    });
    expect(textEntry(exam, 'Exam').key).toEqual(textKey(exam));
  });

  // the same text in several courses is one hit, mapped back to the links
  // a reader reads
  it("cuts a text into chunks, each by the text's hash", () => {
    const text = 'semafor '.repeat(CHUNK_CHARS / 4);
    const { chunks } = textEntry(exam, text);

    expect(chunks).toHaveLength(2);
    expect(new Set(chunks.map(({ hash }) => hash))).toEqual(new Set([exam]));
    expect(textEntry(exam, '').chunks).toEqual([]);
  });

  // bytes are found by any name a link gives them
  it('keys the names of bytes by the bytes and the names, each once, in order, a chunk saying its name', () => {
    const named = titleEntry(lecture, [
      `l5${HIGHLIGHT.open}.pdf`,
      'a.pdf ',
      'a.pdf',
    ]);

    expect(named).toEqual({
      key: titleKey(lecture, ['a.pdf', `l5${HIGHLIGHT.open}.pdf`]),
      chunks: [
        { hash: lecture, text: 'a.pdf', member: 'a.pdf' },
        {
          hash: lecture,
          text: 'l5\uFFFD.pdf',
          member: `l5${HIGHLIGHT.open}.pdf`,
        },
      ],
    });
    expect(titleKey(lecture, ['l6.pdf'])).not.toEqual(
      titleKey(lecture, ['l5.pdf']),
    );
    expect(titleKey(lecture, ['b', 'a'])).toEqual(
      titleKey(lecture, ['a', 'b']),
    );
  });

  // an announcement or a page is found by its title, keyed by its text's
  // hash as bytes are by theirs; a hash both is titled by both, once
  it("keys an item's title by its text's hash, the names of bytes and the titles of a text alike", () => {
    const exam = sha256('<p>Exam on Monday</p>');

    expect(titleEntry(exam, ['Exam', 'Exam'])).toEqual({
      key: titleKey(exam, ['Exam']),
      chunks: [{ hash: exam, text: 'Exam', member: 'Exam' }],
    });
    expect(titleKey(exam, ['notes.txt', 'Exam'])).toEqual(
      titleKey(exam, ['Exam', 'notes.txt']),
    );
  });

  it('keeps at most MAX_NAMES names of the bytes, the first in order', () => {
    const names = Array.from({ length: MAX_NAMES + 5 }, (_, i) => `n${i + 10}`);
    expect(titleNames(names)).toEqual(names.slice(0, MAX_NAMES));
  });

  it("keys a tree by its content and what made it, its chunks the kept members' paths by their contents", () => {
    const tree: Unpacking = {
      hash: sha256('labs.zip'),
      unpacker: PluginName.parse('archives'),
      version: 2,
      policy: 1,
      members: [
        {
          path: 'lab1/main.c',
          hash: sha256('int main'),
          size: 8,
          mime: null,
          leftOut: null,
        },
        {
          path: 'big.bin',
          hash: null,
          size: null,
          mime: null,
          leftOut: 'TOO_LARGE',
        },
      ],
      cutShort: null,
    };

    expect(treeEntry(tree)).toEqual({
      key: { kind: 'tree', id: tree.hash, fingerprint: 'archives__2__1' },
      chunks: [
        {
          hash: sha256('int main'),
          text: 'lab1/main.c',
          member: 'lab1/main.c',
        },
      ],
    });
    expect(treeKey({ ...tree, policy: 2 }).fingerprint).toBe('archives__2__2');
  });

  // what it was made from may change while its chunks don't: then nothing
  // is written but the fingerprint, nothing embedded
  it('digests the chunks alone in its manifest, a change to any of their fields another digest', () => {
    const entry = textEntry(exam, 'Exam');
    const { digest } = manifestOf(entry);

    expect(manifestOf(entry)).toEqual({ ...entry.key, digest });
    expect(
      manifestOf({ ...entry, key: { ...entry.key, fingerprint: 'other' } })
        .digest,
    ).toBe(digest);
    expect(manifestOf(textEntry(exam, 'Exam!')).digest).not.toBe(digest);
    const title = titleEntry(lecture, ['l5.pdf']);
    expect(manifestOf(titleEntry(sha256('x'), ['l5.pdf'])).digest).not.toBe(
      manifestOf(title).digest,
    );
    const [chunk] = title.chunks;
    expect(
      manifestOf({ ...title, chunks: [{ ...chunk, member: 'l6.pdf' }] }).digest,
    ).not.toBe(manifestOf(title).digest);
  });
});
