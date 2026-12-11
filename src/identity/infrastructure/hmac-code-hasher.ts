import { createHmac } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { CodeHasher } from '../domain/emails.js';
import { identityConfig } from '../identity.config.js';

// HMAC-SHA256 under the auth secret (BETTER_AUTH_SECRET): without it, the
// table read gives no way to try six digits offline. A new secret leaves
// the codes waiting dead, as it does the sessions.
@Injectable()
export class HmacCodeHasher extends CodeHasher {
  constructor(
    @Inject(identityConfig.KEY)
    private readonly config: ConfigType<typeof identityConfig>,
  ) {
    super();
  }

  hash(email: string, code: string) {
    return createHmac('sha256', this.config.secret)
      .update(`school-email\n${email}\n${code.trim()}`)
      .digest('hex');
  }
}
