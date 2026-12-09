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
import { Limited } from '../../../access/contracts.js';
import { CurrentUserId } from '../../../identity/contracts.js';
import { Connections } from '../../application/connections.js';
import { Subscriptions } from '../../application/subscriptions.js';
import { connectionView } from '../../application/views.js';
import { idParam } from './requests.js';
import { GroupConnectionResponse } from './responses.js';

// The connections of a user's groups, which they read through, and which
// of them a search covers by default (connectors-v3.md, §3). Subscribing
// changes no access.
@ApiTags('connections')
@ApiBearerAuth()
@Controller('me/subscriptions')
export class SubscriptionsController {
  constructor(
    private readonly connections: Connections,
    private readonly subscriptions: Subscriptions,
  ) {}

  @Get()
  @Limited('api')
  @ApiOkResponse({
    type: [GroupConnectionResponse],
    description: "your groups' connections, and which you subscribed to",
  })
  async list(
    @CurrentUserId() userId: string,
  ): Promise<GroupConnectionResponse[]> {
    return (await this.connections.accessible(userId))
      .filter(({ connection }) => connection.owner.type === 'group')
      .map(({ connection, subscribed }) => ({
        ...connectionView(connection),
        subscribed,
      }));
  }

  @Put(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @Limited('api')
  @ApiNoContentResponse({ description: 'subscribed' })
  @ApiNotFoundResponse({
    description: "no connection of one of your groups' of that id",
  })
  async subscribe(
    @CurrentUserId() userId: string,
    @Param('id', idParam) id: string,
  ) {
    await this.subscriptions.subscribe(userId, id);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @Limited('api')
  @ApiNoContentResponse({ description: 'not subscribed' })
  async unsubscribe(
    @CurrentUserId() userId: string,
    @Param('id', idParam) id: string,
  ) {
    await this.subscriptions.unsubscribe(userId, id);
  }
}
