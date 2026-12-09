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
  Query,
} from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiProperty,
  ApiTags,
} from '@nestjs/swagger';
import { StoredText } from '@app/kernel';
import { Roles } from '@thallesp/nestjs-better-auth';
import { z } from 'zod';
import {
  AddMemberCommand,
  CreateGroupCommand,
  DeleteGroupCommand,
  RemoveMemberCommand,
  UpdateGroupCommand,
} from '../../application/commands.js';
import {
  ListGroupMembersQuery,
  ListGroupsQuery,
  type GroupDto,
  type GroupMemberDto,
} from '../../application/queries.js';
import { ADMIN_ROLE } from '../../domain/reader.js';

const id = { schema: StoredText.min(1) };

const slug = StoredText.trim()
  .min(1)
  .max(64)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'lower case words joined by dashes');
const name = StoredText.trim().min(1).max(200);
// each one is checked (and made lower case) by the domain
const emailDomains = z.array(StoredText.max(253)).max(50);

const createSchema = z.object({
  slug,
  name,
  emailDomains: emailDomains.default([]),
});
const updateSchema = z
  .object({ name: name.optional(), emailDomains: emailDomains.optional() })
  .refine((v) => v.name !== undefined || v.emailDomains !== undefined, {
    message: 'name or emailDomains',
  });
const membersPageSchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

class GroupResponse implements GroupDto {
  @ApiProperty() id!: string;
  @ApiProperty() slug!: string;
  @ApiProperty() name!: string;
  @ApiProperty({
    type: [String],
    description:
      'a verified email on one of these domains, exactly, makes a user a member',
  })
  emailDomains!: string[];
}

class GroupMemberResponse implements GroupMemberDto {
  @ApiProperty() userId!: string;
  @ApiProperty() name!: string;
  @ApiProperty() email!: string;
  @ApiProperty({
    enum: ['manual', 'rule'],
    description: 'put there by an admin, or taken by the email rule',
  })
  source!: 'manual' | 'rule';
}

class CreatedGroupResponse {
  @ApiProperty() id!: string;
}

// Groups and who is in them, set by admins. The group of everyone is
// implicit: it is not listed, and has no members to add.
@ApiTags('admin')
@ApiBearerAuth()
@ApiForbiddenResponse({ description: 'for admins only' })
@Roles([ADMIN_ROLE])
@Controller('admin/groups')
export class GroupsController {
  constructor(
    private readonly commands: CommandBus,
    private readonly queries: QueryBus,
  ) {}

  @Get()
  @ApiOkResponse({ type: [GroupResponse], description: 'by name' })
  list(): Promise<GroupResponse[]> {
    return this.queries.execute(new ListGroupsQuery());
  }

  @Post()
  @ApiCreatedResponse({ type: CreatedGroupResponse })
  @ApiConflictResponse({ description: 'GROUP_SLUG_TAKEN' })
  create(
    @Body({ schema: createSchema }) body: z.output<typeof createSchema>,
  ): Promise<CreatedGroupResponse> {
    return this.commands.execute(new CreateGroupCommand(body));
  }

  @Patch(':groupId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({
    description:
      'the name and the domains are replaced; a member the rule takes or no longer takes counts from the next request',
  })
  @ApiNotFoundResponse({ description: 'no such group' })
  async update(
    @Param('groupId', id) groupId: string,
    @Body({ schema: updateSchema }) body: z.output<typeof updateSchema>,
  ) {
    await this.commands.execute(new UpdateGroupCommand(groupId, body));
  }

  @Delete(':groupId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({ description: 'the group and its members are gone' })
  @ApiNotFoundResponse({ description: 'no such group' })
  async remove(@Param('groupId', id) groupId: string) {
    await this.commands.execute(new DeleteGroupCommand(groupId));
  }

  @Get(':groupId/members')
  @ApiOkResponse({
    type: [GroupMemberResponse],
    description: 'a page by email: manual members and those the rule takes',
  })
  @ApiNotFoundResponse({ description: 'no such group' })
  members(
    @Param('groupId', id) groupId: string,
    @Query({ schema: membersPageSchema })
    { limit, offset }: z.output<typeof membersPageSchema>,
  ): Promise<GroupMemberResponse[]> {
    return this.queries.execute(
      new ListGroupMembersQuery(groupId, limit, offset),
    );
  }

  @Put(':groupId/members/:userId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({ description: 'the user is in the group from now' })
  @ApiNotFoundResponse({ description: 'no such group or user' })
  async add(
    @Param('groupId', id) groupId: string,
    @Param('userId', id) userId: string,
  ) {
    await this.commands.execute(new AddMemberCommand(groupId, userId));
  }

  @Delete(':groupId/members/:userId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({
    description:
      'the user is out of the group from now, unless the rule takes them',
  })
  @ApiNotFoundResponse({ description: 'no such group or user' })
  async removeMember(
    @Param('groupId', id) groupId: string,
    @Param('userId', id) userId: string,
  ) {
    await this.commands.execute(new RemoveMemberCommand(groupId, userId));
  }
}
