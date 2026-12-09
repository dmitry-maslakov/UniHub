import { ConnectError } from '@connectrpc/connect';
import { ErrorInfoSchema } from './gen/google/rpc/error_details_pb.js';
import { ErrorReason, FailCode } from './gen/unihub/connector/v2/types_pb.js';

// the domain of every google.rpc.ErrorInfo the hub sends
export const ERROR_DOMAIN = 'unihub';

// What a run says went wrong with a scope of the source. The words are the
// contract's (section 8)
export type FailKind =
  'auth' | 'not_found' | 'forbidden' | 'rate_limited' | 'down';

const FAIL_CODES: Record<FailKind, FailCode> = {
  auth: FailCode.AUTH,
  not_found: FailCode.NOT_FOUND,
  forbidden: FailCode.FORBIDDEN,
  rate_limited: FailCode.RATE_LIMITED,
  down: FailCode.DOWN,
};

export const failCodeOf = (kind: FailKind): FailCode => FAIL_CODES[kind];

export const failKindOf = (code: FailCode): FailKind | undefined =>
  (Object.keys(FAIL_CODES) as FailKind[]).find((k) => FAIL_CODES[k] === code);

// a reason of the hub's refusals, by the name that never changes
export type HubReason = Exclude<keyof typeof ErrorReason, 'UNSPECIFIED'>;

// The reason of a refusal by the hub, if the error carries one of its
// ErrorInfo; `undefined` for any other error
export function hubReasonOf(error: unknown): HubReason | undefined {
  if (!(error instanceof ConnectError)) return undefined;
  for (const info of error.findDetails(ErrorInfoSchema)) {
    if (info.domain !== ERROR_DOMAIN) continue;
    if (info.reason in ErrorReason && info.reason !== 'UNSPECIFIED') {
      return info.reason as HubReason;
    }
  }
  return undefined;
}
