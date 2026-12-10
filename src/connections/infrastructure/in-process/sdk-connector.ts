import { create, fromJson, type JsonValue } from '@bufbuild/protobuf';
import { timestampFromDate } from '@bufbuild/protobuf/wkt';
import {
  ConfigureResponseSchema,
  FieldSchema,
  fieldSchema,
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

// A connector the sdk's @Connector marked, called with the proto's
// messages as one over the network is: the sdk's ConnectsSource speaks
// plain objects, this turns them into the Connector service's.
export class SdkConnector implements InProcessConnector {
  // timeoutMs: a step's time, as a remote connector's call has
  constructor(
    private readonly source: ConnectsSource,
    private readonly timeoutMs: number,
  ) {}

  describe() {
    return describe(this.source);
  }

  // Past its time the step is given up whether or not the connector heeds
  // the signal: the caller gets an error, as from a remote call's deadline
  async configure(request: ConfigureRequest): Promise<ConfigureResponse> {
    const signal = AbortSignal.timeout(this.timeoutMs);
    const late = new Promise<never>((_, reject) =>
      signal.addEventListener('abort', () => reject(signal.reason as Error), {
        once: true,
      }),
    );
    const answer = await Promise.race([
      this.source.configure(
        {
          kind: request.kind,
          step: request.step,
          answers: answersOf(request.answersJson),
          owner: request.ownerKind === OwnerKind.GROUP ? 'group' : 'user',
        },
        signal,
      ),
      late,
    ]);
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

// A form's fields are checked as a manifest's are; one that isn't fails the
// call. A refusal with the form again is the refusal: the person still has
// the step they were on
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
          fields: fields.map((f) =>
            fromJson(FieldSchema, fieldSchema.parse(f) as JsonValue),
          ),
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
          // an invalid date is no expiry
          expiresAt:
            expiresAt && !Number.isNaN(expiresAt.getTime())
              ? timestampFromDate(expiresAt)
              : undefined,
        },
      },
    });
  }
  return create(ConfigureResponseSchema, { userError: answer.error });
}
