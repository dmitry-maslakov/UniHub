import { ApiExtraModels, ApiProperty, getSchemaPath } from '@nestjs/swagger';
import type { Json, MediaType, PluginName } from '@app/kernel';
import type { CourseReaderDto } from '../../../identity/contracts.js';
import {
  LEFT_OUT,
  type LeftOut,
  type MemberInfo,
  Snippet,
  TextInfo,
  TextPage,
} from '../../../processing/contracts.js';
import type { Via } from '../../application/grouping.js';
import type {
  HubCourseView,
  HubLinkView,
  LinkableTopItemView,
  LinkableView,
} from '../../application/hub-courses.js';
import type {
  CourseView,
  FileDetailsView,
  FileResultView,
  FileView,
  ItemView,
  PostResultView,
  SearchPageView,
  SearchView,
  SourceCourseView,
} from '../../application/views.js';

// The views the REST API answers with, described for OpenAPI. A branded
// value names its type: the decorator's metadata only sees an Object.

export class SourceCourseResponse implements SourceCourseView {
  @ApiProperty({
    example: 'canvas',
    description: 'the space of its connector the hub keys it in',
  })
  space!: string;
  @ApiProperty({
    example: 'canvas.example.edu/course:297',
    description: 'its key, as its connector gave it',
  })
  key!: string;
  @ApiProperty({ example: 'Operativni sistemi 2026' }) title!: string;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'the course at its source',
  })
  url!: string | null;
  @ApiProperty({ type: Number, nullable: true, example: 2026 })
  year!: number | null;
  @ApiProperty({
    type: String,
    nullable: true,
    example: 'canvas',
    description: 'the connector it comes from',
  })
  connector!: string | null;
  @ApiProperty({
    enum: ['own', 'subscribed', 'group', 'other'],
    description:
      "how you read it: own, through a connection of yours; subscribed, through a group's you subscribed to; group, through another of your groups'; other, through a course an admin granted you",
  })
  via!: Via;
}

export class CourseResponse implements CourseView {
  @ApiProperty({
    example: 'os',
    description:
      "an admin's course's slug, or t~ and 16 letters for a source's course of its own",
  })
  slug!: string;
  @ApiProperty({ example: 'Operativni sistemi' }) name!: string;
  @ApiProperty({
    type: [String],
    example: ['canvas'],
    description: 'the connectors its source courses come from, each once',
  })
  sources!: string[];
  @ApiProperty({
    type: [SourceCourseResponse],
    description: 'by year, those that span years last',
  })
  sourceCourses!: SourceCourseResponse[];
  @ApiProperty({
    description: 'not shown among your courses: you hid it. Read as any other',
  })
  hidden!: boolean;
}

export class WaitingResponse {
  @ApiProperty({ description: 'contents waiting for a text processor' })
  text!: number;
  @ApiProperty({
    description: 'contents waiting for a heavy (model) processor',
  })
  pictures!: number;
}

export class CourseProcessingResponse {
  @ApiProperty({
    description:
      "distinct contents of the course's files (not archive members)",
  })
  total!: number;
  @ApiProperty({ type: WaitingResponse }) waiting!: WaitingResponse;
}

export class ItemResponse implements ItemView {
  @ApiProperty() id!: string;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'the item it is under, null right under its course',
  })
  parentId!: string | null;
  @ApiProperty({
    example: 'announcement',
    description: 'what it is, as its connector names it',
  })
  type!: string;
  @ApiProperty() title!: string;
  @ApiProperty({ type: String, nullable: true }) url!: string | null;
  @ApiProperty({ type: Date, nullable: true }) publishedAt!: Date | null;
  @ApiProperty({
    type: Date,
    nullable: true,
    description: 'when its source last changed it, as the source dates it',
  })
  changedAt!: Date | null;
  @ApiProperty({
    description: "its source's own data, as the connector sent it",
    type: 'object',
    additionalProperties: true,
    nullable: true,
  })
  meta!: Json | null;
  @ApiProperty({
    description:
      "structured facts of an item without bytes (an event's time, a message's sender)",
    type: 'object',
    additionalProperties: true,
    nullable: true,
  })
  attrs!: Json | null;
  @ApiProperty({ description: 'GET /api/items/{id}/text has its text' })
  hasText!: boolean;
}

export class PostTextResponse {
  @ApiProperty({
    description:
      "the item's text as its connector sent it, plain text: render it as text",
  })
  text!: string;
}

