import type { JsonObject, JsonValue } from '@bufbuild/protobuf';
import { FieldType, type ConnectionKind } from '@app/connector-kit';

// What the hub settles for a connector it has no address of (one that only
// pulls, like acs): nothing to ask Configure, so the kind's fields in its
// manifest are the whole of it. Each answer is checked against its field,
// a secret one goes to the secrets, and the label is the kind's title. A
// pull connector checks its settings again in the grant of each run.
export type FieldsAnswer =
  | { error: string; settings?: undefined }
  | {
      settings: JsonObject;
      secrets: JsonObject;
      label: string;
      error?: undefined;
    };

const isHttpUrl = (value: string) => {
  try {
    return ['http:', 'https:'].includes(new URL(value).protocol);
  } catch {
    return false;
  }
};

// the answer as its field takes it, or why it isn't one
function checked(
  type: FieldType,
  options: readonly string[],
  value: JsonValue,
): { value: JsonValue } | { issue: string } {
  switch (type) {
    case FieldType.BOOLEAN:
      return typeof value === 'boolean'
        ? { value }
        : { issue: 'true or false' };
    case FieldType.NUMBER: {
      const number = typeof value === 'string' ? Number(value) : value;
      return typeof number === 'number' && Number.isFinite(number)
        ? { value: number }
        : { issue: 'a number' };
    }
    case FieldType.SELECT:
      return typeof value === 'string' && options.includes(value)
        ? { value }
        : { issue: `one of ${options.join(', ')}` };
    case FieldType.URL:
      return typeof value === 'string' && isHttpUrl(value)
        ? { value }
        : { issue: 'an http(s) address' };
    default:
      return typeof value === 'string' ? { value } : { issue: 'text' };
  }
}

export function answerByFields(
  kind: ConnectionKind,
  answers: JsonObject,
): FieldsAnswer {
  const issues: string[] = [];
  const settings: JsonObject = {};
  const secrets: JsonObject = {};
  const known = new Set(kind.fields.map((f) => f.key));
  for (const key of Object.keys(answers))
    if (!known.has(key)) issues.push(`${key}: no such field`);
  for (const field of kind.fields) {
    const value = answers[field.key];
    if (value === undefined || value === null || value === '') {
      if (field.required) issues.push(`${field.key}: required`);
      continue;
    }
    const result = checked(
      field.type,
      field.options.map((o) => o.value),
      value,
    );
    if ('issue' in result) issues.push(`${field.key}: ${result.issue}`);
    else (field.secret ? secrets : settings)[field.key] = result.value;
  }
  return issues.length
    ? { error: issues.join('; ') }
    : { settings, secrets, label: kind.title };
}
