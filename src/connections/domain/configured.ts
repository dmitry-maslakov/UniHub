import type { JsonObject } from '@bufbuild/protobuf';
import { timestampDate } from '@bufbuild/protobuf/wkt';
import type { ConfigureDone } from '@app/connector-kit';
import type { Configured } from './connection.js';
import { InvalidConfigurationError } from './errors.js';

// settings are read by every run and shown to the owner: small, as a
// connection's state is
export const MAX_SETTINGS_BYTES = 64 * 1024;
const MAX_LABEL = 200;
const MAX_IDENTITY = 512;

function objectOf(connectorId: string, what: string, text: string) {
  if (!text) return {};
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new InvalidConfigurationError(connectorId, `${what} is not JSON`);
  }
  if (typeof json !== 'object' || json === null || Array.isArray(json))
    throw new InvalidConfigurationError(
      connectorId,
      `${what} is not a JSON object`,
    );
  return json as JsonObject;
}

// What a connector settled at the end of Configure, as the hub keeps it:
// settings and secrets JSON objects, the settings small, a label to show,
// the source's id of the account if it names one.
// InvalidConfigurationError for what the hub can't keep.
export function configuredOf(
  connectorId: string,
  done: ConfigureDone,
): Configured {
  const settings = objectOf(connectorId, 'settings', done.settingsJson);
  const secrets = objectOf(connectorId, 'secrets', done.secretsJson);
  if (Buffer.byteLength(JSON.stringify(settings)) > MAX_SETTINGS_BYTES)
    throw new InvalidConfigurationError(connectorId, 'settings over 64 KiB');
  const label = done.label.trim();
  if (!label || label.length > MAX_LABEL)
    throw new InvalidConfigurationError(
      connectorId,
      `a label is 1 to ${MAX_LABEL} characters`,
    );
  const identity = done.identity?.trim() || null;
  if (identity && identity.length > MAX_IDENTITY)
    throw new InvalidConfigurationError(
      connectorId,
      `an identity is at most ${MAX_IDENTITY} characters`,
    );
  return {
    label,
    settings,
    secrets,
    identity,
    expiresAt: done.expiresAt ? timestampDate(done.expiresAt) : null,
  };
}
