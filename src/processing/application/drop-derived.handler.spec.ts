import { PluginName } from '@app/kernel';
import { sha256 } from '../../../test/sha256.js';
import { DropDerivedContentCommand } from '../../catalog/contracts.js';
import { LIMITS } from '../domain/tree-budget.js';
import { DropDerivedContentHandler } from './drop-derived.handler.js';
import {
  InMemoryRepresentations,
  InMemoryUnpackings,
} from './processing.fakes.js';

describe('DropDerivedContentHandler', () => {
  it('takes away the texts and the trees of the contents, and no other', async () => {
    const [gone, kept] = [sha256('gone'), sha256('kept')];
    const representations = new InMemoryRepresentations();
    const unpackings = new InMemoryUnpackings();
    const pdf = PluginName.parse('pdf');
    for (const hash of [gone, kept]) {
      await representations.save({
        hash,
        processor: pdf,
        version: 1,
        parts: ['text'],
      });
      await unpackings.save({
        hash,
        unpacker: PluginName.parse('zip'),
        version: 1,
        policy: LIMITS.policy,
        cutShort: null,
        members: [],
      });
    }

    await new DropDerivedContentHandler(representations, unpackings).execute(
      new DropDerivedContentCommand([gone]),
    );

    expect(representations.saved.map(({ hash }) => hash)).toEqual([kept]);
    expect([...unpackings.saved.keys()]).toEqual([kept]);
  });
});