export class FileResponse implements FileView {
  @ApiProperty() id!: string;
  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'the item it is under (a post, a folder), null right under its course',
  })
  parentId!: string | null;
  @ApiProperty({
    example: 'file',
    description: 'what it is, as its connector names it',
  })
  type!: string;
  @ApiProperty({ example: 'l5.pdf' }) name!: string;
  @ApiProperty({
    description:
      "the titles of the items between its course and it, '' for none",
  })
  path!: string;
  @ApiProperty({ type: String, nullable: true }) url!: string | null;
  @ApiProperty({ type: Number, nullable: true }) size!: number | null;
  @ApiProperty({ type: String, nullable: true, example: 'application/pdf' })
  mime!: MediaType | null;
  @ApiProperty({
    type: Date,
    nullable: true,
    description:
      'when the file last changed at its source, as the source dates it, never when the hub read it; null when the source gives no date',
  })
  changedAt!: Date | null;
  @ApiProperty({ description: 'the hub has the bytes' }) hasContent!: boolean;
}

export class TextInfoResponse implements TextInfo {
  @ApiProperty({ type: String, example: 'office-text' })
  processor!: PluginName;
  @ApiProperty() version!: number;
  @ApiProperty({ description: 'pages, slides or sections' }) pages!: number;
}

export class FileDetailsResponse
  extends FileResponse
  implements FileDetailsView
{
  @ApiProperty({ type: [TextInfoResponse] }) texts!: TextInfoResponse[];
}

export class MemberResponse implements MemberInfo {
  @ApiProperty({
    example: 'lab1/src/main.c',
    description:
      "its path in the file, a nested archive's members under its own",
  })
  path!: string;
  @ApiProperty({ type: Number, nullable: true }) size!: number | null;
  @ApiProperty({ type: String, nullable: true, example: 'text/x-c' })
  mime!: MediaType | null;
  @ApiProperty({
    type: String,
    nullable: true,
    enum: LEFT_OUT,
    description:
      "why the hub kept none of it: past a member's limit, past the archive's, a path listed twice, an archive nested too deep to open; null if kept",
  })
  leftOut!: LeftOut | null;
  @ApiProperty({ type: [TextInfoResponse] }) texts!: TextInfoResponse[];
}

export class TextPageResponse extends TextInfoResponse implements TextPage {
  @ApiProperty({ example: 1 }) page!: number;
  @ApiProperty() text!: string;
}

export class SnippetResponse implements Snippet {
  @ApiProperty({
    description:
      'up to 400 characters of the page as indexed: plain text, whatever HTML the file had included, so render it as text',
  })
  text!: string;
  @ApiProperty({
    description:
      'where the words matched: [start, end) UTF-16 offsets into snippet.text; render as text',
    type: 'array',
    items: {
      type: 'array',
      items: { type: 'integer' },
      minItems: 2,
      maxItems: 2,
    },
    example: [[12, 18]],
  })
  highlights!: [start: number, end: number][];
}

export class SearchPageResponse implements SearchPageView {
  @ApiProperty({ example: 3 }) page!: number;
  @ApiProperty({
    type: String,
    example: 'office-text',
    description: 'whose text it is, for GET /api/files/{id}/text',
  })
  processor!: PluginName;
  @ApiProperty() snippet!: SnippetResponse;
}

export class FileResultResponse implements FileResultView {
  @ApiProperty({
    enum: ['file', 'member'],
    description: 'a file, or a member of an archive the file is',
  })
  type!: 'file' | 'member';
  @ApiProperty() fileId!: string;
  @ApiProperty({ example: 'l5.pdf' }) name!: string;
  @ApiProperty({
    description:
      "the titles of the items between its course and it, '' for none",
  })
  path!: string;
  @ApiProperty({
    type: String,
    nullable: true,
    example: 'lab1/src/main.c',
    description:
      'the path in the file of the member found (GET /api/files/{fileId}/members), null for the file itself',
  })
  member!: string | null;
  @ApiProperty({ example: 'os', description: "the course's slug" })
  course!: string;
  @ApiProperty({ example: 'Operativni sistemi' }) courseName!: string;
  @ApiProperty({
    type: [SearchPageResponse],
    description:
      'its best pages first, at most 3; none when only its name matched',
  })
  pages!: SearchPageResponse[];
  @ApiProperty({
    type: SnippetResponse,
    nullable: true,
    description:
      "its name (a member's path) where the words matched, null when only its text did",
  })
  matchedName!: SnippetResponse | null;
  @ApiProperty({
    type: [String],
    description: 'other files of your courses with the same content',
  })
  sameContentIn!: string[];
}

