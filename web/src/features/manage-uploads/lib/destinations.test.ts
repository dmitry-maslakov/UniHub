import { describe, expect, it } from 'vitest';
import type { OwnFolder } from '@/entities/upload';
import { destinationsOf, TOP } from './destinations';

const folder = (id: string, parentId: string | null): OwnFolder => ({
  id,
  title: id,
  parentId,
  slug: 't~x',
  shownIn: null,
});
const folders = [
  folder('Notes', null),
  folder('2026', 'Notes'),
  folder('Labs', '2026'),
  folder('Other', null),
];

describe('destinationsOf', () => {
  it('offers a file every folder but its own, by path', () => {
    expect(
      destinationsOf(
        { id: 'f', name: 'a.pdf', kind: 'file', parentId: 'Notes' },
        folders,
        'Top level',
      ),
    ).toEqual([
      { value: '2026', label: 'Notes / 2026' },
      { value: 'Labs', label: 'Notes / 2026 / Labs' },
      { value: 'Other', label: 'Other' },
    ]);
  });

  it('keeps a folder out of itself and what is in it, and offers the top', () => {
    expect(
      destinationsOf(
        { id: '2026', name: '2026', kind: 'folder', parentId: 'Notes' },
        folders,
        'Top level',
      ).map(({ value }) => value),
    ).toEqual([TOP, 'Other']);
    expect(
      destinationsOf(
        { id: 'Other', name: 'Other', kind: 'folder', parentId: null },
        folders,
        'Top level',
      ).map(({ value }) => value),
    ).toEqual(['Notes', '2026', 'Labs']);
  });
});
