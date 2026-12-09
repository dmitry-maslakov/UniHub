import { create } from '@bufbuild/protobuf';
import { Code, ConnectError } from '@connectrpc/connect';
import { ErrorInfoSchema } from './gen/google/rpc/error_details_pb.js';
import {
  ERROR_DOMAIN,
  failCodeOf,
  failKindOf,
  hubReasonOf,
  type FailKind,
} from './codes.js';
import { FailCode } from './gen/unihub/connector/v2/types_pb.js';

const refusal = (domain: string, reason: string) => {
  const info = create(ErrorInfoSchema, { domain, reason });
  return new ConnectError('refused', Code.InvalidArgument, undefined, [
    { desc: ErrorInfoSchema, value: info },
  ]);
};

describe('hubReasonOf', () => {
  it('reads the reason of a refusal by the hub', () => {
    expect(hubReasonOf(refusal(ERROR_DOMAIN, 'UNKNOWN_PARENT'))).toBe(
      'UNKNOWN_PARENT',
    );
    expect(hubReasonOf(refusal(ERROR_DOMAIN, 'RUN_LOST'))).toBe('RUN_LOST');
  });

  it('knows no other domain, no other reason, no other error', () => {
    expect(hubReasonOf(refusal('elsewhere', 'QUOTA'))).toBeUndefined();
    expect(hubReasonOf(refusal(ERROR_DOMAIN, 'WHATEVER'))).toBeUndefined();
    expect(hubReasonOf(refusal(ERROR_DOMAIN, 'UNSPECIFIED'))).toBeUndefined();
    expect(hubReasonOf(new ConnectError('x'))).toBeUndefined();
    expect(hubReasonOf(new Error('x'))).toBeUndefined();
  });
});

describe('fail codes', () => {
  it('go both ways', () => {
    const kinds: FailKind[] = [
      'auth',
      'not_found',
      'forbidden',
      'rate_limited',
      'down',
    ];
    for (const kind of kinds) {
      expect(failKindOf(failCodeOf(kind))).toBe(kind);
    }
    expect(failKindOf(FailCode.UNSPECIFIED)).toBeUndefined();
  });
});
