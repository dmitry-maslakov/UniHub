import { Code } from '@connectrpc/connect';
import { hubReasonOf } from '@app/connector-kit';
import { ContentTooLargeError } from '../../../storage/contracts.js';
import {
  InvalidItemError,
  QuotaError,
  StateTooLargeError,
  UnknownParentError,
} from '../../../catalog/contracts.js';
import { RunLostError } from '../../domain/errors.js';
import { toConnectError } from './errors.js';

describe('toConnectError', () => {
  it("answers the contract's refusals with their reason and a status that says what to do", () => {
    const cases = [
      [
        new UnknownParentError('a', 'b'),
        Code.InvalidArgument,
        'UNKNOWN_PARENT',
      ],
      [new InvalidItemError(['x']), Code.InvalidArgument, 'INVALID_ITEM'],
      [new StateTooLargeError(1), Code.InvalidArgument, 'STATE_TOO_LARGE'],
      [new QuotaError('items', 1), Code.ResourceExhausted, 'QUOTA'],
      [new ContentTooLargeError(1), Code.OutOfRange, 'CONTENT_TOO_LARGE'],
      [
        new RunLostError('its lease ran out'),
        Code.FailedPrecondition,
        'RUN_LOST',
      ],
    ] as const;
    for (const [error, code, reason] of cases) {
      const answer = toConnectError(error);
      expect(answer.code).toBe(code);
      expect(hubReasonOf(answer)).toBe(reason);
    }
  });
});
