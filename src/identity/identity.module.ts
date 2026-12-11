import type { ClientMetadataResourceFetch } from '@better-auth/oauth-provider';
import { Module } from '@nestjs/common';
import { ConfigModule, type ConfigType } from '@nestjs/config';
import { CommandBus, EventBus } from '@nestjs/cqrs';
import { AuthModule } from '@thallesp/nestjs-better-auth';
import { PrismaService } from '../platform/database/prisma.service.js';
import { AuthenticateAgent } from './application/authenticate-agent.js';
import { UserStandingChangedCommand } from './application/commands.js';
import {
  GrantCourseAccessHandler,
  RevokeCourseAccessHandler,
} from './application/course-access.handlers.js';
import {
  AddMemberHandler,
  CreateGroupHandler,
  DeleteGroupHandler,
  GroupEpochHandler,
  UserStandingChangedHandler,
  GroupsOfUserHandler,
  ListGroupMembersHandler,
  ListGroupsHandler,
  MembershipChanges,
  OwnGroupsHandler,
  RemoveMemberHandler,
  UpdateGroupHandler,
} from './application/group.handlers.js';
import {
  AddEmailHandler,
  ListEmailsHandler,
  RemoveEmailHandler,
  VerifyEmailHandler,
} from './application/email.handlers.js';
import { IsAdminHandler } from './application/is-admin.handler.js';
import { StandingHandler } from './application/standing.handler.js';
import { AccessTokens } from './domain/access-tokens.js';
import { ApiKeys } from './domain/api-keys.js';
import { CourseAccessRepository } from './domain/course-access.js';
import { UserDeletedEvent } from './domain/events.js';
import {
  AddressLimits,
  CodeHasher,
  UserEmailRepository,
} from './domain/emails.js';
import { GroupEpoch, GroupRepository } from './domain/groups.js';
import { Mailer } from './domain/mailer.js';
import { ReaderRepository } from './domain/reader.js';
import { identityConfig } from './identity.config.js';
import { createAuth } from './infrastructure/better-auth.js';
import { BetterAuthAccessTokens } from './infrastructure/better-auth-access-tokens.js';
import { BetterAuthApiKeys } from './infrastructure/better-auth-api-keys.js';
import {
  CLIENT_METADATA_FETCH,
  ClientMetadataModule,
} from './infrastructure/client-metadata.module.js';
import { WellKnownController } from './infrastructure/http/well-known.controller.js';
import { MailModule } from './infrastructure/mail.module.js';
import {
  HubPages,
  McpResource,
  mcpSettings,
  TrustedOrigins,
} from './infrastructure/mcp-settings.js';
import {
  CountCourseReadersHandler,
  ListCourseReadersHandler,
} from './infrastructure/course-readers.read.js';
import { PrismaCourseAccessRepository } from './infrastructure/prisma-course-access.repository.js';
import { PrismaGroupRepository } from './infrastructure/prisma-group.repository.js';
import { RedisGroupEpoch } from './infrastructure/redis-group-epoch.js';
import { GroupsController } from './infrastructure/http/groups.controller.js';
import { PrismaReaderRepository } from './infrastructure/prisma-reader.repository.js';
import { HmacCodeHasher } from './infrastructure/hmac-code-hasher.js';
import { RedisAddressLimits } from './infrastructure/redis-address-limits.js';
import { PrismaUserEmailRepository } from './infrastructure/prisma-user-email.repository.js';
import {
  OwnEmailsController,
  OwnGroupsController,
} from './infrastructure/http/own-emails.controller.js';
import { SignInMethodsController } from './infrastructure/http/sign-in-methods.controller.js';

// Users, sign-in and who may read what. Better Auth serves /api/auth/* and
// guards every HTTP route; a route that needs no user says @AllowAnonymous().
// It is the OAuth authorization server for MCP clients too, its discovery
// documents under /.well-known.
// Uses no other module: courses are catalog's, known here by id only (access
// checks a course exists before it grants it), and a user's delete goes out
// as an event to whichever keeps something of them (accounts).
@Module({
  imports: [
    AuthModule.forRootAsync({
      imports: [
        MailModule,
        ClientMetadataModule,
        ConfigModule.forFeature(identityConfig),
      ],
      inject: [
        PrismaService,
        identityConfig.KEY,
        Mailer,
        CLIENT_METADATA_FETCH,
        EventBus,
        CommandBus,
      ],
      useFactory: (
        prisma: PrismaService,
        config: ConfigType<typeof identityConfig>,
        mailer: Mailer,
        fetchClientMetadata: ClientMetadataResourceFetch,
        events: EventBus,
        commands: CommandBus,
      ) => ({
        auth: createAuth({
          prisma,
          mailer,
          secret: config.secret,
          baseURL: config.baseURL,
          trustedOrigins: config.trustedOrigins,
          clientIpHeaders: config.clientIpHeaders,
          google: config.google,
          fetchClientMetadata,
          onUserDeleted: (userId) =>
            events.publish(new UserDeletedEvent(userId)),
          onUserStandingChanged: (userId) =>
            commands.execute(new UserStandingChangedCommand(userId)),
        }),
        // the hub's own routes take JSON only, which no form on another
        // site can send with the user's cookie (Better Auth checks Origin)
        bodyParser: { urlencoded: { enabled: false } },
      }),
    }),
    ConfigModule.forFeature(identityConfig),
    // the school emails' codes
    MailModule,
  ],
  controllers: [
    SignInMethodsController,
    WellKnownController,
    GroupsController,
    OwnEmailsController,
    OwnGroupsController,
  ],
  providers: [
    GrantCourseAccessHandler,
    RevokeCourseAccessHandler,
    StandingHandler,
    MembershipChanges,
    CreateGroupHandler,
    UpdateGroupHandler,
    DeleteGroupHandler,
    AddMemberHandler,
    RemoveMemberHandler,
    GroupsOfUserHandler,
    UserStandingChangedHandler,
    GroupEpochHandler,
    ListGroupsHandler,
    ListGroupMembersHandler,
    OwnGroupsHandler,
    AddEmailHandler,
    VerifyEmailHandler,
    RemoveEmailHandler,
    ListEmailsHandler,
    IsAdminHandler,
    CountCourseReadersHandler,
    ListCourseReadersHandler,
    AuthenticateAgent,
    ...mcpSettings,
    { provide: ApiKeys, useClass: BetterAuthApiKeys },
    { provide: AccessTokens, useClass: BetterAuthAccessTokens },
    { provide: ReaderRepository, useClass: PrismaReaderRepository },
    { provide: GroupRepository, useClass: PrismaGroupRepository },
    { provide: GroupEpoch, useClass: RedisGroupEpoch },
    { provide: UserEmailRepository, useClass: PrismaUserEmailRepository },
    { provide: AddressLimits, useClass: RedisAddressLimits },
    { provide: CodeHasher, useClass: HmacCodeHasher },
    { provide: CourseAccessRepository, useClass: PrismaCourseAccessRepository },
  ],
  // for AgentGuard and AgentChallengeFilter, wherever a route says
  // @McpAuth(), for MCP's Origin check, and for the pages its tools name
  exports: [AuthenticateAgent, McpResource, TrustedOrigins, HubPages],
})
export class IdentityModule {}
