import { describe, expect, it } from 'vitest';
import type { Schemas } from '@/shared/api';
import { contentsOf, countIn, myFilesOf, pathTo, withinOf } from './my-files';
import { isOwnIn, isUploadsOnly } from './own';

const source = (
  id: string,
  connector: string,
  title = id,
  placedBy: 'admin' | 'you' | null = null,
) => ({
  id,
  space: connector,
  key: `${connector}-${id}`,
  title,
  url: null,
  year: null,
  connector,
  via: 'own' as const,
  placedBy,
  overridden: false,
});
const course = (
  slug: string,
  sourceCourses: Schemas['SourceCourseResponse'][],
): Schemas['CourseResponse'] => ({
  slug,
  name: slug.toUpperCase(),
  sources: [...new Set(sourceCourses.map(({ connector }) => connector!))],
  sourceCourses,
  mode: 'main',
  defaultMode: 'main',
  modeSet: false,
  hidden: false,
});
const item = (id: string, sourceCourseId: string, parentId: string | null) =>
  ({
    id,
    sourceCourseId,
    parentId,
    type: 'subfolder',
    title: id,
    url: null,
    publishedAt: null,
    changedAt: null,
    meta: null,
    attrs: null,
    hasText: false,
  }) satisfies Schemas['ItemResponse'];
const file = (id: string, sourceCourseId: string, parentId: string | null) =>
  ({
    id,
    sourceCourseId,
    parentId,
    type: 'file',
    name: `${id}.pdf`,
    path: '',
    url: null,
    size: 1,
    mime: 'application/pdf',
    changedAt: null,
    hasContent: true,
  }) satisfies Schemas['FileResponse'];

const mine = course('t~mine', [source('top', 'uploads', 'Notes')]);
const os = course('os', [
  source('canvas-os', 'canvas', 'canvas-os', 'admin'),
  source('in-os', 'uploads', 'in-os', 'you'),
]);
const items: Record<string, Schemas['ItemResponse'][]> = {
  't~mine': [item('sub', 'top', null), item('deep', 'top', 'sub')],
  os: [
    item('theirs', 'canvas-os', null),
    { ...item('post', 'in-os', null), type: 'page' },
  ],
};
const files: Record<string, Schemas['FileResponse'][]> = {
  't~mine': [file('a', 'top', null), file('b', 'top', 'deep')],
  os: [file('lecture', 'canvas-os', null), file('mine', 'in-os', null)],
};
const tree = myFilesOf(
  [mine, os],
  (slug) => items[slug] ?? [],
  (slug) => files[slug] ?? [],
);

describe('my files', () => {
  it('tells a course of uploads alone from one they are shown in', () => {
    expect(isUploadsOnly(mine)).toBe(true);
    expect(isUploadsOnly(os)).toBe(false);
    expect(isUploadsOnly(course('empty', []))).toBe(false);
    expect(isOwnIn(os, files.os[1])).toBe(true);
    expect(isOwnIn(os, files.os[0])).toBe(false);
  });

  it("takes the user's folders and files out of the courses, none of others'", () => {
    expect(
      tree.folders.map(({ id, parentId, slug, shownIn }) => [
        id,
        parentId,
        slug,
        shownIn?.slug,
      ]),
    ).toEqual([
      ['deep', 'sub', 't~mine', undefined],
      ['in-os', null, 'os', 'os'],
      ['top', null, 't~mine', undefined],
      ['sub', 'top', 't~mine', undefined],
    ]);
    expect(tree.files.map(({ file, parentId }) => [file.id, parentId])).toEqual(
      [
        ['a', 'top'],
        ['b', 'deep'],
        ['mine', 'in-os'],
      ],
    );
  });

  it('lists a folder, the way to it and what is in it', () => {
    expect(contentsOf(tree, null).folders.map(({ id }) => id)).toEqual([
      'in-os',
      'top',
    ]);
    expect(contentsOf(tree, 'top').folders.map(({ id }) => id)).toEqual([
      'sub',
    ]);
    expect(contentsOf(tree, 'top').files.map(({ file }) => file.id)).toEqual([
      'a',
    ]);
    expect(pathTo(tree.folders, 'deep').map(({ id }) => id)).toEqual([
      'top',
      'sub',
      'deep',
    ]);
    expect(pathTo(tree.folders, 'gone')).toEqual([]);
    expect([...withinOf(tree.folders, 'sub')]).toEqual(['sub', 'deep']);
    expect(countIn(tree, 'top')).toBe(2);
  });
});
