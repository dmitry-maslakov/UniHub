import { Injectable } from '@nestjs/common';
import {
  AccessTokens,
  type TokenCheck,
  type TokenRequest,
} from '../domain/access-tokens.js';
import { ReaderRepository } from '../domain/reader.js';

// Whom an agent (an MCP client) calls for, by its OAuth access token: null
// for one that doesn't verify, and for a banned or deleted user's, since a
// ban ends sessions but not tokens; 'insufficient-scope' for a token that
// verifies but lacks a scope MCP takes.
@Injectable()
export class AuthenticateAgent {
  constructor(
    private readonly tokens: AccessTokens,
    private readonly readers: ReaderRepository,
  ) {}

  async run(request: TokenRequest): Promise<TokenCheck> {
    if (!request.authorization) return null;
    const found = await this.tokens.verify(request);
    if (!found || found === 'insufficient-scope') return found;
    const reader = await this.readers.findById(found.userId);
    return reader && !reader.bannedAt() ? found : null;
  }
}
