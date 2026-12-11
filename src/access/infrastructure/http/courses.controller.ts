import {
  Body,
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
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { CourseSlug } from '../../../catalog/contracts.js';
import { CurrentUserId } from '../../../identity/contracts.js';
import { CourseProcessing } from '../../application/course-processing.js';
import { CourseReader } from '../../application/course-reader.js';
import { CourseModes } from '../../application/course-modes.js';
import {
  courseFilesSchema,
  pageSchema,
  type FilesAt,
  type Page,
} from '../../application/page.js';
import { Limited } from '../../../platform/throttle/throttle.module.js';
import { courseModeBody, type CourseModeBody } from './requests.js';
import {
  CourseDetailsResponse,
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
    private readonly modes: CourseModes,
  ) {}

  @Get()
  @Limited('api')
  @ApiOkResponse({
    type: [CourseResponse],
    description:
      "the courses you read, in every mode (`mode`): your connections' sources' courses, your groups', and those granted you",
  })
  list(@CurrentUserId() userId: string): Promise<CourseResponse[]> {
    return this.reader.courses(userId);
  }

  @Get(':slug')
  @Limited('api')
  @ApiOkResponse({
    type: CourseDetailsResponse,
    description:
      'one course you read, in whatever mode, with the course it may be placed in',
  })
  @ApiNotFoundResponse()
  course(
    @CurrentUserId() userId: string,
    @Param('slug', { schema: CourseSlug }) slug: CourseSlug,
  ): Promise<CourseDetailsResponse> {
    return this.reader.course(userId, slug);
  }

  @Put(':slug/mode')
  @Limited('courses')
  @ApiTooManyRequestsResponse({ description: '30 a minute' })
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({
    description:
      'every source course of it set to the mode: `main`, on My courses; `search`, searched by default, not listed; `background`, neither. Read as before by every route, search and MCP',
  })
  @ApiNotFoundResponse()
  @ApiUnprocessableEntityResponse({
    description: 'NOTHING_TO_SET: a course with no source course',
  })
  async setMode(
    @CurrentUserId() userId: string,
    @Param('slug', { schema: CourseSlug }) slug: CourseSlug,
    @Body({ schema: courseModeBody }) { mode }: CourseModeBody,
  ) {
    await this.modes.set(userId, slug, mode);
  }

  @Delete(':slug/mode')
  @Limited('courses')
  @ApiTooManyRequestsResponse({ description: '30 a minute' })
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({
    description: 'back to `defaultMode`, by how you read each source course',
  })
  @ApiNotFoundResponse()
  async resetMode(
    @CurrentUserId() userId: string,
    @Param('slug', { schema: CourseSlug }) slug: CourseSlug,
  ) {
    await this.modes.reset(userId, slug);
  }

  @Put(':slug/hidden')
  @Limited('courses')
  @ApiTooManyRequestsResponse({ description: '30 a minute' })
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({
    description: 'the same as `PUT /mode` with `background`, which replaces it',
  })
  @ApiNotFoundResponse()
  async hide(
    @CurrentUserId() userId: string,
    @Param('slug', { schema: CourseSlug }) slug: CourseSlug,
  ) {
    await this.modes.hide(userId, slug);
  }

  @Delete(':slug/hidden')
  @Limited('courses')
  @ApiTooManyRequestsResponse({ description: '30 a minute' })
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({
    description: 'the same as `DELETE /mode`, which replaces it',
  })
  @ApiNotFoundResponse()
  async show(
    @CurrentUserId() userId: string,
    @Param('slug', { schema: CourseSlug }) slug: CourseSlug,
  ) {
    await this.modes.show(userId, slug);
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
