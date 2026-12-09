import { ApiExtraModels, ApiProperty, getSchemaPath } from '@nestjs/swagger';
import type { PluginName } from '@app/kernel';
import type {
  FileResultView,
  PostResultView,
  SearchPageView,
  SearchView,
} from '../../application/search-views.js';
import { SnippetResponse } from './responses.js';

// What GET /api/search answers, described for OpenAPI.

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
  @ApiProperty({ description: 'the file, as your links show it' })
  itemId!: string;
  @ApiProperty({ example: 'l5.pdf', description: 'its name as you see it' })
  name!: string;
  @ApiProperty({
    type: String,
    nullable: true,
    example: 'lab1/src/main.c',
    description:
      'the path in the file of the member found, null for the file itself',
  })
  member!: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    example: 'os',
    description: "the course's slug; null for a file under no course",
  })
  course!: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    example: 'Operativni sistemi',
  })
  courseName!: string | null;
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
    description: 'other files you read with the same content',
  })
  sameContentIn!: string[];
}

export class PostResultResponse implements PostResultView {
  @ApiProperty({ enum: ['post'] }) type!: 'post';
  @ApiProperty({ description: 'the item, as your links show it' })
  itemId!: string;
  @ApiProperty({
    example: 'announcement',
    description: 'its type, as its source says',
  })
  kind!: string;
  @ApiProperty() title!: string;
  @ApiProperty({ type: String, nullable: true }) url!: string | null;
  @ApiProperty({ type: Date, nullable: true }) publishedAt!: Date | null;
  @ApiProperty({
    type: String,
    nullable: true,
    example: 'os',
    description: "the course's slug; null for an item under no course",
  })
  course!: string | null;
  @ApiProperty({ type: String, nullable: true, example: 'Operativni sistemi' })
  courseName!: string | null;
  @ApiProperty({
    description: 'its best fragment, of its text as plain text',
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
