import { errors, type Types } from '@opensearch-project/opensearch';
import { AWAY_STATUSES } from '../../../platform/errors/is-connection-error.js';
import { TextIndexUnavailableError } from '../../application/ports.js';

// Which of OpenSearch's failures are an outage, worth waiting out. A node down, stuck or busy
// answers one of AWAY_STATUSES (maxRetries: 0, the client doesn't hide them).
// a full disk: past the flood stage the indices are read-only (429 on a
// write) and none can be created (403)
const BLOCKS = new Set([
  'cluster_block_exception',
  'index_create_block_exception',
]);

const typeOf = (err: errors.ResponseError): string | undefined =>
  err.body?.error?.type;
const isUnavailable = (err: unknown) =>
  err instanceof errors.ConnectionError ||
  err instanceof errors.TimeoutError ||
  err instanceof errors.NoLivingConnectionsError ||
  (err instanceof errors.ResponseError &&
    (AWAY_STATUSES.has(err.statusCode) ||
      (err.statusCode === 403 && BLOCKS.has(typeOf(err) ?? ''))));

export const isAlreadyThere = (err: unknown) =>
  err instanceof errors.ResponseError &&
  typeOf(err) === 'resource_already_exists_exception';

// what to throw for a bulk request whose items some failed
export function bulkError(items: Types.Core_Bulk.Item[]) {
  const failed = items.flatMap((item) =>
    Object.values(item).flatMap((result) =>
      result?.error ? [{ ...result.error, status: result.status }] : [],
    ),
  );
  const why = failed
    .slice(0, 3)
    .map(({ type, reason }) => `${type}: ${reason}`)
    .join('; ');
  if (failed.every(({ status }) => status === 429 || status === 503))
    return new TextIndexUnavailableError(`bulk refused: ${why}`);
  return new Error(`bulk failed: ${why}`);
}

// an outage as TextIndexUnavailableError; anything else as it came
export const translated = (err: unknown) =>
  isUnavailable(err)
    ? new TextIndexUnavailableError((err as Error).message, { cause: err })
    : err;
