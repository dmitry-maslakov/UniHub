// The only file other modules import from access. Not the module itself:
// AppModule imports it from its own file.
export { mcp } from './infrastructure/mcp/mcp.strategy.js';
// a page of a list, as access's routes take it
export { pageSchema } from './application/page.js';
// a user's own top item shown in a course they read
export { ShowOwnTopItemCommand } from './application/own-top-items.js';
