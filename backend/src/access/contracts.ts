// The only file other modules import from access
export { AccessModule } from './access.module.js';
export { mcp } from './infrastructure/mcp/mcp.strategy.js';
// a page of a list, as access's routes take it
export { pageSchema } from './application/page.js';
// a course of a user's own shown in another they read, for them alone
export { CoursePlacing } from './application/course-placement.js';
