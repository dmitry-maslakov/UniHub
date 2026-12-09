import { Logger } from '@nestjs/common';
import { Code, ConnectError } from '@connectrpc/connect';
import { hubReasonOf } from '@app/connector-kit';
import {
  ConflictError,
  InvalidError,
  NotFoundError,
  UnavailableError,
} from '@app/kernel';
import { ContentTooLargeError } from '../../../storage/contracts.js';
import {
  ContentHashMismatchError,
  ContentLeasedError,
  InvalidItemError,
  QuotaError,
  StateTooLargeError,
  UnknownParentError,
} from '../../../catalog/contracts.js';
import { RunLostError } from '../../domain/errors.js';
import { hubReasonOfDomain, toConnectError } from './errors.js';

const logged = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => {});

class Gone extends NotFoundError {
  readonly reason = 'GONE';
}
class Clash extends ConflictError {
  readonly reason = 'CLASH';
}
class Bad extends InvalidError {
  readonly reason = 'BAD';
}
class Away extends UnavailableError {
  readonly reason = 'AWAY';
}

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

  it("answers wrong bytes as data loss and bytes in another run's hands as aborted", () => {
    expect(toConnectError(new ContentHashMismatchError('x')).code).toBe(
      Code.DataLoss,
    );
    expect(toConnectError(new ContentLeasedError('x')).code).toBe(Code.Aborted);
  });

  it('answers any other domain error by its kind', () => {
    expect(toConnectError(new Gone('x')).code).toBe(Code.NotFound);
    expect(toConnectError(new Clash('x')).code).toBe(Code.FailedPrecondition);
    expect(toConnectError(new Bad('x')).code).toBe(Code.InvalidArgument);
    expect(toConnectError(new Away('x')).code).toBe(Code.Unavailable);
  });

  it('keeps a ConnectError as it is, and tells a bug nothing', () => {
    const own = new ConnectError('no', Code.Unauthenticated);
    expect(toConnectError(own)).toBe(own);
    const bug = toConnectError(new Error('select * from secrets'));
    expect(bug.code).toBe(Code.Internal);
    expect(bug.rawMessage).toBe('the hub failed');
    // it is for the log
    expect(logged).toHaveBeenCalled();
  });
});

describe('hubReasonOfDomain', () => {
  it("is the contract's reason of an error that has one", () => {
    expect(hubReasonOfDomain(new QuotaError('bytes', 1))).toBe('QUOTA');
    expect(hubReasonOfDomain(new RunLostError('its lease ran out'))).toBe(
      'RUN_LOST',
    );
    expect(
      hubReasonOfDomain(new ContentHashMismatchError('x')),
    ).toBeUndefined();
    expect(hubReasonOfDomain(new Error('x'))).toBeUndefined();
  });
});
