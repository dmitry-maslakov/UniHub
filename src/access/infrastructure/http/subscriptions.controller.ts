import {
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Put,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentUserId } from '../../../identity/contracts.js';
import { ConnectionModes } from '../../application/connection-modes.js';
import { Limited } from '../../../platform/throttle/throttle.module.js';
import { GroupConnectionResponse } from './responses.js';

const idParam = { schema: z.uuid() };

// The old clients' subscriptions to their groups' connections, on course
// modes till they're gone (README, Course modes): a connection subscribed
// to is one whose courses are all on My courses. Changes no access.
@ApiTags('connections')
@ApiBearerAuth()
@Controller('me/subscriptions')
export class SubscriptionsController {
  constructor(private readonly modes: ConnectionModes) {}

  @Get()
  @Limited('api')
  @ApiOkResponse({
    type: [GroupConnectionResponse],
    description:
      "your groups' connections, and which have all their courses on My courses",
  })
  list(@CurrentUserId() userId: string): Promise<GroupConnectionResponse[]> {
    return this.modes.subscriptions(userId);
  }

  @Put(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @Limited('api')
  @ApiNoContentResponse({
    description:
      'its courses as you read them now set on My courses (`PUT /api/courses/{slug}/mode` with `main`, which replaces it)',
  })
  @ApiNotFoundResponse({
    description: "no connection of one of your groups' of that id",
  })
  async subscribe(
    @CurrentUserId() userId: string,
    @Param('id', idParam) id: string,
  ) {
    await this.modes.subscribe(userId, id);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @Limited('api')
  @ApiNoContentResponse({
    description: 'its courses back to their default, the background',
  })
  async unsubscribe(
    @CurrentUserId() userId: string,
    @Param('id', idParam) id: string,
  ) {
    await this.modes.unsubscribe(userId, id);
  }
}
