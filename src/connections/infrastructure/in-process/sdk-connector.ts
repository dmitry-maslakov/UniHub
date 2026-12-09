import { create, fromJson, type JsonValue } from '@bufbuild/protobuf';
import { timestampFromDate } from '@bufbuild/protobuf/wkt';
import {
  ConfigureResponseSchema,
  FieldSchema,
  OwnerKind,
  type ConfigureRequest,
  type ConfigureResponse,
} from '@app/connector-kit';
import {
  describe,
  type ConfigureAnswer,
  type ConnectsSource,
} from '@app/plugin-sdk';
import type { InProcessConnector } from './builtin-connector.js';

// how long a built-in connector's step may take, as a remote one's call
const CONFIGURE_MS = 60_000;

// A connector the sdk's @Connector marked, called with the proto's
// messages as one over the network is: the sdk's ConnectsSource speaks
// plain objects, this turns them into the Connector service's.
export class SdkConnector implements InProcessConnector {
  constructor(private readonly source: ConnectsSource) {}

  describe() {
    return describe(this.source);
  }

  async configure(request: ConfigureRequest): Promise<ConfigureResponse> {
    const answer = await this.source.configure(
      {
        kind: request.kind,
        step: request.step,
        answers: answersOf(request.answersJson),
        owner: request.ownerKind === OwnerKind.GROUP ? 'group' : 'user',
      },
      AbortSignal.timeout(CONFIGURE_MS),
    );
    return responseOf(answer);
  }
}

function answersOf(json: string): Record<string, unknown> {
  if (!json) return {};
  const parsed: unknown = JSON.parse(json);
  return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
    ? (parsed as Record<string, unknown>)
    : {};
}

export function responseOf(answer: ConfigureAnswer): ConfigureResponse {
  if ('form' in answer) {
    const { step, title, text, fields } = answer.form;
    return create(ConfigureResponseSchema, {
      next: {
        case: 'form',
        value: {
          step,
          title,
          text,
          fields: fields.map((f) => fromJson(FieldSchema, f as JsonValue)),
        },
      },
      userError: answer.error,
    });
  }
  if ('done' in answer) {
    const { settings, secrets, label, identity, expiresAt } = answer.done;
    return create(ConfigureResponseSchema, {
      next: {
        case: 'done',
        value: {
          settingsJson: JSON.stringify(settings),
          secretsJson: JSON.stringify(secrets),
          label,
          identity,
          expiresAt: expiresAt && timestampFromDate(expiresAt),
        },
      },
    });
  }
  return create(ConfigureResponseSchema, { userError: answer.error });
}
