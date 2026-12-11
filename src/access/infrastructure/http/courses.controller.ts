import {
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Put,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTooManyRequestsResponse,
  ApiTags,
} from '@nestjs/swagger';
import { CourseSlug } from '../../../catalog/contracts.js';
import { CurrentUserId } from '../../../identity/contracts.js';
import { CourseProcessing } from '../../application/course-processing.js';
import { CourseReader } from '../../application/course-reader.js';
import { CourseShowing } from '../../application/course-showing.js';
import {
  courseFilesSchema,
  pageSchema,
  type FilesAt,
  type Page,
} from '../../application/page.js';
import { Limited } from '../../../platform/throttle/throttle.module.js';
import {
  CourseProcessingResponse,
  CourseResponse,
  FileResponse,
  ItemResponse,
} from './responses.js';

@ApiTags('courses')
@ApiBearerAuth()
@Controller('courses')
export class CoursesController {
  constructor(
    private readonly reader: CourseReader,
    private readonly processing: CourseProcessing,
    private readonly showing: CourseShowing,
  ) {}

  @Get()
  @Limited('api')
  @ApiOkResponse({
    type: [CourseResponse],
    description:
      "the courses you read, those you hide too (`hidden`): your connections' sources' courses, your groups', and those granted you",
  })
  list(@CurrentUserId() userId: string): Promise<CourseResponse[]> {
    return this.reader.courses(userId);
  }

  @Get(':slug')
  @Limited('api')
  @ApiOkResponse({
    type: CourseResponse,
    description: 'one course you read, hidden or not',
  })
  @ApiNotFoundResponse()
  course(
    @CurrentUserId() userId: string,
    @Param('slug', { schema: CourseSlug }) slug: CourseSlug,
  ): Promise<CourseResponse> {
    return this.reader.course(userId, slug);
  }

  @Put(':slug/hidden')
  @Limited('picks')
  @ApiTooManyRequestsResponse({ description: '30 a minute' })
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({
    description:
      'hidden: marked `hidden` among your courses, and read as before by every route, search and MCP',
  })
  @ApiNotFoundResponse()
  async hide(
    @CurrentUserId() userId: string,
    @Param('slug', { schema: CourseSlug }) slug: CourseSlug,
  ) {
    await this.showing.hide(userId, slug);
  }

  @Delete(':slug/hidden')
  @Limited('picks')
  @ApiTooManyRequestsResponse({ description: '30 a minute' })
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({ description: 'shown among your courses again' })
  @ApiNotFoundResponse()
  async show(
    @CurrentUserId() userId: string,
    @Param('slug', { schema: CourseSlug }) slug: CourseSlug,
  ) {
    await this.showing.show(userId, slug);
  }

  @Get(':slug/processing')
  @Limited('api')
  @ApiOkResponse({
    type: CourseProcessingResponse,
    description:
      "how much of the course's files the processors have read; `waiting` counts contents, by kind",
  })
  @ApiNotFoundResponse()
  progress(
    @CurrentUserId() userId: string,
    @Param('slug', { schema: CourseSlug }) slug: CourseSlug,
  ): Promise<CourseProcessingResponse> {
    return this.processing.of(userId, slug);
  }

  @Get(':slug/items')
  @Limited('api')
  @ApiOkResponse({
    type: [ItemResponse],
    description:
      'the items of the course without bytes (posts, pages, folders, events), newest first',
  })
  @ApiNotFoundResponse()
  items(
    @CurrentUserId() userId: string,
    @Param('slug', { schema: CourseSlug }) slug: CourseSlug,
    @Query({ schema: pageSchema }) page: Page,
  ): Promise<ItemResponse[]> {
    return this.reader.items(userId, slug, page);
  }

  @Get(':slug/files')
  @Limited('api')
  @ApiOkResponse({
    type: [FileResponse],
    description:
      'by path and name; with `item`, only the files right under that item (a post, a folder)',
  })
  @ApiNotFoundResponse()
  files(
    @CurrentUserId() userId: string,
    @Param('slug', { schema: CourseSlug }) slug: CourseSlug,
    @Query({ schema: courseFilesSchema }) page: FilesAt,
  ): Promise<FileResponse[]> {
    return this.reader.files(userId, slug, page);
  }
}
