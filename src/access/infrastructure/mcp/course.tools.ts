import { UseFilters } from '@nestjs/common';
import { Payload } from '@nestjs/microservices';
import { McpController, Tool } from '@rekog/mcp-nest';
import { z } from 'zod';
import { CourseSlug } from '../../../catalog/contracts.js';
import { HubPages } from '../../../identity/contracts.js';
import { CourseProcessing } from '../../application/course-processing.js';
import { CourseReader } from '../../application/course-reader.js';
import {
  pageSchema,
  textPageSchema,
  viewSchema,
} from '../../application/page.js';
import { McpErrorsFilter } from './mcp-errors.filter.js';
import { McpUserId } from './mcp-user-id.js';
import { LimitedTool } from '../throttle.js';
import { json, jsonWithNote, prose, readOnly } from './tool-results.js';

const inCourse = pageSchema.extend({
  course: CourseSlug.describe('course slug'),
});
const post = z.object({
  item: z.uuid().describe('item id from list_items, list_files or search'),
});
const file = z.uuid().describe('file id from list_files or search');
const fileText = textPageSchema.extend({ file });
const fileView = viewSchema.extend({ file });
const fileMembers = pageSchema.extend({ file });

// The same reads as the REST API, through the same CourseReader
@McpController()
@UseFilters(McpErrorsFilter)
export class CourseTools {
  constructor(
    private readonly reader: CourseReader,
    private readonly processing: CourseProcessing,
    private readonly pages: HubPages,
  ) {}

  @Tool({
    name: 'list_courses',
    description:
      "The courses the user reads, each with the sources' courses (a Canvas course, a wiki, a repository...) it is made of and `sources`, the connectors they come from. `via` says how the user reads a source's course: `own`, a connection of their own; `group`, one of their groups'; `granted`, a course an admin granted them; `admin`, as an admin. `placedBy` says who put a source's course in its course: `admin`, an admin; `you`, the user, who placed a course of their own there for themselves; null, it is a course of its own. `mode` is where the user keeps the course: `main`, on their list of courses; `search`, searched by default but not listed; `background`, neither (by default a group's courses and an admin's reading are, `defaultMode`; `modeSet` when the user chose). Every mode is read alike: the other tools read and search a course in the background as any other. `processing`, when present, counts the course's contents the hub has yet to read (`text`, `pictures`): the course isn't fully read yet. When the list is empty, a second text may say why, to tell the user: no source connected yet and where to connect one.",
    parameters: z.object({}),
    annotations: readOnly,
  })
  async courses(@McpUserId() userId: string) {
    // `mode` says what `hidden` did, which the web app's old clients read
    const courses = (await this.processing.listing(userId)).map((listed) => {
      const { hidden: _, ...course } = listed;
      return course;
    });
    const note = courses.length
      ? null
      : await this.reader.noCourses(userId, this.pages.url('/sources'));
    return note ? jsonWithNote(courses, note) : json(courses);
  }

  @Tool({
    name: 'list_items',
    description:
      "The items of a course that have no file to read (posts, announcements, pages, folders, events), newest first. `meta` is the source's own data; `hasText` says read_item gives its text; `parentId` is the item it's under.",
    parameters: inCourse,
    annotations: readOnly,
  })
  async items(
    @Payload() { course, ...page }: z.output<typeof inCourse>,
    @McpUserId() userId: string,
  ) {
    return json(await this.reader.items(userId, course, page));
  }

  @Tool({
    name: 'read_item',
    description:
      "One item, as list_items lists it, with its text (`text`, null without one): open a post search found, or a file's `parentId`.",
    parameters: post,
    annotations: readOnly,
  })
  async item(
    @Payload() { item }: z.output<typeof post>,
    @McpUserId() userId: string,
  ) {
    const found = await this.reader.item(userId, item);
    const text = found.hasText
      ? (await this.reader.itemText(userId, item)).text
      : null;
    return json({ ...found, text });
  }

  @Tool({
    name: 'list_files',
    description:
      'Files of a course by path and name. `parentId` is the item a file is under (a post, a folder), `path` the titles of the items between the course and it; `changedAt` is when its source last changed it, null when the source gives no date.',
    parameters: inCourse,
    annotations: readOnly,
  })
  async files(
    @Payload() { course, ...page }: z.output<typeof inCourse>,
    @McpUserId() userId: string,
  ) {
    return json(await this.reader.files(userId, course, page));
  }

  @Tool({
    name: 'list_members',
    description:
      "The files inside an archive (zip, tar, gz), in the order it lists them, each by its path: read one with read_file and its `member`. `texts` says which have text and how many pages; `leftOut` says why the hub kept none of one (too large, past the archive's budget, a path listed twice, an archive nested too deep). None for another file.",
    parameters: fileMembers,
    annotations: readOnly,
  })
  async members(
    @Payload() { file, ...page }: z.output<typeof fileMembers>,
    @McpUserId() userId: string,
  ) {
    return json(await this.reader.members(userId, file, page));
  }

  @Tool({
    name: 'read_file',
    description:
      "One page (slide, section) of the text made from a file, or from a file inside an archive (`member`, its path from list_members or search), with how many pages there are. Read the next page with page + 1. With no `processor` it gives every text there is of the page, each under its name, and `ocr`, `reader` and `vision` are made by machine from a picture and can have mistakes (`ocr` and `reader` read the page, `vision` says what's on it); diagrams and formulas aren't in the text, view_file shows them. A file can have a text per processor, each paged on its own: read a page from search with the processor it names.",
    parameters: fileText,
    annotations: readOnly,
  })
  async read(
    @Payload() { file, ...at }: z.output<typeof fileText>,
    @McpUserId() userId: string,
  ) {
    if (at.processor !== undefined) {
      const text = await this.reader.text(userId, file, at);
      return prose(
        `page ${text.page} of ${text.pages} (${text.processor} v${text.version})\n\n${text.text}`,
      );
    }
    const { page, pages, texts } = await this.reader.texts(userId, file, at);
    // longest first; one with nothing in it isn't worth a heading
    const shown = texts.filter(({ text }) => text.trim() !== '');
    return prose(
      `page ${page} of ${pages}\n\n` +
        (shown.length === 0
          ? '(no text on this page: view_file shows it)'
          : shown
              .map(
                ({ processor, version, text }) =>
                  `--- ${processor} v${version} ---\n${text}`,
              )
              .join('\n\n')),
    );
  }

  @Tool({
    name: 'view_file',
    description:
      "An image file, or one page of a PDF (`page`, from 1), or the same of a file inside an archive (`member`), as a picture. Use it to see an image, a scan, or a diagram or formula that a page's text from read_file doesn't carry. Any other file is not viewable.",
    parameters: fileView,
    annotations: readOnly,
  })
  @LimitedTool('views')
  async view(
    @Payload() { file, ...at }: z.output<typeof fileView>,
    @McpUserId() userId: string,
  ) {
    const shown = await this.reader.view(userId, file, at);
    return {
      content: [
        {
          type: 'image' as const,
          data: shown.data.toString('base64'),
          mimeType: shown.mime,
        },
        {
          type: 'text' as const,
          text:
            shown.pages === null
              ? shown.name
              : `${shown.name}, page ${shown.page} of ${shown.pages}`,
        },
      ],
    };
  }
}
