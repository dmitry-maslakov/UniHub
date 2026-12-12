import { Logger } from '@nestjs/common';
import { Code, ConnectError } from '@connectrpc/connect';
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

  it('keeps a ConnectError as it is, and tells a bug nothing', () => {
    const logged = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => {});
    const own = new ConnectError('no', Code.Unauthenticated);
    expect(toConnectError(own)).toBe(own);
    const bug = toConnectError(new Error('select * from secrets'));
    expect(bug.code).toBe(Code.Internal);
    expect(bug.rawMessage).toBe('the hub failed');
    // it is for the log
    expect(logged).toHaveBeenCalled();
  });
});
