import type { Instance, RunItem } from '@app/plugin-sdk';
import type {
  Assignment,
  CanvasFile,
  Course,
  Folder,
  Module,
  Page,
  Topic,
} from './canvas.types.js';
import { raw } from './visibility.js';

// Canvas's objects as the hub's things. A key carries the site's name
// (`canvas.example.edu/file:123`), so two sites never meet, and a made-up
// one gets keys of its own. Canvas's ids are of the site, so an assignment
// or a file is the same thing in every course and for every person; what
// differs by person (dates, the title a student gave a course) is metadata,
// which lies on each one's own link.

// what the keys begin with: the site's own name
export const hostOf = (site: Instance) => new URL(site).host;

export class Keys {
  private readonly host: string;

  constructor(site: Instance) {
    this.host = hostOf(site);
  }

  course = (id: number | string) => `${this.host}/course:${id}`;
  tab = (course: number | string, name: string) =>
    `${this.course(course)}/tab:${name}`;
  module = (id: number | string) => `${this.host}/module:${id}`;
  // announcements and discussions share their ids
  topic = (id: number | string) => `${this.host}/topic:${id}`;
  page = (id: number | string) => `${this.host}/page:${id}`;
  assignment = (id: number | string) => `${this.host}/assignment:${id}`;
  file = (id: number | string) => `${this.host}/file:${id}`;
  folder = (id: number | string) => `${this.host}/folder:${id}`;
}

// the tabs the connector reads, and what they are called to a person
export const TAB_TITLES = {
  modules: 'Modules',
  announcements: 'Announcements',
  pages: 'Pages',
  assignments: 'Assignments',
  files: 'Files',
} as const;
export type TabName = keyof typeof TAB_TITLES;

// the longest text the hub takes, in characters
const MAX_TEXT = 1024 * 1024;

