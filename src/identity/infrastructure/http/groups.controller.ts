import {
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Put,
} from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import {
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiProperty,
  ApiTags,
} from '@nestjs/swagger';
import { StoredText } from '@app/kernel';
import { Roles } from '@thallesp/nestjs-better-auth';
import {
  AddMemberCommand,
  RemoveMemberCommand,
} from '../../application/commands.js';
import { ListGroupsQuery, type GroupDto } from '../../application/queries.js';
import { ADMIN_ROLE } from '../../domain/reader.js';

const id = { schema: StoredText.min(1) };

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

// Groups, as the seed declares them (connections:seed), and their manual
// members, whom admins add. The group of everyone is implicit: it is not
// listed, and has no members to add.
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
