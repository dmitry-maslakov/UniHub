import { create } from '@bufbuild/protobuf';
import { Code, ConnectError, type Interceptor } from '@connectrpc/connect';
import { ERROR_DOMAIN, ErrorReason } from '@app/connector-kit';
import { ErrorInfoSchema } from '@app/connector-kit/gen/google/rpc/error_details_pb.js';
import { DomainError, type DomainErrorKind } from '@app/kernel';
import { Logger } from '@nestjs/common';

// How the hub answers a call it refuses (hub.proto): a Connect error with
// a google.rpc.ErrorInfo of domain "unihub" whose reason never changes.
// The same over gRPC, gRPC-web and Connect, so a connector tells a refusal
// apart whichever way it reached the hub.

const KINDS: Record<DomainErrorKind, Code> = {
  'not-found': Code.NotFound,
  conflict: Code.FailedPrecondition,
  invalid: Code.InvalidArgument,
  unprocessable: Code.FailedPrecondition,
  unavailable: Code.Unavailable,
};

// the status of the errors the contract names (and a few it doesn't), where
// the kind's would say less
const REASONS: Record<string, Code> = {
  QUOTA: Code.ResourceExhausted,
  // a retry sends the same bytes
  CONTENT_TOO_LARGE: Code.OutOfRange,
  CONTENT_HASH_MISMATCH: Code.DataLoss,
  // another run is downloading them: the caller asks Have again
  CONTENT_LEASED: Code.Aborted,
  RUN_LOST: Code.FailedPrecondition,
};

const logger = new Logger('ConnectorTransport');

export const refusal = (code: Code, message: string, reason?: string) =>
  new ConnectError(
    message,
    code,
    undefined,
    reason
      ? [
          {
            desc: ErrorInfoSchema,
            value: create(ErrorInfoSchema, { domain: ERROR_DOMAIN, reason }),
          },
        ]
      : [],
  );

// The ConnectError for whatever a call threw. A domain error keeps its
// reason; a bug is "internal", with none of its text (it may name what a
// connection holds) and a line in the log.
export function toConnectError(error: unknown): ConnectError {
  if (error instanceof ConnectError) return error;
  if (error instanceof DomainError) {
    if (error.kind === 'unavailable') logger.error(error);
    return refusal(
      REASONS[error.reason] ?? KINDS[error.kind],
      error.message,
      error.reason,
    );
  }
  // the caller went away: not a failure of the hub's
  if (error instanceof Error && error.name === 'AbortError')
    return new ConnectError('the call was cancelled', Code.Canceled);
  logger.error(error);
  return new ConnectError('the hub failed', Code.Internal);
}

// the reason of an ErrorReason the domain error names, for the sdk's
// HubRefusedError: the same ones a connector over the network is told
export function hubReasonOfDomain(error: unknown) {
  if (!(error instanceof DomainError)) return undefined;
  const reason = error.reason;
  return reason in ErrorReason && reason !== 'UNSPECIFIED'
    ? (reason as Exclude<keyof typeof ErrorReason, 'UNSPECIFIED'>)
    : undefined;
}

// outermost: turns what a call or the interceptors after it throw into
// the contract's refusals
export const errorsInterceptor: Interceptor = (next) => async (req) => {
  try {
    return await next(req);
  } catch (error) {
    throw toConnectError(error);
  }
};