// a file link's key, wherever it is in the query, which HTML may write
// with & as &amp;
const FILE_KEY =
  /([?&](?:amp;)?)verifier=[^&"'<>#\s]*(&(?:amp;|(?![#\w]+;)))?/gi;

// A body Canvas gives as an item's text: its HTML, its file links without
// their key. None for one with nothing in it (an editor's empty paragraph).
// A longer one is its first part, ending in no half of a surrogate pair and
// no unfinished tag.
export function bodyText(body: string | null | undefined) {
  if (!body?.replace(/<(?!img|iframe)[^<>]*>|&nbsp;|\s/gi, '')) return;
  const html = body.replace(FILE_KEY, (_, before: string, after?: string) =>
    after ? before : '',
  );
  if (html.length <= MAX_TEXT) return html;
  return (
    html
      .slice(0, MAX_TEXT)
      .replace(/[\uD800-\uDBFF]$/, '')
      .replace(/<[^<>]*$/, '') || undefined
  );
}

// a body as an item's fields: its text, and that it is HTML
const textOf = (body: string | null | undefined) => {
  const text = bodyText(body);
  return text === undefined ? {} : { text, mime: 'text/html' };
};

const at = (site: string, path: string) => new URL(path, site).href;

export const courseItem = (
  keys: Keys,
  site: Instance,
  course: Course,
): RunItem => ({
  key: keys.course(course.id),
  type: 'course',
  // name is the token user's nickname for it when they gave one
  title: course.original_name ?? course.name,
  url: at(site, `/courses/${course.id}`),
  // an admin picks the year a course is for by these
  meta: {
    course_code: course.course_code,
    term: course.term
      ? {
          name: course.term.name,
          start_at: course.term.start_at,
          end_at: course.term.end_at,
        }
      : null,
    start_at: course.start_at,
    end_at: course.end_at,
  },
});

export const tabItem = (
  keys: Keys,
  course: number,
  name: TabName,
): RunItem => ({
  key: keys.tab(course, name),
  parent: keys.course(course),
  type: 'tab',
  title: TAB_TITLES[name],
});

export const moduleItem = (
  keys: Keys,
  site: Instance,
  course: number,
  module: Module,
): RunItem => ({
  key: keys.module(module.id),
  parent: keys.tab(course, 'modules'),
  type: 'module',
  title: module.name,
  url: at(site, `/courses/${course}/modules/${module.id}`),
  meta: raw(module),
});

export const announcementItem = (
  keys: Keys,
  course: number,
  { message, ...topic }: Topic,
): RunItem => ({
  key: keys.topic(topic.id),
  parent: keys.tab(course, 'announcements'),
  type: 'announcement',
  title: topic.title,
  url: topic.html_url,
  publishedAt: topic.posted_at ? new Date(topic.posted_at) : undefined,
  meta: raw(topic),
  ...textOf(message),
});

// where a page hangs: its tab's listing, or the modules that link to it
export const pageItem = (
  keys: Keys,
  parent: string,
  { body, ...page }: Page,
): RunItem => ({
  key: keys.page(page.page_id),
  parent,
  type: 'page',
  title: page.title,
  url: page.html_url,
  updatedAt: page.updated_at ? new Date(page.updated_at) : undefined,
  meta: raw(page),
  ...textOf(body),
});

export const assignmentItem = (
  keys: Keys,
  course: number,
  { description, discussion_topic: topic, ...assignment }: Assignment,
): RunItem => ({
  key: keys.assignment(assignment.id),
  parent: keys.tab(course, 'assignments'),
  type: 'assignment',
  title: assignment.name,
  url: assignment.html_url,
  // the dates are the user's own, section and overrides taken in
  meta: raw({
    ...assignment,
    ...(topic && { discussion_topic: { ...topic, message: undefined } }),
  }),
  ...textOf(description),
});

// Canvas's own top-level folders: the course card's picture, and where
// files uploaded without a folder land
const CARD_IMAGE = 'course_image';
const UNFILED = 'unfiled';

// 'course files/Lectures/2026' is 'Lectures/2026', the root ''. Canvas's
// 'unfiled' is the root too, and the course card's picture ('course_image')
// has no path: null, the file is not sent.
export const folderPath = (fullName: string): string | null => {
  const [, ...path] = fullName.split('/');
  if (path[0] === CARD_IMAGE) return null;
  if (path[0] === UNFILED) path.shift();
  return path.join('/');
};

// A folder of the Files tab under its parent folder (or the tab), by its
// own name: the hub makes a file's path of the folders it hangs under
export const folderItem = (
  keys: Keys,
  site: Instance,
  course: number,
  folder: Folder,
  parent: string,
): RunItem => ({
  key: keys.folder(folder.id),
  parent,
  type: 'folder',
  title: folder.name,
  // its page: the full name without Canvas's root
  url: at(
    site,
    `/courses/${course}/files/folder/${folder.full_name
      .split('/')
      .slice(1)
      .map(encodeURIComponent)
      .join('/')}`,
  ),
});

// The bytes a file names: Canvas's id of it and when it last changed,
// which a new upload moves; the same for every person who may download it
export const fileContentId = (keys: Keys, file: CanvasFile) =>
  `${keys.file(file.id)}@${file.updated_at}`;

// A file under what it hangs from (its folder or its tab, the announcement
// it is attached to, the modules that link it), and its folder's path when
// the folders could be listed. Named by its bytes only when Canvas gave them to
// this token: one locked for the user (no download url) is shown without.
export const fileItem = (
  keys: Keys,
  site: Instance,
  course: number,
  file: CanvasFile,
  { parent, path }: { parent: string; path?: string },
): RunItem => ({
  key: keys.file(file.id),
  parent,
  type: 'file',
  title: file.display_name,
  url: at(site, `/courses/${course}/files/${file.id}`),
  size: file.size,
  mime: file['content-type'],
  updatedAt: new Date(file.modified_at ?? file.updated_at),
  ...(path !== undefined && { meta: { path } }),
  ...(file.url && { contentId: fileContentId(keys, file) }),
});
