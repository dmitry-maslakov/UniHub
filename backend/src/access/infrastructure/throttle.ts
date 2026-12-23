import {
  applyDecorators,
  Injectable,
  UseGuards,
  type ExecutionContext,
} from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import {
  LimitOf,
  type Limit,
} from '../../platform/throttle/throttle.module.js';
import { mcpRequestOf } from './mcp/mcp-user-id.js';

// Throttler's way for a context other than HTTP: an MCP call's request is
// the HTTP one it came in with, whose user McpAuth has found. No rate
// headers: the response is the MCP transport's to write.
@Injectable()
class McpThrottlerGuard extends ThrottlerGuard {
  protected getRequestResponse(context: ExecutionContext) {
    return { req: mcpRequestOf(context), res: {} };
  }
}

// A tool counted against a named limit, sharing its count with the routes
// that are; over it, the call is a tool error (McpErrorsFilter).
export const LimitedTool = (name: Limit) =>
  applyDecorators(LimitOf(name), UseGuards(McpThrottlerGuard));
