import {
  Body,
  Controller,
  Delete,
  HttpCode,
  HttpStatus,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { CommandBus } from '@nestjs/cqrs';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiTags,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import type { z } from 'zod';
import { ADMIN_ROLE, Roles } from '../../../identity/contracts.js';
import {
  CreateCourseCommand,
  LinkTopItemCommand,
  UnlinkTopItemCommand,
} from '../../application/commands.js';
import { courseLink, newCourse, topItem } from './requests.js';
import { CourseCreatedResponse } from './responses.js';

// What admins set up: courses, and which top items (sources' courses) each
// is made of, by their space and key. A top item is answered the same
// whether a connector has reported it or not.
@ApiTags('admin')
@ApiBearerAuth()
@ApiForbiddenResponse({ description: 'for admins only' })
@Roles([ADMIN_ROLE])
@Controller()
export class CoursesAdminController {
  constructor(private readonly commands: CommandBus) {}

  @Post('courses')
  @ApiCreatedResponse({
    type: CourseCreatedResponse,
    description: "the new course's id",
  })
  @ApiConflictResponse({ description: 'another course has the slug' })
  create(
    @Body({ schema: newCourse }) body: z.output<typeof newCourse>,
  ): Promise<CourseCreatedResponse> {
    return this.commands.execute(new CreateCourseCommand(body.slug, body.name));
  }

  @Put('course-links')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({
    description:
      'linked, whether a connector has reported the top item yet or not; one linked elsewhere moves here',
  })
  @ApiNotFoundResponse({ description: 'no such course' })
  @ApiUnprocessableEntityResponse({
    description:
      "`OWN_SPACE`: a space of a user's own connection (their uploads'), whose top items only its user places in a course",
  })
  async link(
    @Body({ schema: courseLink })
    { course, year, ...top }: z.output<typeof courseLink>,
  ) {
    await this.commands.execute(new LinkTopItemCommand(course, top, year));
  }

  @Delete('course-links')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({ description: 'not linked to any course now' })
  async unlink(@Query({ schema: topItem }) top: z.output<typeof topItem>) {
    await this.commands.execute(new UnlinkTopItemCommand(top));
  }
}
