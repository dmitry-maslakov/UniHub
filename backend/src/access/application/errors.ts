import {
  InvalidError,
  NotFoundError,
  UnavailableError,
  UnprocessableError,
} from '@app/kernel';

// what a user asked for and can't read: gone, never there, or not theirs,
// one answer for all three
export class NotReadableError extends NotFoundError {
  readonly reason = 'NOT_READABLE';

  constructor(
    readonly what: 'course' | 'item' | 'file' | 'member' | 'page' | 'download',
  ) {
    super(`${what} not found`);
  }
}

// more to download at once than the hub zips: refused as a whole, before
// anything is kept
export class DownloadTooLargeError extends InvalidError {
  readonly reason = 'DOWNLOAD_TOO_LARGE';

  constructor(readonly maxBytes: number) {
    super(`more than ${maxBytes} bytes in all`);
  }
}

// a file the user can read, but not as a picture: neither an image nor a
// PDF, or too large, or broken
export class NotViewableError extends UnprocessableError {
  readonly reason = 'NOT_VIEWABLE';

  constructor(why: string, options?: ErrorOptions) {
    super(`not viewable: ${why}`, options);
  }
}

// more pictures asked for at once than the hub draws: try again shortly
export class ViewBusyError extends UnavailableError {
  readonly reason = 'VIEW_BUSY';

  constructor() {
    super('too many pictures are being drawn, try again shortly');
  }
}

// more pages read out of their HTML at once than the hub reads: try again
// shortly
export class TextBusyError extends UnavailableError {
  readonly reason = 'TEXT_BUSY';

  constructor() {
    super('too many posts are being read, try again shortly');
  }
}

// the renderer failing, not the file: its worker would not start, or died
export class RenderFailedError extends UnavailableError {
  readonly reason = 'RENDER_FAILED';

  constructor(options?: ErrorOptions) {
    super('the picture could not be drawn', options);
  }
}

// a course placed in itself, or in a course that is placed in it
export class IntoItselfError extends UnprocessableError {
  readonly reason = 'INTO_ITSELF';

  constructor() {
    super('a course can not be placed in itself');
  }
}

// a course placed at the end of a longer chain of courses placed in each
// other than is followed (grouping.ts, MAX_STEPS)
export class TooDeepError extends UnprocessableError {
  readonly reason = 'TOO_DEEP';

  constructor(steps: number) {
    super(`placed in more than ${steps} courses placed in each other`);
  }
}
