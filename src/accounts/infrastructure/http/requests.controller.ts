import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
} from '@nestjs/common';
import {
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
import { PortalId } from '@app/kernel';
import { Limited } from '../../../access/contracts.js';
import { CurrentUserId } from '../../../identity/contracts.js';
import { PortalRequests } from '../../application/portal-requests.js';
import { addressRequest, externalId } from './requests.js';
import { RequestResponse } from './responses.js';

const portalParam = { schema: PortalId };
const courseParam = { schema: externalId };

// A signed-in user's courses asked for by their address, of a portal linked
// by requests (README, Requested courses): the user alone reads them.
// Nothing here says anything of other users, nor whether another asked for
// the same.
@ApiTags('portals')
@ApiBearerAuth()
@Controller('me/requests/:portal')
@ApiNotFoundResponse({
  description: 'the portal takes no requests, or none of yours',
})
export class RequestsController {
  constructor(private readonly requests: PortalRequests) {}

  @Get()
  @Limited('api')
  @ApiOkResponse({
    type: [RequestResponse],
    description: 'the courses you asked for, the first first',
  })
  list(
    @CurrentUserId() userId: string,
    @Param('portal', portalParam) portal: PortalId,
  ) {
    return this.requests.of(userId, portal);
  }

  @Post()
  @Limited('requests')
  @ApiCreatedResponse({
    type: RequestResponse,
    description:
      'asked for: read for you from now on, the first time within minutes; asked for again, it stays as it was',
  })
  @ApiUnprocessableEntityResponse({
    description:
      "the portal doesn't take the address (code ADDRESS_REFUSED, its message says why)",
  })
  @ApiConflictResponse({
    description: 'you asked for as many as one may (code TOO_MANY_REQUESTS)',
  })
  @ApiTooManyRequestsResponse({ description: '10 a minute' })
  ask(
    @CurrentUserId() userId: string,
    @Param('portal', portalParam) portal: PortalId,
    @Body({ schema: addressRequest }) { address }: { address: string },
  ) {
    return this.requests.ask(userId, portal, address);
  }

  @Delete(':externalId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @Limited('requests')
  @ApiNoContentResponse({
    description:
      "not yours now, whether you'd asked for it or not: it goes from what you read",
  })
  @ApiTooManyRequestsResponse({ description: '10 a minute' })
  async drop(
    @CurrentUserId() userId: string,
    @Param('portal', portalParam) portal: PortalId,
    @Param('externalId', courseParam) course: string,
  ) {
    await this.requests.drop(userId, portal, course);
  }
}
