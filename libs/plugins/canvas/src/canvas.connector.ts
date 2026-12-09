import { Inject, Injectable } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { z } from 'zod';
import {
  Connector,
  type ConfigureAnswer,
  type ConfigureInput,
  type ConnectsSource,
  type RunContext,
} from '@app/plugin-sdk';
import { CanvasApi } from './canvas-api.js';
import { CanvasSync } from './canvas-sync.js';
import { canvasConfig } from './canvas.config.js';
import { CANVAS_MANIFEST } from './canvas.manifest.js';
import type { Token } from './canvas.types.js';
import {
  CanvasError,
  NoAnswerError,
  NotCanvasError,
  NotVisibleError,
  TokenRejectedError,
  visible,
} from './errors.js';
import { hostedByInstructure } from './instructure.js';
import { hostOf, Site } from './site.js';

// how Canvas finds a token without the whole of it
const HINT_LENGTH = 5;

// When a token stops working, as Canvas finds it by its hint: null when it
// never does, or Canvas doesn't find it or won't show it. One it no longer
// takes fails here.
async function expiryOf(api: CanvasApi, token: string) {
  const hint = encodeURIComponent(token.slice(0, HINT_LENGTH));
  const found = await visible(
    api.get<Token>(`/api/v1/users/self/tokens/${hint}`),
  );
  return found?.expires_at ? new Date(found.expires_at) : null;
}

// the token's user, as Canvas answers it: of all it says (names, an
// avatar), only the id is read, and an answer without one is no Canvas's
const User = z.object({ id: z.number().int() });

const Settings = z.object({ site: Site });
const Secrets = z.object({ token: z.string().min(1) });

// A school's Canvas, read with each person's own token: what the token's
// user sees of their courses, each connection on its own, owned by that
// person. The sites it takes are the school's to name (CANVAS_SITES); one
// Instructure hosts takes no pasted token and is refused here.
@Connector({ manifest: CANVAS_MANIFEST })
@Injectable()
export class CanvasConnector implements ConnectsSource {
  constructor(
    @Inject(canvasConfig.KEY)
    private readonly config: ConfigType<typeof canvasConfig>,
  ) {}

  // Whose a pasted token is, by Canvas's id for its user (nothing else of
  // what Canvas answers about them), and when it expires. A Canvas that
  // Instructure hosts takes no pasted token, so the token isn't sent there
  // at all; a token Canvas doesn't take is refused; an address where no
  // Canvas shows the token's user is no Canvas.
  async configure(
    input: ConfigureInput,
    signal: AbortSignal,
  ): Promise<ConfigureAnswer> {
    const asked = Site.safeParse(input.answers.site);
    if (!asked.success)
      return {
        error:
          'The Canvas address is an https address with no port, like https://canvas.example.edu.',
      };
    const site = asked.data;
    const token =
      typeof input.answers.token === 'string' ? input.answers.token.trim() : '';
    if (!token) return { error: 'Paste the access token made in Canvas.' };
    if (this.config.sites && !this.config.sites.includes(site))
      return { error: `This hub reads no Canvas at ${hostOf(site)}.` };
    // asked before any token is sent
    if (await hostedByInstructure(site, signal))
      return {
        error:
          'This Canvas does not take pasted tokens: Instructure hosts it, and allows apps a token by sign-in only.',
      };
    const api = this.api(site, token, signal);
    try {
      const user = User.safeParse(await api.get('/api/v1/users/self'));
      if (!user.success) throw new NotCanvasError(site);
      const expiresAt = await expiryOf(api, token);
      return {
        done: {
          settings: { site },
          secrets: { token },
          label: hostOf(site),
          identity: `${hostOf(site)}/user:${user.data.id}`,
          ...(expiresAt && { expiresAt }),
        },
      };
    } catch (error) {
      if (error instanceof TokenRejectedError)
        return { error: 'Canvas does not take this token.' };
      if (error instanceof NotVisibleError || error instanceof NotCanvasError)
        return {
          error: `No Canvas at ${hostOf(site)} shows the token's user.`,
        };
      if (error instanceof CanvasError || error instanceof NoAnswerError)
        return {
          error: `Canvas at ${hostOf(site)} did not answer: ${error.message}`,
        };
      throw error;
    }
  }

  async sync(run: RunContext) {
    const { site } = Settings.parse(run.connection.settings);
    const { token } = Secrets.parse(run.connection.secrets);
    const api = this.api(site, token, run.signal);
    // a token Canvas no longer takes fails here, before anything is read
    const expiresAt = await expiryOf(api, token);
    if (expiresAt) run.facts.tokenExpiresAt = expiresAt;
    await new CanvasSync(api, run, site).sync();
  }

  private api(site: Site, token: string, signal: AbortSignal) {
    return new CanvasApi({
      url: site,
      token,
      userAgent: this.config.userAgent,
      signal,
    });
  }
}
