import { Controller, Get, Param, Query } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiProperty,
  ApiTags,
} from '@nestjs/swagger';
import { z } from 'zod';
import { Limited } from '../../../platform/throttle/throttle.module.js';
import {
  ADMIN_ROLE,
  CurrentUserId,
  Roles,
} from '../../../identity/contracts.js';
import { RunViews } from '../../application/history.js';
import type { RunView } from '../../application/run-types.js';
import type { RunFailCode, RunStatus, RunTrigger } from '../../domain/run.js';

const STATUSES = [
  'queued',
  'running',
  'succeeded',
  'partial',
  'failed',
  'cancelled',
] as const satisfies readonly RunStatus[];

const idParam = { schema: z.uuid() };

const historyQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(10),
});

const adminQuery = z.object({
  connectionId: z.uuid().optional(),
  status: z.enum(STATUSES).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

// A run as its history shows it (connectors-v3.md, §8): what asked for it,
// how it went and how far, counted by the hub. A personal connector's
// message is plain text: show it as text, never as markup.
export class RunResponse implements RunView {
  @ApiProperty() id!: string;
  @ApiProperty() connectionId!: string;
  @ApiProperty({
    enum: ['schedule', 'manual', 'connector', 'configure', 'user'],
  })
  trigger!: RunTrigger;
  @ApiProperty({ enum: STATUSES }) status!: RunStatus;
  @ApiProperty({ description: 'how many times it was taken' })
  attempt!: number;
  @ApiProperty() createdAt!: Date;
  @ApiProperty({ type: Date, nullable: true }) startedAt!: Date | null;
  @ApiProperty({ type: Date, nullable: true }) finishedAt!: Date | null;
  @ApiProperty({ description: 'things the run sent' }) upserts!: number;
  @ApiProperty({ description: 'contents the run uploaded' }) blobs!: number;
  @ApiProperty({ description: 'the bytes of those' }) bytes!: number;
  @ApiProperty({
    type: Number,
    nullable: true,
    description: "the connector's estimate of things to send",
  })
  expected!: number | null;
  @ApiProperty({
    enum: ['auth', 'not_found', 'forbidden', 'rate_limited', 'down'],
    nullable: true,
    description:
      'what the source said, last: auth means connect it again (configure)',
  })
  failCode!: RunFailCode | null;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'the key it was said of; none for the whole connection',
  })
  failScope!: string | null;
  @ApiProperty({ type: String, nullable: true, description: 'plain text' })
  failMessage!: string | null;
  @ApiProperty({
    type: Date,
    nullable: true,
    description: 'the next run starts no sooner',
  })
  retryAfter!: Date | null;
}

// The runs of a connection the user reads through: its own, or a group's
// they're in. Its status is its last run's
@ApiTags('connections')
@ApiBearerAuth()
@Controller('me/connections')
export class RunsController {
  constructor(private readonly views: RunViews) {}

  @Get(':id/runs')
  @Limited('api')
  @ApiOkResponse({ type: [RunResponse], description: 'newest first' })
  @ApiNotFoundResponse({ description: 'no connection you read through' })
  ofConnection(
    @CurrentUserId() userId: string,
    @Param('id', idParam) id: string,
    @Query({ schema: historyQuery })
    { limit }: z.output<typeof historyQuery>,
  ): Promise<RunResponse[]> {
    return this.views.ofConnection(userId, id, limit);
  }
}

// every run, for an admin
@ApiTags('admin')
@ApiBearerAuth()
@Roles([ADMIN_ROLE])
@Controller('admin/runs')
export class AdminRunsController {
  constructor(private readonly views: RunViews) {}

  @Get()
  @ApiOkResponse({ type: [RunResponse], description: 'newest first' })
  list(
    @Query({ schema: adminQuery }) filter: z.output<typeof adminQuery>,
  ): Promise<RunResponse[]> {
    return this.views.all(filter);
  }
}
