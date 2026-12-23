import {
  applyDecorators,
  Injectable,
  UnauthorizedException,
  UseFilters,
  UseGuards,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { AllowAnonymous } from '@thallesp/nestjs-better-auth';
import type { Request } from 'express';
import { AuthenticateAgent } from '../../application/authenticate-agent.js';
import { McpResource } from '../mcp-settings.js';
import {
  AgentChallengeFilter,
  InsufficientScopeException,
} from './agent-challenge.filter.js';

type AgentRequest = Request & { user?: { id: string } | null };

// Needs an OAuth access token for /api/mcp (Authorization: Bearer or DPoP),
// and puts its user on the request for CurrentUserId / userIdOf. A session
// doesn't count: browsers send cookies on their own, tokens are sent on
// purpose.
@Injectable()
export class AgentGuard implements CanActivate {
  constructor(
    private readonly authenticate: AuthenticateAgent,
    private readonly resource: McpResource,
  ) {}

  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest<AgentRequest>();
    const agent = await this.authenticate.run({
      authorization: req.header('authorization'),
      dpop: req.header('dpop'),
      method: req.method,
      // as the client sent it, whatever the proxy: a DPoP proof names it
      url: new URL(req.originalUrl, this.resource.url).href,
    });
    if (agent === 'insufficient-scope') throw new InsufficientScopeException();
    if (!agent) throw new UnauthorizedException();
    req.user = { id: agent.userId };
    return true;
  }
}

// A route for MCP clients, by OAuth access token instead of a session;
// refused, it answers with the challenge that starts an OAuth sign-in (AgentChallengeFilter). The user carries no roles, so @Roles
// doesn't belong on such a route. What needs the user (a limit per user)
// goes in `then`: applied after the agent's guard, its guards run after it,
// wherever the route's decorators sit. The module that has one imports
// IdentityModule, for what the guard and the filter take.
export const McpAuth = (...then: ReturnType<typeof applyDecorators>[]) =>
  applyDecorators(
    AllowAnonymous(),
    UseGuards(AgentGuard),
    UseFilters(AgentChallengeFilter),
    ...then,
  );
