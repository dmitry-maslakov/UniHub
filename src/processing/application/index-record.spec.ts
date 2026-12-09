import { PluginName } from '@app/kernel';
import { FakeEmbedder } from '../../../test/fake-models.js';
import { sha256 } from '../../../test/sha256.js';
import { postStrings, postText } from '../domain/post-text.js';
import {
  manifestOf,
  refId,
  textEntry,
  titleEntry,
  treeEntry,
  type RecordRef,
} from '../domain/records.js';
import type { Unpacking } from '../domain/unpacking.js';
import { IndexRecord } from './index-record.js';
import type { Embedder } from './ports.js';
import {
  FakeContents,
  FakeTexts,
  InMemoryTextIndex,
  InMemoryUnpackings,
  PlainHtmlText,
} from './processing.fakes.js';

// an item's text as a connector sends it
const body = '<p>Exam on Monday</p>';
const textHash = sha256(body);
// as PlainHtmlText reads it
const text = postText(postStrings({ title: null, raw: body }));
const lecture = sha256('%PDF lecture');
const tree: Unpacking = {
  hash: sha256('labs.zip'),
  unpacker: PluginName.parse('archives'),
  version: 1,
  policy: 1,
  members: [
    {
      path: 'main.c',
      hash: sha256('int main'),
      size: null,
      mime: null,
      leftOut: null,
    },
  ],
  cutShort: null,
};
const refs = {
  text: { kind: 'text', id: textHash },
  title: { kind: 'title', id: lecture },
  tree: { kind: 'tree', id: tree.hash },
  post: { kind: 'title', id: textHash },
} satisfies Record<string, RecordRef>;

// catalog has the text under its title, the lecture under two names and the
// archive,
// processing the tree, unless told otherwise; BM25 only unless an embedder
// is given
async function indexing({
  embedder = null,
  texts = new FakeTexts().name(textHash, body, 'Exam'),
  contents = new FakeContents()
    .hold(lecture, 'l5.pdf')
    .hold(lecture, 'Lecture 5.pdf')
    .hold(tree.hash, 'labs.zip'),
}: {
  embedder?: Embedder | null;
  texts?: FakeTexts;
  contents?: FakeContents;
} = {}) {
  const unpackings = new InMemoryUnpackings();
  await unpackings.save(tree);
  const index = new InMemoryTextIndex();
  const html = new PlainHtmlText();
  return {
    index,
    texts,
    contents,
    html,
    indexRecord: new IndexRecord(
      texts,
      contents,
      unpackings,
      html,
      index,
      embedder,
    ),
  };
}

const indexed = (entry: ReturnType<typeof textEntry>) => ({
  manifest: manifestOf(entry),
  chunks: entry.chunks,
});

describe('IndexRecord', () => {
  it("indexes a text, the bytes' names, a tree and a text's titles as they are now, a text read as HTML", async () => {
    const { index, indexRecord, html } = await indexing();

    for (const ref of Object.values(refs)) await indexRecord.run(ref);

    expect([...index.records.values()]).toEqual([
      indexed(textEntry(textHash, text)),
      indexed(titleEntry(lecture, ['l5.pdf', 'Lecture 5.pdf'])),
      indexed(treeEntry(tree)),
      indexed(titleEntry(textHash, ['Exam'])),
    ]);
    expect(html.read).toEqual([postStrings({ title: null, raw: body })]);
  });

  it('keeps each name apart, by the bytes, saying which name a chunk is of', () => {
    expect(titleEntry(lecture, ['l5.pdf', 'Lecture 5.pdf']).chunks).toEqual([
      { hash: lecture, text: 'Lecture 5.pdf', member: 'Lecture 5.pdf' },
      { hash: lecture, text: 'l5.pdf', member: 'l5.pdf' },
    ]);
  });

  // no link names it any longer: its text, its names and its tree go
  it('takes out a text or bytes no link names, and their tree, and a tree there is none of', async () => {
    const { index, indexRecord } = await indexing({
      texts: new FakeTexts(),
      contents: new FakeContents(),
    });
    for (const ref of Object.values(refs))
      index.records.set(refId(ref), {
        manifest: { ...ref, fingerprint: 'before', digest: 'd' },
        chunks: [],
      });

    for (const ref of Object.values(refs)) await indexRecord.run(ref);
    await indexRecord.run({ kind: 'tree', id: sha256('gone.zip') });

    expect([...index.records.keys()]).toEqual([]);
    expect(index.calls).toEqual(Array(5).fill('removeRecord'));
  });

  // an item with no bytes is found by its title, by its text's hash; the
  // same bytes and text are titled by the names of both
  it("titles a text's hash by the titles of the links naming it, with the names of bytes of that hash", async () => {
    const { index, indexRecord } = await indexing({
      texts: new FakeTexts()
        .name(textHash, body, 'Exam')
        .name(textHash, body, 'Exam moved'),
      contents: new FakeContents().hold(textHash, 'exam.html'),
    });

    await indexRecord.run(refs.post);

    expect([...index.records.values()]).toEqual([
      indexed(titleEntry(textHash, ['Exam', 'Exam moved', 'exam.html'])),
    ]);
  });

  it("embeds a text's chunks, with the job's signal, but no name or path", async () => {
    const embedder = new FakeEmbedder(4);
    const embed = vi.spyOn(embedder, 'embed');
    const { index, indexRecord } = await indexing({ embedder });
    const { signal } = new AbortController();

    for (const ref of Object.values(refs)) await indexRecord.run(ref, signal);

    const { chunks } = textEntry(textHash, text);
    expect(embed.mock.calls).toEqual([
      [chunks.map(({ text }) => text), signal],
    ]);
    expect(index.records.get(refId(refs.text))!.chunks).toEqual(
      await Promise.all(
        chunks.map(async (chunk) => ({
          ...chunk,
          vector: (await embedder.embed([chunk.text]))[0],
        })),
      ),
    );
    expect(index.records.get(refId(refs.title))!.chunks).toEqual(
      titleEntry(lecture, ['l5.pdf', 'Lecture 5.pdf']).chunks,
    );
  });

  it('writes nothing of a record that did not change', async () => {
    const embedder = new FakeEmbedder(4);
    const { index, indexRecord } = await indexing({ embedder });
    await indexRecord.run(refs.text);
    const embed = vi.spyOn(embedder, 'embed');
    index.calls.length = 0;

    await indexRecord.run(refs.text);

    expect(embed).not.toHaveBeenCalled();
    expect(index.calls).toEqual([]);
  });

  it('writes the names of bytes named anew', async () => {
    const { index, indexRecord, contents } = await indexing();
    await indexRecord.run(refs.title);
    contents.hold(lecture, 'Predavanje 5.pdf');

    await indexRecord.run(refs.title);

    expect(index.calls.at(-1)).toBe('putRecord');
    expect(index.records.get(refId(refs.title))!.manifest).toEqual(
      manifestOf(
        titleEntry(lecture, ['l5.pdf', 'Lecture 5.pdf', 'Predavanje 5.pdf']),
      ),
    );
  });
});