export class PostResultResponse implements PostResultView {
  @ApiProperty({ enum: ['post'] }) type!: 'post';
  @ApiProperty({ description: 'GET /api/items/{itemId}' }) itemId!: string;
  @ApiProperty({
    example: 'announcement',
    description: "the item's type, as its connector names it",
  })
  itemType!: string;
  @ApiProperty() title!: string;
  @ApiProperty({ type: String, nullable: true }) url!: string | null;
  @ApiProperty({ type: Date, nullable: true }) publishedAt!: Date | null;
  @ApiProperty({ example: 'os', description: "the course's slug" })
  course!: string;
  @ApiProperty({ example: 'Operativni sistemi' }) courseName!: string;
  @ApiProperty({
    description: 'its best fragment, of its title and its text, as plain text',
  })
  snippet!: SnippetResponse;
}

@ApiExtraModels(FileResultResponse, PostResultResponse)
export class SearchResponse implements SearchView {
  @ApiProperty({
    type: 'array',
    items: {
      oneOf: [
        { $ref: getSchemaPath(FileResultResponse) },
        { $ref: getSchemaPath(PostResultResponse) },
      ],
      discriminator: {
        propertyName: 'type',
        mapping: {
          file: getSchemaPath(FileResultResponse),
          member: getSchemaPath(FileResultResponse),
          post: getSchemaPath(PostResultResponse),
        },
      },
    },
    description: 'best first, a file, a member or a post each (`type`)',
  })
  results!: (FileResultResponse | PostResultResponse)[];
}

export class DownloadResponse {
  @ApiProperty({
    example: '/api/downloads/qWmZ0cPj3o8bX1x2l9aYtA',
    description: 'GET it for the zip, within five minutes',
  })
  url!: string;
  @ApiProperty({
    example: 'Operativni sistemi.zip',
    description: "the course's name when all are of one, else UniHub",
  })
  name!: string;
  @ApiProperty({ example: 3, description: 'how many files, once each' })
  count!: number;
  @ApiProperty({
    example: 1048576,
    description: 'their sizes in bytes together, as stored',
  })
  size!: number;
}

export class CourseRefResponse {
  @ApiProperty() id!: string;
  @ApiProperty({ example: 'os' }) slug!: string;
  @ApiProperty({ example: 'Operativni sistemi' }) name!: string;
}

export class HubLinkResponse implements HubLinkView {
  @ApiProperty({ example: 'canvas' }) space!: string;
  @ApiProperty({ example: 'canvas.example.edu/course:1388' }) key!: string;
  @ApiProperty({ type: Number, nullable: true, example: 2026 })
  year!: number | null;
  @ApiProperty({
    type: String,
    nullable: true,
    description:
      "its title as a group's connection reads it; null when none does (what users' own connections hold is theirs), or no connector reported it yet",
  })
  title!: string | null;
  @ApiProperty({ type: String, nullable: true, example: 'canvas' })
  connectorId!: string | null;
}

export class HubCourseResponse implements HubCourseView {
  @ApiProperty() id!: string;
  @ApiProperty({ example: 'os' }) slug!: string;
  @ApiProperty({ example: 'Operativni sistemi' }) name!: string;
  @ApiProperty({ description: 'how many users are granted the course' })
  readers!: number;
  @ApiProperty({
    type: [HubLinkResponse],
    description: 'the source courses linked to it, by year',
  })
  links!: HubLinkResponse[];
}

export class CourseReaderResponse implements CourseReaderDto {
  @ApiProperty() userId!: string;
  @ApiProperty() name!: string;
  @ApiProperty() email!: string;
  @ApiProperty({ description: 'banned now, for good or until a time to come' })
  banned!: boolean;
}

export class LinkableTopItemResponse implements LinkableTopItemView {
  @ApiProperty({ example: 'pmwiki' }) space!: string;
  @ApiProperty({ example: 'wiki.example.edu/os' }) key!: string;
  @ApiProperty() title!: string;
  @ApiProperty({ type: String, nullable: true, example: 'pmwiki' })
  connectorId!: string | null;
  @ApiProperty({
    type: CourseRefResponse,
    nullable: true,
    description: 'the course it is linked to now, if any',
  })
  course!: CourseRefResponse | null;
}

export class LinkableResponse implements LinkableView {
  @ApiProperty({ description: 'how many match, on every page' })
  total!: number;
  @ApiProperty({ type: [LinkableTopItemResponse], description: 'by title' })
  topItems!: LinkableTopItemResponse[];
}
