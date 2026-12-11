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
} from '@nestjs/swagger';
import {
  ADMIN_ROLE,
  CurrentUserId,
  FreshSession,
  Roles,
} from '../../../identity/contracts.js';
import { Configure } from '../../application/configure.js';
import { Connections } from '../../application/connections.js';
import { Connectors } from '../../application/connectors.js';
import { ConnectorKeys } from '../../application/keys.js';
import { connectionView, kindView } from '../../application/views.js';
import { kindsFor } from '../../domain/connector.js';
import { ConfigureAnswers } from './connections.controller.js';
import {
  configureForGroupRequest,
  connectorParam,
  idParam,
  registerConnectorRequest,
} from './requests.js';
import {
  AdminConnectorResponse,
  ConfigureResponse,
  ConnectionResponse,
  ConnectorKeyResponse,
  IssuedKeyResponse,
  configureResponse,
} from './responses.js';

// Groups' connections, which only admins make (connectors-v3.md, §2): a
// wiki the operator connects for everyone. Configured again, removed and
// synced by the same routes as a user's own (me/connections), which let an
// admin at a group's.
@ApiTags('admin')
@ApiBearerAuth()
@Roles([ADMIN_ROLE])
@Controller('admin/connections')
export class AdminConnectionsController {
  constructor(
    private readonly connections: Connections,
    private readonly configuring: Configure,
  ) {}

  @Get()
  @ApiOkResponse({ type: [ConnectionResponse] })
  async list(): Promise<ConnectionResponse[]> {
    // a group's is never a perUser connector's (checkOwner)
    return (await this.connections.ofGroups()).map((c) =>
      connectionView(c, false),
    );
  }

  @Post('configure')
  @HttpCode(HttpStatus.OK)
  @FreshSession()
  @ConfigureAnswers()
  @ApiOkResponse({
    type: ConfigureResponse,
    description:
      "the next step of the form; or the group's connection, made (or, for the same account of the source, configured again)",
  })
  @ApiNotFoundResponse({
    description:
      'no such group, connector or kind (code NO_SUCH_GROUP, NO_SUCH_CONNECTOR, NO_SUCH_KIND)',
  })
  async configure(
    @CurrentUserId() actorId: string,
    @Body({ schema: configureForGroupRequest })
    {
      group,
      connector,
      kind,
      ...input
    }: ReturnType<typeof configureForGroupRequest.parse>,
  ): Promise<ConfigureResponse> {
    return configureResponse(
      await this.configuring.forGroup(actorId, group, connector, kind, input),
    );
  }
}

// The connectors there are, and operators' keys for the external ones
// (connectors-v3.md, §8): a key is shown once, as it's made.
@ApiTags('admin')
@ApiBearerAuth()
@Roles([ADMIN_ROLE])
@Controller('admin/connectors')
export class AdminConnectorsController {
  constructor(
    private readonly connectors: Connectors,
    private readonly keys: ConnectorKeys,
  ) {}

  @Get()
  @ApiOkResponse({ type: [AdminConnectorResponse] })
  async list(): Promise<AdminConnectorResponse[]> {
    return (await this.connectors.all()).map((connector) => ({
      id: connector.id,
      transport: connector.transport,
      trust: connector.trust,
      url: connector.url,
      described: connector.manifest !== null,
      groupKinds: kindsFor(connector, 'group').map(kindView),
    }));
  }

  @Post()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({
    description:
      'registered, trusted; it makes connections once it describes or announces itself',
  })
  @ApiConflictResponse({
    description: 'a connector of that name is there (code CONNECTOR_EXISTS)',
  })
  async register(
    @Body({ schema: registerConnectorRequest })
    { id, transport, url }: ReturnType<typeof registerConnectorRequest.parse>,
  ) {
    await this.connectors.register(id, transport, url);
  }

  @Get(':connector/keys')
  @ApiOkResponse({ type: [ConnectorKeyResponse] })
  @ApiNotFoundResponse({ description: 'no such connector' })
  async keysOf(
    @Param('connector', connectorParam) connector: string,
  ): Promise<ConnectorKeyResponse[]> {
    return (await this.keys.list(connector)).map(
      ({ id, createdAt, revokedAt }) => ({ id, createdAt, revokedAt }),
    );
  }

  @Post(':connector/keys')
  @FreshSession()
  @ApiCreatedResponse({ type: IssuedKeyResponse })
  @ApiNotFoundResponse({
    description: 'no external connector of that name: a built-in one has none',
  })
  issue(
    @Param('connector', connectorParam) connector: string,
  ): Promise<IssuedKeyResponse> {
    return this.keys.issue(connector);
  }

  @Delete(':connector/keys/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({ description: 'revoked: it opens nothing any more' })
  @ApiNotFoundResponse({ description: 'no such key not revoked yet' })
  async revoke(
    @Param('connector', connectorParam) connector: string,
    @Param('id', idParam) id: string,
  ) {
    await this.keys.revoke(connector, id);
  }
}
