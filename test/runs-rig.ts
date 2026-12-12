import { randomUUID } from 'node:crypto';
import type { ModuleMetadata, Provider } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Outbox } from '@nestjs/outbox';
import { Test, type TestingModule } from '@nestjs/testing';
import { Delivery, RunInitiator, type Manifest } from '@app/connector-kit';
import type { ConnectsSource } from '@app/plugin-sdk';
import { RunWriter, type RunCtx } from '../src/catalog/contracts.js';
import { catalogConfig } from '../src/catalog/catalog.config.js';
import {
  ConnectionFacts,
  RunLog,
} from '../src/catalog/infrastructure/run-facts.js';
import { RunStore } from '../src/catalog/infrastructure/run.store.js';
import { DatabaseModule } from '../src/platform/database/database.module.js';
import { PrismaService } from '../src/platform/database/prisma.service.js';
import { Executor } from '../src/runs/application/executor.js';
import { RunViews } from '../src/runs/application/history.js';
import { RunSessions } from '../src/runs/application/run-sessions.js';
import type { RunConnection } from '../src/connections/contracts.js';
import type { RunJob } from '../src/runs/application/run-types.js';
import { Runs } from '../src/runs/application/runs.js';
import { UserRuns } from '../src/runs/application/user-runs.js';
import type { RunStatus } from '../src/runs/domain/run.js';
import type { Runner } from '../src/runs/domain/runner.js';
import { RunQueue } from '../src/runs/infrastructure/bullmq/run-queue.js';
import { RunConnections } from '../src/runs/infrastructure/run-connections.js';
import { BuiltinRunners } from '../src/runs/infrastructure/in-process/builtin-runners.js';
import { RunMetrics } from '../src/runs/infrastructure/run-metrics.js';
import {
  RunHistory,
  RunRepository,
} from '../src/runs/infrastructure/run.repository.js';
import { OpenedLeases } from '../src/runs/infrastructure/opened-leases.js';
import { runsConfig, runsSettings } from '../src/runs/runs.config.js';
import { BlobStore } from '../src/storage/contracts.js';
import { InMemoryBlobs } from './in-memory-blobs.js';

// Runs' use cases on the test Postgres, their runs in the Run table, with
// stand-ins for what isn't the database: the queue (BullMQ), the leases of
// opened runs (Redis), connections (asked over the bus), the metrics and,
// unless a spec takes the real one, the run writer.

export const runner = (
  id: string,
  transport: Runner['transport'] = 'grpc',
  initiator = RunInitiator.HUB,
): Runner => ({
  id,
  transport,
  trusted: true,
  manifest: {
    connector: id,
    initiator,
    delivery: Delivery.PULL,
    topType: 'course',
  } as Manifest,
});

// each connector's jobs, waiting or with a worker
export class FakeQueue implements Pick<RunQueue, 'add' | 'gone'> {
  readonly waiting = new Map<string, (RunJob & { delayMs: number })[]>();
  readonly active = new Set<string>();

  async add(connectorId: string, job: RunJob, delayMs: number) {
    const jobs = this.waiting.get(connectorId) ?? [];
    if (!jobs.some((j) => j.runId === job.runId) && !this.active.has(job.runId))
      jobs.push({ ...job, delayMs });
    this.waiting.set(connectorId, jobs);
  }

  // a worker takes the next job of the connector's queue
  next(connectorId: string): RunJob | undefined {
    const job = this.waiting.get(connectorId)?.shift();
    if (job) this.active.add(job.runId);
    return job;
  }

  async gone(connectorId: string, jobId: string) {
    return (
      !this.active.has(jobId) &&
      !this.waiting.get(connectorId)?.some((j) => j.runId === jobId)
    );
  }

  // Redis lost the job, or the queue failed it
  lose(jobId: string) {
    this.active.delete(jobId);
    for (const jobs of this.waiting.values()) {
      const at = jobs.findIndex((j) => j.runId === jobId);
      if (at >= 0) jobs.splice(at, 1);
    }
  }
}

// leases as Redis keeps them, on a clock the spec moves
export class FakeLeases implements Pick<
  OpenedLeases,
  'hold' | 'renew' | 'held' | 'release'
> {
  readonly expiry = new Map<string, number>();
  now = 0;

  constructor(readonly leaseMs = 600_000) {}

  advance(ms: number) {
    this.now += ms;
    for (const [id, at] of this.expiry)
      if (at <= this.now) this.expiry.delete(id);
  }

  async hold(runId: string) {
    this.expiry.set(runId, this.now + this.leaseMs);
  }

  async renew(runId: string) {
    if (!this.expiry.has(runId)) return false;
    this.expiry.set(runId, this.now + this.leaseMs);
    return true;
  }

  async held(runId: string) {
    return this.expiry.has(runId);
  }

  async release(runId: string) {
    this.expiry.delete(runId);
  }
}

export class FakeConnections implements Pick<
  RunConnections,
  'runners' | 'runner' | 'connection' | 'connectionsOf' | 'readableBy'
> {
  readonly connections = new Map<string, RunConnection>();
  readonly runnersById = new Map<string, Runner>();
  readers: Record<string, string[]> = {};

  async runners() {
    return [...this.runnersById.values()];
  }

  async runner(id: string) {
    return this.runnersById.get(id) ?? null;
  }

  async connection(id: string) {
    return this.connections.get(id) ?? null;
  }

  async connectionsOf(connectorId: string) {
    return [...this.connections.values()]
      .filter((c) => c.connectorId === connectorId)
      .map(({ id, kind, settings, status }) => ({
        id,
        kind,
        settings,
        status,
      }));
  }

  async readableBy(userId: string) {
    return this.readers[userId] ?? [];
  }
}

