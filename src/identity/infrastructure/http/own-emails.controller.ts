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
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiProperty,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import { StoredText } from '@app/kernel';
import { z } from 'zod';
import { Limited } from '../../../platform/throttle/throttle.module.js';
import {
  AddEmailCommand,
  RemoveEmailCommand,
  VerifyEmailCommand,
  type EmailDto,
} from '../../application/commands.js';
import {
  ListEmailsQuery,
  OwnGroupsQuery,
  type OwnGroupDto,
} from '../../application/queries.js';
import { CurrentUserId } from './current-user-id.js';

const email = StoredText.trim().max(254).pipe(z.email());
const addSchema = z.object({ email });
const verifySchema = z.object({
  email,
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, 'six digits'),
});

class EmailResponse implements EmailDto {
  @ApiProperty() email!: string;
  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description: 'null while it waits for its code',
  })
  verifiedAt!: Date | null;
  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description: 'until when the code sent holds; null when none does',
  })
  codeExpiresAt!: Date | null;
}

class OwnGroupResponse implements OwnGroupDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty({
    type: [String],
    description:
      'a verified email on one of these, exactly, the primary or a school one, makes a user a member',
  })
  emailDomains!: string[];
  @ApiProperty({ description: 'you are in it now' })
  member!: boolean;
}

// A user's school emails: addresses besides the one they sign in with,
// each proven theirs by a code sent to it, whose domains count for the
// groups that take members by email (README, Users).
@ApiTags('account')
@ApiBearerAuth()
@Controller('me/emails')
export class OwnEmailsController {
  constructor(
    private readonly commands: CommandBus,
    private readonly queries: QueryBus,
  ) {}

  @Get()
  @Limited('api')
  @ApiOkResponse({
    type: [EmailResponse],
    description: 'waiting for their code and verified, oldest first',
  })
  list(@CurrentUserId() userId: string): Promise<EmailResponse[]> {
    return this.queries.execute(new ListEmailsQuery(userId));
  }

  @Post()
  @Limited('emails')
  @ApiCreatedResponse({
    type: EmailResponse,
    description:
      'a 6-digit code is mailed to the address, for 10 minutes; added again, a new one replaces it',
  })
  @ApiConflictResponse({
    description:
      'EMAIL_IS_PRIMARY (yours), EMAIL_ALREADY_ADDED, TOO_MANY_EMAILS (5), CODE_SENT_RECENTLY (one a minute to an address, whoever asks), TOO_MANY_CODES (5 a day to an address). Whose an address is, is told only when its code is entered',
  })
  @ApiTooManyRequestsResponse({ description: '10 a minute, with verify' })
  add(
    @CurrentUserId() userId: string,
    @Body({ schema: addSchema }) body: z.output<typeof addSchema>,
  ): Promise<EmailResponse> {
    return this.commands.execute(new AddEmailCommand(userId, body.email));
  }

  @Post('verify')
  @HttpCode(HttpStatus.OK)
  @Limited('emails')
  @ApiOkResponse({
    type: EmailResponse,
    description: 'verified: it counts for your groups from now',
  })
  @ApiBadRequestResponse({
    description:
      'CODE_WRONG (a try spent; `attemptsLeft` in the body), CODE_EXPIRED (expired, 5 tries spent, or 10 wrong tries of the address today: add it again)',
  })
  @ApiNotFoundResponse({ description: 'no such email of yours' })
  @ApiConflictResponse({
    description:
      "EMAIL_TAKEN (another account's verified email), EMAIL_IS_PRIMARY, EMAIL_ALREADY_ADDED",
  })
  @ApiTooManyRequestsResponse({ description: '10 a minute, with add' })
  verify(
    @CurrentUserId() userId: string,
    @Body({ schema: verifySchema }) body: z.output<typeof verifySchema>,
  ): Promise<EmailResponse> {
    return this.commands.execute(
      new VerifyEmailCommand(userId, body.email, body.code),
    );
  }

  @Delete(':email')
  @HttpCode(HttpStatus.NO_CONTENT)
  @Limited('api')
  @ApiNoContentResponse({
    description: 'removed: it counts for your groups no longer',
  })
  @ApiNotFoundResponse({ description: 'no such email of yours' })
  async remove(
    @CurrentUserId() userId: string,
    @Param('email', { schema: email }) address: string,
  ) {
    await this.commands.execute(new RemoveEmailCommand(userId, address));
  }
}

// The groups that concern the user: the ones they're in, or for someone in
// none the ones that take members by email, for the web app to say which
// school email would put them in one
@ApiTags('account')
@ApiBearerAuth()
@Controller('me/groups')
export class OwnGroupsController {
  constructor(private readonly queries: QueryBus) {}

  @Get()
  @Limited('api')
  @ApiOkResponse({
    type: [OwnGroupResponse],
    description:
      'by name: the groups you are in; when you are in none, those that take members by email; `all` is none of them',
  })
  list(@CurrentUserId() userId: string): Promise<OwnGroupResponse[]> {
    return this.queries.execute(new OwnGroupsQuery(userId));
  }
}
