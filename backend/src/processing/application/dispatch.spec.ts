import {
  CONTENT_REFERENCED,
  CONTENT_UNREFERENCED,
  TEXT_REFERENCED,
  type Message,
} from '@app/plugin-sdk';
import {
  aggregator,
  catalogOf,
  processor,
  unpacker,
} from '../../../test/discovered-plugins.js';
import { LIMITS } from '../domain/tree-budget.js';
import { Dispatch } from './dispatch.js';
import { jobId } from './plugin-job.js';
import { sha256 } from '../../../test/sha256.js';
import { FakeContents } from './processing.fakes.js';

const notes = sha256('notes');
const bundle = sha256('bundle');
const both = sha256('both');

const referenced = (hash: ReturnType<typeof sha256>): Message => ({
  topic: CONTENT_REFERENCED,
  payload: { hash },
});

function dispatch() {
  const plugins = catalogOf({
    processors: [processor('pdf', ['.pdf']), processor('slides', ['.pptx'])],
    unpackers: [unpacker('bundle', ['.bundle'])],
    aggregators: [
      aggregator('texts', [TEXT_REFERENCED, CONTENT_UNREFERENCED]),
      aggregator('files', [CONTENT_REFERENCED]),
    ],
  });
  const contents = new FakeContents()
    .hold(notes, 'a.pdf')
    .hold(notes, 'b.pdf')
    .hold(bundle, 'c.bundle')
    .hold(both, 'd.pdf')
    .hold(both, 'd.pptx');
  return new Dispatch(plugins, contents);
}

describe('Dispatch', () => {
  it('gives a message to the aggregators of its topic', async () => {
    const message: Message = {
      topic: TEXT_REFERENCED,
      payload: { hash: sha256('a text') },
    };

    expect(await dispatch().jobsFor('m1', message)).toEqual([
      { kind: 'handle', messageId: 'm1', aggregator: 'texts', message },
    ]);
  });

  it('gives bytes referenced to each processor that takes a name of theirs, once', async () => {
    expect(await dispatch().jobsFor('m1', referenced(notes))).toEqual([
      { kind: 'process', key: { hash: notes, processor: 'pdf', version: 1 } },
      {
        kind: 'handle',
        messageId: 'm1',
        aggregator: 'files',
        message: referenced(notes),
      },
    ]);
    const jobs = await dispatch().jobsFor('m1', referenced(both));
    expect(
      jobs.flatMap((job) =>
        job.kind === 'process' ? [job.key.processor] : [],
      ),
    ).toEqual(['pdf', 'slides']);
  });

  it('gives bytes referenced to the unpacker that takes a name of theirs', async () => {
    const [unpack] = await dispatch().jobsFor('m1', referenced(bundle));

    expect(unpack).toEqual({
      kind: 'unpack',
      key: { hash: bundle, unpacker: 'bundle', version: 1 },
      policy: LIMITS.policy,
    });
    expect(jobId(unpack)).toBe(`${bundle}__bundle__1__${LIMITS.policy}`);
  });

  it('queues no processing of bytes no link holds any longer', async () => {
    const jobs = await dispatch().jobsFor('m1', referenced(sha256('gone')));
    expect(jobs.map((job) => job.kind)).toEqual(['handle']);
  });

  it('gives the same work one id, from any message', async () => {
    const d = dispatch();
    const [a] = await d.jobsFor('m1', referenced(notes));
    const [b, handle] = await d.jobsFor('m2', referenced(notes));

    expect(jobId(a)).toBe(`${notes}__pdf__1`);
    expect(jobId(b)).toBe(jobId(a));
    expect(jobId(handle)).toBe('m2__files');
  });
});
