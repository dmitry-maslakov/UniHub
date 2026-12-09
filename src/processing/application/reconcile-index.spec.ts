import { PluginName } from '@app/kernel';
import { catalogOf, processor } from '../../../test/discovered-plugins.js';
import { sha256 } from '../../../test/sha256.js';
import {
  refId,
  textKey,
  titleKey,
  treeKey,
  type RecordKey,
} from '../domain/records.js';
import { keyId, type RepresentationKey } from '../domain/representation.js';
import {
  FakeContents,
  FakeTexts,
  FakeTextIndexQueue,
  InMemoryRepresentations,
  InMemoryTextIndex,
  InMemoryUnpackings,
} from './processing.fakes.js';
import { ReconcileIndex } from './reconcile-index.js';

// office-text is on, zz-off isn't
const plugins = catalogOf({ processors: [processor('office-text', ['.pdf'])] });
const off = PluginName.parse('zz-off');
const key = (
  content: string,
  version = 1,
  by = PluginName.parse('office-text'),
): RepresentationKey => ({ hash: sha256(content), processor: by, version });

// a text, bytes and an archive with its tree in postgres, and the tree of
// an archive no link holds any longer
const body = '<p>Exam on Monday</p>';
const l5 = sha256('%PDF l5');
const treeOf = (hash: ReturnType<typeof sha256>) => ({
  hash,
  unpacker: PluginName.parse('archives'),
  version: 1,
  policy: 1,
  members: [],
  cutShort: null,
});
const tree = treeOf(sha256('labs.zip'));
const dead = treeOf(sha256('gone.zip'));
const records = [
  textKey(sha256(body)),
  titleKey(l5, ['l5.pdf']),
  titleKey(tree.hash, ['labs.zip']),
  // the text's, by the title its link gives it
  titleKey(sha256(body), ['Exam']),
  treeKey(tree),
];

// postgres holds these keys and the records above, the index those
async function reconciling(
  saved: RepresentationKey[],
  indexed: RepresentationKey[],
  indexedRecords: RecordKey[] = records,
  texts = new FakeTexts().name(sha256(body), body, 'Exam'),
) {
  const representations = new InMemoryRepresentations();
  for (const k of saved) await representations.save({ ...k, parts: [] });
  const index = new InMemoryTextIndex();
  for (const k of indexed) index.texts.set(keyId(k), { key: k, chunks: [] });
  for (const k of indexedRecords)
    index.records.set(refId(k), {
      manifest: { ...k, digest: 'd' },
      chunks: [],
    });
  const unpackings = new InMemoryUnpackings();
  await unpackings.save(tree);
  await unpackings.save(dead);
  const queue = new FakeTextIndexQueue();
  const queued = await new ReconcileIndex(
    index,
    representations,
    queue,
    plugins,
    texts,
    new FakeContents().hold(l5, 'l5.pdf').hold(tree.hash, 'labs.zip'),
    unpackings,
  ).run();
  return { index, queue, queued };
}

describe('ReconcileIndex', () => {
  it('makes sure the index is there before reading it', async () => {
    const { index } = await reconciling([], []);

    expect(index.calls).toEqual(['ensure', 'keys', 'recordKeys']);
  });

  it('queues the newest texts the index lacks', async () => {
    const { queue, queued } = await reconciling(
      [key('a'), key('b'), key('b', 2)],
      [key('a')],
    );

    expect(queue.requeued).toEqual([key('b', 2)]);
    expect(queued).toBe(1);
  });

  it('queues what the index holds that is no longer newest, or no longer there', async () => {
    const { queue, queued } = await reconciling(
      [key('a'), key('a', 2)],
      [key('a'), key('gone')],
    );

    expect(queue.requeued).toEqual([key('a', 2), key('a'), key('gone')]);
    expect(queued).toBe(3);
  });

  // no search finds them: those indexed stay, found again once it's back
  // on, and those missing wait for it
  it('queues none of the texts of a processor that is off, and leaves those indexed as they are', async () => {
    const { queue, queued } = await reconciling(
      [key('a', 1, off), key('b', 1, off)],
      [key('a', 1, off)],
    );

    expect(queue.requeued).toEqual([]);
    expect(queued).toBe(0);
  });

  it('queues nothing when they agree', async () => {
    const { queue, queued } = await reconciling([key('a')], [key('a')]);

    expect(queue.requeued).toEqual([]);
    expect(queued).toBe(0);
  });

  it('queues the texts, titles and trees the index lacks, none of bytes no link holds', async () => {
    const { queue, queued } = await reconciling([], [], [records[1]]);

    expect(queue.requeuedRecords).toEqual([
      records[0],
      records[2],
      records[3],
      records[4],
    ]);
    expect(queued).toBe(4);
  });

  // bytes named anew, a tree made anew
  it('queues the records the index holds made from something else', async () => {
    const { queue, queued } = await reconciling(
      [],
      [],
      records.map((key) => ({ ...key, fingerprint: 'before' })),
    );

    expect(queue.requeuedRecords).toEqual(records);
    expect(queued).toBe(5);
  });

  // as IndexRecord titles it: one record of a hash both bytes and a text
  it('keys the title of a hash that is both bytes and a text by the names of both', async () => {
    const both = titleKey(l5, ['Exam', 'l5.pdf']);
    const { queue, queued } = await reconciling(
      [],
      [],
      [...records.filter((key) => key !== records[1]), both],
      new FakeTexts()
        .name(sha256(body), body, 'Exam')
        .name(l5, 'the same bytes, as a text', 'Exam'),
    );

    expect(queue.requeuedRecords).toEqual([textKey(l5)]);
    expect(queued).toBe(1);
  });

  it('queues the records the index holds of nothing postgres has, for their jobs to take out', async () => {
    const gone: RecordKey = {
      kind: 'text',
      id: sha256('gone'),
      fingerprint: 'x',
    };
    const { queue, queued } = await reconciling([], [], [...records, gone]);

    expect(queue.requeuedRecords).toEqual([gone]);
    expect(queued).toBe(1);
  });
});
