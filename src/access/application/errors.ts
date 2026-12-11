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

// the renderer failing, not the file: its worker would not start, or died
export class RenderFailedError extends UnavailableError {
  readonly reason = 'RENDER_FAILED';

  constructor(options?: ErrorOptions) {
    super('the picture could not be drawn', options);
  }
}

// a course with no top item to set a mode of: it's on My courses, as
// nothing makes it anything else
export class NothingToSetError extends UnprocessableError {
  readonly reason = 'NOTHING_TO_SET';

  constructor() {
    super('the course has no source course to set');
  }
}

// a top item an admin linked to a course: it stays there, whatever the
// user places it in (README, Course placement)
export class AdminLinkedError extends UnprocessableError {
  readonly reason = 'ADMIN_LINKED';

  constructor() {
    super("an admin's course holds it");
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
