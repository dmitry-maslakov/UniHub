// The only file other modules import from processing
export { ProcessingModule } from './processing.module.js';
// for AppModule, which hands it to the outbox
export { PluginsOutboxTransport } from './infrastructure/plugins-outbox.transport.js';
// for main.ts: the run of APP_ROLE=models, and `npm run models:pending`
export { ModelsWorker } from './infrastructure/models.worker.js';
export { MODELS_QUEUE } from './infrastructure/models.queue.js';
export { exitCodeFor, pendingJobs } from './infrastructure/models.pending.js';
export { LEFT_OUT, type LeftOut } from './domain/unpacking.js';
export type { RecordKind } from './domain/records.js';
// what access reads: the texts and trees, HTML as text, what waits for a
// processor, and the search
export { TextReads } from './infrastructure/read/texts.read.js';
export { MemberReads } from './infrastructure/read/members.read.js';
export { WaitingContents } from './application/waiting-contents.js';
export { HtmlText } from './application/ports.js';
export { SearchTexts } from './application/search-texts.js';
export {
  type ContainedMember,
  type MemberContent,
  type MemberInfo,
  type RecordMatch,
  type SearchScope,
  type Snippet,
  type TextHit,
  type TextInfo,
  type TextPage,
  type WaitingContent,
} from './application/queries.js';
