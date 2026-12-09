import { MediaType, PluginName } from '@app/kernel';
import { sha256 } from '../../../test/sha256.js';
import type { Member } from '../domain/unpacking.js';
import {
  FakeContents,
  holdersOf,
  InMemoryUnpackings,
} from './processing.fakes.js';

const notes = sha256('notes');
const mime = MediaType.parse('text/markdown');

const holding = (path: string): Member => ({
  path,
  hash: notes,
  size: 5,
  mime,
  leftOut: null,
});

async function holders(...containers: { name: string; live: boolean }[]) {
  const files = new FakeContents().hold(notes, 'notes.md', mime);
  const unpackings = new InMemoryUnpackings();
  for (const { name, live } of containers) {
    const hash = sha256(name);
    if (live) files.hold(hash, name);
    await unpackings.save({
      hash,
      unpacker: PluginName.parse('archives'),
      version: 1,
      policy: 1,
      members: [holding(`${name}/docs/notes.md`)],
      cutShort: null,
    });
  }
  return holdersOf(files, unpackings).of(notes);
}

describe('Holders', () => {
  it('names the bytes by their links, then the members, by their last step', async () => {
    expect(await holders({ name: 'lab.zip', live: true })).toEqual([
      { name: 'notes.md', mime },
      { name: 'notes.md', mime },
    ]);
  });

  it('leaves out the members of a container no link holds', async () => {
    expect(
      await holders(
        { name: 'gone.zip', live: false },
        { name: 'lab.zip', live: true },
      ),
    ).toHaveLength(2);
  });

  it('asks once whether a container is held, however often it holds the content', async () => {
    const files = new FakeContents().hold(sha256('lab.zip'), 'lab.zip');
    const unpackings = new InMemoryUnpackings();
    await unpackings.save({
      hash: sha256('lab.zip'),
      unpacker: PluginName.parse('archives'),
      version: 1,
      policy: 1,
      members: [holding('a/notes.md'), holding('b/notes.md')],
      cutShort: null,
    });
    const asked = vi.spyOn(files, 'holding');

    expect(await holdersOf(files, unpackings).of(notes)).toHaveLength(2);
    expect(asked).toHaveBeenCalledTimes(2);
  });
});
