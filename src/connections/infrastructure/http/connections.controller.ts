import {
  applyDecorators,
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
  ApiAcceptedResponse,
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { Limited } from '../../../platform/throttle/throttle.module.js';
import { CurrentUserId, FreshSession } from '../../../identity/contracts.js';
import { Configure } from '../../application/configure.js';
import { Connections } from '../../application/connections.js';
import { Connectors } from '../../application/connectors.js';
import {
  configureAgainRequest,
  configureRequest,
  idParam,
} from './requests.js';
import {
  ConfigureResponse,
  ConnectionResponse,
  ConnectorResponse,
  configureResponse,
  connectorResponse,
} from './responses.js';

// what a configure route may answer, besides its form or connection; a
// user's own may also be refused a perUser connector
export const ConfigureAnswers = (own = false) =>
  applyDecorators(
    ApiBadRequestResponse({
      description:
        'not answers the hub takes; or the connector settled what the hub cannot keep',
    }),
    ApiForbiddenResponse({
      description: 'sign in again: this needs a session signed in within a day',
    }),
    ApiConflictResponse({
      description:
        'the kind makes one connection per owner, or the connector one per user, and you have it: configure that one (code ONE_PER_OWNER); or the account of the source is connected already, as another kind (ACCOUNT_CONNECTED)',
    }),
    ApiUnprocessableEntityResponse({
      description:
        'the connector refused the answers; its words are the message, plain text (code CONFIGURE_REFUSED). Show them as text, never as markup' +
        (own
          ? "; or the connector makes its connection itself, on first use (your uploads'), and it isn't configured by hand (PER_USER_CONNECTOR)"
          : ''),
    }),
    ApiServiceUnavailableResponse({
      description:
        'the connector could not be asked (code CONNECTOR_UNAVAILABLE); try again later',
    }),
    ApiTooManyRequestsResponse({ description: '10 a minute' }),
  );

// The connectors a user may connect with as themselves
@ApiTags('connections')
@ApiBearerAuth()
@Controller('connectors')
export class ConnectorsController {
  constructor(private readonly connectors: Connectors) {}

  @Get()
  @Limited('api')
  @ApiOkResponse({
    type: [ConnectorResponse],
    description:
      "the connectors you may connect, each with the kinds of connection you may make and their first fields; one the hub connects for you on first use (your uploads') with none, for its name",
  })
  async list(@CurrentUserId() userId: string): Promise<ConnectorResponse[]> {
    return (await this.connectors.offered(userId, 'user')).map(
      connectorResponse,
    );
  }
}

// A signed-in user's own connections (connectors-v3.md, §2): configured
// step by step with the connector, changed and removed by their owner;
// their secrets never read back. A group's connection is an admin's
// (AdminConnectionsController); to anyone else it's no such connection.
@ApiTags('connections')
@ApiBearerAuth()
@Controller('me/connections')
export class ConnectionsController {
  constructor(
    private readonly connections: Connections,
    private readonly configuring: Configure,
  ) {}

  @Get()
  @Limited('api')
  @ApiOkResponse({ type: [ConnectionResponse] })
  async list(@CurrentUserId() userId: string): Promise<ConnectionResponse[]> {
    return this.connections.viewsOf(userId);
  }

  @Post('configure')
  @HttpCode(HttpStatus.OK)
  @FreshSession()
  @Limited('link')
  @ConfigureAnswers(true)
  @ApiOkResponse({
    type: ConfigureResponse,
    description:
      'the next step of the form, to answer with all the answers so far; or the connection, made (or, for the same account of the source, configured again)',
  })
  @ApiNotFoundResponse({
    description:
      'no such connector or kind (code NO_SUCH_CONNECTOR, NO_SUCH_KIND)',
  })
  async configure(
    @CurrentUserId() userId: string,
    @Body({ schema: configureRequest })
    { connector, kind, ...input }: ReturnType<typeof configureRequest.parse>,
  ): Promise<ConfigureResponse> {
    return configureResponse(
      await this.configuring.asUser(userId, connector, kind, input),
    );
  }

  @Post(':id/configure')
  @HttpCode(HttpStatus.OK)
  @FreshSession()
  @Limited('link')
  @ConfigureAnswers(true)
  @ApiOkResponse({
    type: ConfigureResponse,
    description:
      "the next step of the form; or the connection, configured again, active again. Another account of the source makes a new connection in this one's place",
  })
  @ApiNotFoundResponse({ description: 'no connection of yours of that id' })
  async configureAgain(
    @CurrentUserId() userId: string,
    @Param('id', idParam) id: string,
    @Body({ schema: configureAgainRequest })
    input: ReturnType<typeof configureAgainRequest.parse>,
  ): Promise<ConfigureResponse> {
    return configureResponse(await this.configuring.again(userId, id, input));
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @Limited('api')
  @ApiNoContentResponse({
    description: 'gone, with its secrets and all that was read through it',
  })
  @ApiNotFoundResponse({ description: 'no connection of yours of that id' })
  async remove(
    @CurrentUserId() userId: string,
    @Param('id', idParam) id: string,
  ) {
    await this.connections.remove(userId, id);
  }

  @Post(':id/sync')
  @HttpCode(HttpStatus.ACCEPTED)
  @Limited('link')
  @ApiAcceptedResponse({ description: 'a run of it is asked for' })
  @ApiNotFoundResponse({ description: 'no connection of yours of that id' })
  @ApiUnprocessableEntityResponse({
    description:
      "the connector makes its connection itself (your uploads'), and its runs are its writes: it isn't read now (code PER_USER_CONNECTOR)",
  })
  async sync(
    @CurrentUserId() userId: string,
    @Param('id', idParam) id: string,
  ) {
    await this.connections.requestRun(userId, id);
  }
}
