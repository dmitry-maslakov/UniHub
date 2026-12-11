import {
  applyDecorators,
  Module,
  UnauthorizedException,
  UseGuards,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  ThrottlerGuard,
  ThrottlerModule,
  type ThrottlerModuleOptions,
} from '@nestjs/throttler';

// The named limits every module's routes take, per user (@Limited): each
// module counts its own routes against one of them, and a module's own
// transport (access's MCP tools) shares a count through LimitOf.

// calls a minute per user, by limit
const LIMITS = {
  // REST, per signed-in user
  api: 1200,
  // MCP, per user, however many keys they make
  mcp: 600,
  // REST and MCP together, per user: a search costs far more than a read.
  // 20 keep the reranker busy about half a minute on 6 arm cores, but the
  // whole minute at its 20 candidates on amd64 (README, Deploying search):
  // the others' searches meanwhile keep the index's order
  search: 20,
  // setting a portal token, per user (accounts): each one asks the portal
  // whose it is, so the hub mustn't become a way to try tokens out
  link: 10,
  // setting a course's mode or taking it back, per user (access): each one
  // reads the user's courses and writes
  courses: 30,
  // asking for a course by its address, or dropping one, per user
  // (accounts): each one starts a run of the user's account, a clone of
  // every repository it asked for that changed
  requests: 10,
  // a file shown as a picture, per user, REST and MCP together: each one renders an image or
  // a PDF page, a PDF in a thread of its own
  views: 60,
  // asking for a zip of several files, per user: each one checks every
  // item (the zip is fetched under `zips`)
  downloads: 10,
  // fetching a zip asked for, per user: each fetch checks every item again
  // and reads the files off the disk, but a browser may retry one
  zips: 30,
  // a post's text, per user: HTML is read in a worker thread each
  text: 60,
  // an upload begun, a folder made, renamed, moved or removed, per user:
  // each is a run of their uploads connection (the parts of an upload
  // count under `api`)
  uploads: 120,
  // adding a school email or entering its code, per user (identity): each
  // add mails someone, and a code takes five tries before it's dead
  emails: 10,
};
export type Limit = keyof typeof LIMITS;

export const LimitOf = Reflector.createDecorator<Limit>();

// A route counted against one named limit. ThrottlerGuard runs every named
// limit, so each one skips the routes that aren't its own. The count is per
// user, so the guard that finds the user must run first: on REST routes it's
// the global session guard; on MCP, McpAuth applies this after its own.
// On a route or its controller, not both: the guard would count it twice.
export const Limited = (name: Limit) =>
  applyDecorators(LimitOf(name), UseGuards(ThrottlerGuard));

// In one instance's memory: there is one.
export const throttlerOptions = (
  reflector: Reflector,
): ThrottlerModuleOptions => ({
  throttlers: Object.entries(LIMITS).map(([name, limit]) => ({
    name,
    limit,
    ttl: 60_000,
    skipIf: (ctx: ExecutionContext) =>
      reflector.getAllAndOverride(LimitOf, [
        ctx.getHandler(),
        ctx.getClass(),
      ]) !== name,
  })),
  // never per address (see CLAUDE.md): a limited route without a user is a
  // 401, not a count by address. The user is the one the auth guard put on
  // the request (a session's or an API key's): this mirrors identity's
  // userIdOf (current-user-id.ts), which the platform can't import
  getTracker: (req: { user?: { id?: string } | null }) => {
    const id = req.user?.id;
    if (!id) throw new UnauthorizedException();
    return id;
  },
  // one budget per user across all of a limit's routes
  generateKey: (_, tracker, name) => `${name}-${tracker}`,
});

// the named limits, for the routes of every module
@Module({
  imports: [
    ThrottlerModule.forRootAsync({
      inject: [Reflector],
      useFactory: throttlerOptions,
    }),
  ],
})
export class ThrottleModule {}
