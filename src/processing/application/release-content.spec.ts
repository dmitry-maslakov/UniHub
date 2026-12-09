import { Test } from '@nestjs/testing';
import { ClsModule } from 'nestjs-cls';
import {
  ClsPluginTransactional,
  NoOpTransactionalAdapter,
} from '@nestjs-cls/transactional';
import { PluginName, type ContentHash } from '@app/kernel';
import { InMemoryBlobs } from '../../../test/in-memory-blobs.js';
import { sha256 } from '../../../test/sha256.js';
import { BlobStore } from '../../storage/contracts.js';
import { RepresentationRepository } from '../domain/representation.js';
import { LIMITS } from '../domain/tree-budget.js';
import { UnpackingRepository } from '../domain/unpacking.js';
import { ContentFacts, ReleasedAnnouncer } from './ports.js';
import {
  FakeContents,
  FakeReleased,
  InMemoryRepresentations,
  InMemoryUnpackings,
} from './processing.fakes.js';
import { ReleaseContent } from './release-content.js';

async function setup() {
  const contents = new FakeContents();
  const representations = new InMemoryRepresentations();
  const unpackings = new InMemoryUnpackings();
  const announcer = new FakeReleased();
  const blobs = new InMemoryBlobs();
  const module = await Test.createTestingModule({
    imports: [
      ClsModule.forRoot({
        plugins: [
          new ClsPluginTransactional({
            adapter: new NoOpTransactionalAdapter({
              tx: {},
              disableWarning: true,
            }),
          }),
        ],
      }),
    ],
    providers: [
      ReleaseContent,
      { provide: ContentFacts, useValue: contents },
      { provide: RepresentationRepository, useValue: representations },
      { provide: UnpackingRepository, useValue: unpackings },
      { provide: ReleasedAnnouncer, useValue: announcer },
      { provide: BlobStore, useValue: blobs },
    ],
  }).compile();
  await module.init();

  const bytes = (text: string) => {
    blobs.stored.set(sha256(text), Buffer.from(text));
    return sha256(text);
  };
  const text = (hash: ContentHash) =>
    representations.save({
      hash,
      processor: PluginName.parse('pdf'),
      version: 1,
      parts: ['text'],
    });
  const archive = (hash: ContentHash, ...members: ContentHash[]) =>
    unpackings.save({
      hash,
      unpacker: PluginName.parse('zip'),
      version: 1,
      policy: LIMITS.policy,
      cutShort: null,
      members: members.map((member, i) => ({
        path: `m${i}`,
        hash: member,
        size: 1,
        mime: null,
        leftOut: null,
      })),
    });
  return {
    contents,
    representations,
    unpackings,
    announcer,
    blobs,
    bytes,
    text,
    archive,
    release: module.get(ReleaseContent),
  };
}

describe('ReleaseContent', () => {
  it('drops the texts and the tree of bytes nothing refers to, and then the bytes', async () => {
    const {
      bytes,
      text,
      archive,
      release,
      representations,
      unpackings,
      blobs,
    } = await setup();
    const hash = bytes('zip');
    await text(hash);
    await archive(hash);

    expect(await release.run(hash)).toBe(true);
    expect(representations.saved).toEqual([]);
    expect(unpackings.saved.size).toBe(0);
    expect(blobs.stored.has(hash)).toBe(false);
  });

  it('lets go of nothing a ContentRef holds, though no link names it', async () => {
    const { bytes, text, release, contents, representations, blobs } =
      await setup();
    const hash = bytes('in grace');
    await text(hash);
    contents.refs.add(hash);

    expect(await release.run(hash)).toBe(false);
    expect(representations.saved).toHaveLength(1);
    expect(blobs.stored.has(hash)).toBe(true);
  });

  it('keeps a member of an archive some ContentRef holds', async () => {
    const { bytes, archive, release, contents, blobs, announcer } =
      await setup();
    const [zip, member] = [bytes('zip'), bytes('member')];
    await archive(zip, member);
    contents.refs.add(zip);

    expect(await release.run(member)).toBe(false);
    expect(blobs.stored.has(member)).toBe(true);
    expect(announcer.announced).toEqual([]);
  });

  it("announces a dropped archive's members, and their bytes go with their own message, texts or none", async () => {
    const { bytes, archive, release, blobs, announcer } = await setup();
    const [zip, member] = [bytes('zip'), bytes('picture')];
    await archive(zip, member);

    await release.run(zip);
    expect(announcer.announced).toEqual([member]);
    // no text, no tree: nothing names the member but this message
    expect(await release.run(member)).toBe(true);
    expect(blobs.stored.has(member)).toBe(false);
  });

  it("keeps a dropped archive's member that another, held archive has too", async () => {
    const { bytes, archive, release, contents, blobs } = await setup();
    const [zip, other, member] = [
      bytes('zip'),
      bytes('other'),
      bytes('shared'),
    ];
    await archive(zip, member);
    await archive(other, member);
    contents.refs.add(other);

    await release.run(zip);
    expect(await release.run(member)).toBe(false);
    expect(blobs.stored.has(member)).toBe(true);
  });

  it('deletes no bytes when what was made of them could not be dropped', async () => {
    const { bytes, text, release, representations, blobs } = await setup();
    const hash = bytes('x');
    await text(hash);
    representations.removeOf = async () => {
      throw new Error('commit failed');
    };

    await expect(release.run(hash)).rejects.toThrow('commit failed');
    expect(blobs.stored.has(hash)).toBe(true);
  });

  it('deletes no bytes when announcing the members failed, a rolled-back drop', async () => {
    const { bytes, archive, release, announcer, blobs } = await setup();
    const [zip, member] = [bytes('zip'), bytes('member')];
    await archive(zip, member);
    announcer.unreferenced = async () => {
      throw new Error('outbox is down');
    };

    await expect(release.run(zip)).rejects.toThrow('outbox is down');
    expect(blobs.stored.has(zip)).toBe(true);
    expect(blobs.stored.has(member)).toBe(true);
  });

  it('is done again where the delete failed after the drop', async () => {
    const { bytes, text, release, blobs } = await setup();
    const hash = bytes('x');
    await text(hash);
    const real = blobs.delete.bind(blobs);
    blobs.delete = async () => {
      throw new Error('disk error');
    };

    await expect(release.run(hash)).rejects.toThrow('disk error');
    blobs.delete = real;
    expect(await release.run(hash)).toBe(true);
    expect(blobs.stored.has(hash)).toBe(false);
  });
});
