import { ConflictError } from '@app/kernel';

// how many courses one user may ask for of a portal: what one account's
// run reads, each a repository to clone
export const REQUESTS_PER_PORTAL = 20;

// A course a user asked for by its address (README, Requested courses):
// the portal's id for it, as its connector made it of the address, and
// the name and address it goes by till a run sends the course itself
export interface Request {
  externalId: string;
  name: string;
  url: string;
  createdAt: Date;
}

// the user asked for as many as one may already
export class TooManyRequestsError extends ConflictError {
  readonly reason = 'TOO_MANY_REQUESTS';

  constructor() {
    super(`up to ${REQUESTS_PER_PORTAL} courses of a portal may be asked for`);
  }
}

// Whether one more may be asked for, beside the `had` the account has: one
// asked for again is no new one
export function checkRoom(had: readonly Request[], externalId: string) {
  if (
    had.length >= REQUESTS_PER_PORTAL &&
    !had.some((r) => r.externalId === externalId)
  )
    throw new TooManyRequestsError();
}

// The courses each requester's account asked for, by the account: they go
// with it (unlinked, its user deleted)
export abstract class RequestRepository {
  // the account's, the first asked first
  abstract of(accountId: string): Promise<Request[]>;
  // asked for again, it stays as it was
  abstract add(
    accountId: string,
    request: Omit<Request, 'createdAt'>,
  ): Promise<void>;
  // whether it was there
  abstract remove(accountId: string, externalId: string): Promise<boolean>;
}
