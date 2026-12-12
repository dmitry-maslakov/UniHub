// the only file other modules import from catalog
export { CatalogModule } from './catalog.module.js';
export { AccessReads } from './infrastructure/read/access.read.js';
export { ContentReads } from './infrastructure/read/content.read.js';
export { CourseReads } from './infrastructure/read/courses.read.js';
export { OwnReads } from './infrastructure/read/own.read.js';
export { RecordReads } from './infrastructure/read/records.read.js';
export * from './application/queries.js';
export * from './application/records.queries.js';
export * from './application/access.queries.js';
export * from './application/content.queries.js';
export * from './application/own.queries.js';
export { AcademicYear, CourseSlug, topSlug } from './domain/values.js';
export { RunWriter } from './application/run-writer.js';
export type { RunCtx } from './domain/run/run-ctx.js';
export type { ItemInput } from './domain/run/item.js';
export type { ContentAnswer } from './domain/run/lease.js';
export type { FailCode, FailInput, FinishInput } from './domain/run/finish.js';
export {
  ContentHashMismatchError,
  ContentLeasedError,
  InvalidItemError,
  QuotaError,
  StateTooLargeError,
  UnknownParentError,
} from './domain/run/errors.js';
export {
  CONTENT_REFERENCED,
  CONTENT_UNREFERENCED,
  TEXT_REFERENCED,
  type RunEvent,
  type CatalogEvent,
} from './domain/events.js';
