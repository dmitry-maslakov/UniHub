import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Put,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import type { z } from 'zod';
import { Limited } from '../../../platform/throttle/throttle.module.js';
import { CurrentUserId } from '../../../identity/contracts.js';
import { Uploads } from '../../application/uploads.js';
import { idParam, inCourse, itemChange, newFolder } from './requests.js';
import { UploadItemResponse, UploadsUsageResponse } from './responses.js';

const BUSY =
  'another write of yours is going on and outlasted the wait (code RUN_ACTIVE); try again';

// A signed-in user's own uploads (README, Uploads): their folders made,
// renamed, moved and removed, a top folder shown in a course, and how much
// of their quota they use. Files come by tus (TusController); they're read
// as any course's, by the course routes. Each write counts against
// `uploads`, and is a run of the user's uploads connection.
@ApiTags('uploads')
@ApiBearerAuth()
@Controller('me/uploads')
export class UploadsController {
  constructor(private readonly uploads: Uploads) {}

  @Get('usage')
  @Limited('api')
  @ApiOkResponse({ type: UploadsUsageResponse })
  usage(@CurrentUserId() userId: string): Promise<UploadsUsageResponse> {
    return this.uploads.usage(userId);
  }

  @Post('folders')
  @Limited('uploads')
  @ApiTooManyRequestsResponse({ description: '120 a minute' })
  @ApiCreatedResponse({
    type: UploadItemResponse,
    description: 'made; one at the top is a course of its own among yours',
  })
  @ApiBadRequestResponse({
    description:
      'not a name (code INVALID_UPLOAD), or past the quota of items (QUOTA)',
  })
  @ApiNotFoundResponse({ description: 'no such folder of yours' })
  @ApiUnprocessableEntityResponse({
    description: 'the parent is a file (NOT_A_FOLDER), or too deep (TOO_DEEP)',
  })
  @ApiConflictResponse({ description: BUSY })
  async createFolder(
    @CurrentUserId() userId: string,
    @Body({ schema: newFolder }) { title, parent }: z.output<typeof newFolder>,
  ): Promise<UploadItemResponse> {
    return { id: await this.uploads.createFolder(userId, title, parent) };
  }

  @Patch('items/:id')
  @Limited('uploads')
  @ApiTooManyRequestsResponse({ description: '120 a minute' })
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({
    description:
      'renamed, moved, or both; a folder moves with all in it. A file is found in a search by its new name from the next hourly reconcile on',
  })
  @ApiBadRequestResponse({ description: 'not a name (code INVALID_UPLOAD)' })
  @ApiNotFoundResponse({ description: 'no such item or folder of yours' })
  @ApiUnprocessableEntityResponse({
    description:
      'into a file (NOT_A_FOLDER), into itself or a folder in it (MOVE_INTO_ITSELF), too deep (TOO_DEEP)',
  })
  @ApiConflictResponse({ description: BUSY })
  async update(
    @CurrentUserId() userId: string,
    @Param('id', idParam) id: string,
    @Body({ schema: itemChange }) change: z.output<typeof itemChange>,
  ) {
    await this.uploads.update(userId, id, change);
  }

  @Delete('items/:id')
  @Limited('uploads')
  @ApiTooManyRequestsResponse({ description: '120 a minute' })
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({
    description:
      'gone, a folder with all in it; its bytes leave your quota at once',
  })
  @ApiNotFoundResponse({ description: 'no such item of yours' })
  @ApiConflictResponse({ description: BUSY })
  async remove(
    @CurrentUserId() userId: string,
    @Param('id', idParam) id: string,
  ) {
    await this.uploads.remove(userId, id);
  }

  @Put('items/:id/course')
  @Limited('uploads')
  @ApiTooManyRequestsResponse({ description: '120 a minute' })
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({
    description:
      'shown in the course, to you alone, as `PUT /api/me/placements/{id}` places it; one shown in another course moves',
  })
  @ApiNotFoundResponse({
    description:
      'no such item of yours (code NO_SUCH_UPLOAD), or no course you read (NOT_READABLE)',
  })
  @ApiUnprocessableEntityResponse({
    description:
      "not a folder at the top (code NOT_A_TOP_FOLDER); an admin's course holds it, where it stays (ADMIN_LINKED); into itself or a course placed in it (INTO_ITSELF); at the end of a chain of more than 8 courses placed in each other (TOO_DEEP)",
  })
  async show(
    @CurrentUserId() userId: string,
    @Param('id', idParam) id: string,
    @Body({ schema: inCourse }) { course, year }: z.output<typeof inCourse>,
  ) {
    await this.uploads.show(userId, id, course, year);
  }

  @Delete('items/:id/course')
  @Limited('uploads')
  @ApiTooManyRequestsResponse({ description: '120 a minute' })
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({ description: 'in no course now' })
  @ApiNotFoundResponse({ description: 'no such item of yours' })
  @ApiUnprocessableEntityResponse({
    description: 'not a folder at the top (code NOT_A_TOP_FOLDER)',
  })
  async stop(
    @CurrentUserId() userId: string,
    @Param('id', idParam) id: string,
  ) {
    await this.uploads.stop(userId, id);
  }
}
