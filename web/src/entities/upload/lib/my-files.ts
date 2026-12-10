import type { Schemas } from '@/shared/api';
import { isUploadsOnly, ownFoldersOf } from './own';

type Course = Schemas['CourseResponse'];
type Item = Schemas['ItemResponse'];
type File = Schemas['FileResponse'];

// A folder of the user's uploads: at the top (`parentId` null) or in
// another; read through the course `slug` it's in, which for a top folder
// shown in an admin's course is that course (`shownIn`)
export interface OwnFolder {
  id: string;
  title: string;
  parentId: string | null;
  slug: string;
  shownIn: { slug: string; name: string } | null;
}

// a file of the user's uploads, in its folder
export interface OwnFile {
  file: File;
  parentId: string;
  slug: string;
}

export interface MyFiles {
  folders: OwnFolder[];
  files: OwnFile[];
}

const byName = new Intl.Collator('und', { numeric: true });

// The user's uploads as folders and files, out of the courses they're read
// through: the top folders are the courses' uploads source courses, the
// folders in them their subfolders, the files theirs. What's right under a
// top folder has no parent on the course routes: the top folder is it.
export function myFilesOf(
  courses: readonly Course[],
  itemsOf: (slug: string) => readonly Item[],
  filesOf: (slug: string) => readonly File[],
): MyFiles {
  const folders: OwnFolder[] = [];
  const files: OwnFile[] = [];
  for (const course of courses) {
    const tops = ownFoldersOf(course);
    if (!tops.length) continue;
    const own = new Set(tops.map(({ id }) => id));
    const shownIn = isUploadsOnly(course)
      ? null
      : { slug: course.slug, name: course.name };
    for (const top of tops)
      folders.push({
        id: top.id,
        title: top.title,
        parentId: null,
        slug: course.slug,
        shownIn,
      });
    for (const item of itemsOf(course.slug))
      if (item.type === 'subfolder' && own.has(item.sourceCourseId))
        folders.push({
          id: item.id,
          title: item.title,
          parentId: item.parentId ?? item.sourceCourseId,
          slug: course.slug,
          shownIn: null,
        });
    for (const file of filesOf(course.slug))
      if (own.has(file.sourceCourseId))
        files.push({
          file,
          parentId: file.parentId ?? file.sourceCourseId,
          slug: course.slug,
        });
  }
  folders.sort((a, b) => byName.compare(a.title, b.title));
  files.sort((a, b) => byName.compare(a.file.name, b.file.name));
  return { folders, files };
}

// what is right in a folder, or at the top for null
export const contentsOf = ({ folders, files }: MyFiles, id: string | null) => ({
  folders: folders.filter(({ parentId }) => parentId === id),
  files: id === null ? [] : files.filter(({ parentId }) => parentId === id),
});

// a folder and those it is in, the top one first; none for one not there
export function pathTo(folders: readonly OwnFolder[], id: string) {
  const path: OwnFolder[] = [];
  const seen = new Set<string>();
  let at = folders.find((folder) => folder.id === id);
  while (at && !seen.has(at.id)) {
    seen.add(at.id);
    path.unshift(at);
    const parent = at.parentId;
    at = parent === null ? undefined : folders.find(({ id }) => id === parent);
  }
  return path;
}

// a folder and every folder in it, at any depth
export function withinOf(folders: readonly OwnFolder[], id: string) {
  const within = new Set([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const folder of folders)
      if (
        folder.parentId !== null &&
        within.has(folder.parentId) &&
        !within.has(folder.id)
      ) {
        within.add(folder.id);
        grew = true;
      }
  }
  return within;
}

// files and folders in a folder, at any depth
export function countIn({ folders, files }: MyFiles, id: string) {
  const within = withinOf(folders, id);
  return files.filter(({ parentId }) => within.has(parentId)).length;
}
