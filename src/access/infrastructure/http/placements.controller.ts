import {
  Body,
  Controller,
  Delete,
  HttpCode,
  HttpStatus,
  Param,
  Put,
} from '@nestjs/common';
import { CommandBus } from '@nestjs/cqrs';
import {
  ApiBearerAuth,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentUserId } from '../../../identity/contracts.js';
import { Limited } from '../../../platform/throttle/throttle.module.js';
import { PlaceCourseCommand } from '../../application/course-placement.js';
import { placementBody, type PlacementBody } from './requests.js';

const topItemParam = { schema: z.uuid() };

// The courses of a user's own they show in others, for themselves alone
// (README, Course placement), each by its source course's id (a
// `sourceCourses[].id`). Changes no access; counts against `courses`.
@ApiTags('courses')
@ApiBearerAuth()
@Controller('me/placements')
export class PlacementsController {
  constructor(private readonly commands: CommandBus) {}

  @Put(':topItemId')
  @Limited('courses')
  @ApiTooManyRequestsResponse({ description: '30 a minute' })
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({
    description:
      "shown in the course `into`, after its own source courses, to you alone: its slug no longer a course's. Placed already, it moves. Into a course of its own, it follows that one wherever you or an admin put it",
  })
  @ApiNotFoundResponse({
    description:
      'NOT_READABLE: no source course, or no course `into`, that you read',
  })
  @ApiUnprocessableEntityResponse({
    description:
      "ADMIN_LINKED: an admin's course holds it, where it stays; INTO_ITSELF: into itself, or a course placed in it; TOO_DEEP: at the end of a chain of more than 8 courses placed in each other",
  })
  async place(
    @CurrentUserId() userId: string,
    @Param('topItemId', topItemParam) topItemId: string,
    @Body({ schema: placementBody }) { into, year }: PlacementBody,
  ) {
    await this.commands.execute(
      new PlaceCourseCommand(userId, topItemId, into, year),
    );
  }

  @Delete(':topItemId')
  @Limited('courses')
  @ApiTooManyRequestsResponse({ description: '30 a minute' })
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({
    description:
      'a course of its own again, or where an admin put it; placed nowhere, nothing changes',
  })
  @ApiNotFoundResponse({
    description: 'NOT_READABLE: no source course of that id that you read',
  })
  async remove(
    @CurrentUserId() userId: string,
    @Param('topItemId', topItemParam) topItemId: string,
  ) {
    await this.commands.execute(
      new PlaceCourseCommand(userId, topItemId, null, null),
    );
  }
}