export class FakeMetrics implements Pick<RunMetrics, 'ended'> {
  readonly ended_: [string, RunStatus][] = [];

  ended(connectorId: string, status: RunStatus) {
    this.ended_.push([connectorId, status]);
  }
}

// the run writer's calls, by name, with the ctx each wrote as; finish
// answers as the writer does
export function fakeWriter() {
  const calls: { name: string; ctx: RunCtx; args: unknown[] }[] = [];
  const record =
    (name: string, answer: (...args: any[]) => unknown = () => undefined) =>
    async (ctx: RunCtx, ...args: unknown[]) => {
      calls.push({ name, ctx, args });
      return answer(...args);
    };
  return {
    calls,
    upsert: record('upsert'),
    remove: record('remove'),
    complete: record('complete'),
    have: record('have', (ids: string[]) =>
      ids.map((contentId) => ({ contentId, state: 'missing' })),
    ),
    putBlob: record('putBlob', () => ({ hash: 'abc', stored: true })),
    haveSet: record('haveSet', () => 'unknown'),
    useSet: record('useSet'),
    fail: record('fail'),
    finish: record('finish', (input: { partial?: boolean }) => ({
      partial: input.partial ?? false,
    })),
  } satisfies Record<keyof RunWriter, unknown> & { calls: unknown };
}

export interface RigOptions {
  env?: Record<string, string>;
  runners?: Runner[];
  // the built-in connectors found in process
  builtin?: Record<string, ConnectsSource>;
  // the real RunWriter on the database, not a recorder of its calls
  realWriter?: boolean;
  maxBytes?: number;
  leaseMs?: number;
  // more of the app around them, served as an app
  imports?: ModuleMetadata['imports'];
  providers?: Provider[];
}

export async function runsRig(options: RigOptions = {}) {
  const queue = new FakeQueue();
  const leases = new FakeLeases(options.leaseMs);
  const ports = new FakeConnections();
  for (const r of options.runners ?? []) ports.runnersById.set(r.id, r);
  const metrics = new FakeMetrics();
  const recorded = fakeWriter();
  const blobs = new InMemoryBlobs({ maxBytes: options.maxBytes ?? 4096 });
  const builtin = options.builtin ?? {};
  const module: TestingModule = await Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({ isGlobal: true }),
      DatabaseModule,
      ...(options.imports ?? []),
    ],
    providers: [
      Runs,
      RunSessions,
      UserRuns,
      Executor,
      RunViews,
      RunRepository,
      RunHistory,
      { provide: RunQueue, useValue: queue },
      { provide: OpenedLeases, useValue: leases },
      { provide: RunConnections, useValue: ports },
      { provide: RunMetrics, useValue: metrics },
      {
        provide: BuiltinRunners,
        useValue: {
          names: () => Object.keys(builtin),
          find: (name: string) => builtin[name] ?? null,
        } satisfies Pick<BuiltinRunners, 'names' | 'find'>,
      },
      {
        provide: runsConfig.KEY,
        useValue: runsSettings.parse(options.env ?? {}),
      },
      ...(options.realWriter
        ? [
            RunWriter,
            RunStore,
            ConnectionFacts,
            RunLog,
            { provide: Outbox, useValue: { add: vi.fn() } },
            { provide: BlobStore, useValue: blobs },
            {
              provide: catalogConfig.KEY,
              useValue: { personalMaxItems: 5, personalMaxBytes: 100 },
            },
          ]
        : [{ provide: RunWriter, useValue: recorded }]),
      ...(options.providers ?? []),
    ],
  }).compile();
  const app = module.createNestApplication();
  await app.init();
  const db = module.get(PrismaService);

  return {
    module,
    app,
    db,
    queue,
    leases,
    ports,
    metrics,
    blobs,
    writer: recorded,
    runs: module.get(Runs),
    sessions: module.get(RunSessions),
    users: module.get(UserRuns),
    executor: module.get(Executor),
    views: module.get(RunViews),

    // a connection of the connector, as a row and as connections answers
    // it; its id
    async connect(
      connectorId: string,
      more: Partial<RunConnection> = {},
    ): Promise<string> {
      const id = randomUUID();
      const space =
        more.space ?? (more.trusted === false ? `p:${id}` : connectorId);
      await db.connector.upsert({
        where: { id: connectorId },
        create: { id: connectorId, transport: 'builtin', trust: 'trusted' },
        update: {},
      });
      await db.connection.create({
        data: {
          id,
          connectorId,
          kind: 'site',
          ownerType: 'group',
          ownerId: 'all',
          label: `runs spec ${id}`,
          space,
          state: (more.state ?? undefined) as never,
        },
      });
      ports.connections.set(id, {
        id,
        connectorId,
        kind: 'site',
        trusted: true,
        ownerType: 'group',
        status: 'active',
        expiresAt: null,
        settings: { site: `https://${id}.example.edu` },
        secrets: { token: `secret-${id}` },
        state: {},
        ...more,
        space,
      });
      return id;
    },

    // a run as its row has it
    row: (id: string) => db.run.findUniqueOrThrow({ where: { id } }),
  };
}

export type RunsRig = Awaited<ReturnType<typeof runsRig>>;
