import type { Schemas } from '@/shared/api';

type Field = Schemas['FieldResponse'];

// what the fields hold as the person typed them: text, or a box ticked
export type Values = Record<string, string | boolean>;
export type Answers = Record<string, string | number | boolean>;
export type FieldProblem = 'required' | 'number';

export const initialValues = (fields: readonly Field[]): Values =>
  Object.fromEntries(
    fields.map(({ key, type }) => [key, type === 'boolean' ? false : '']),
  );

const textOf = (value: string | boolean | undefined) =>
  typeof value === 'string' ? value.trim() : '';

const numberOf = (text: string) => (text === '' ? NaN : Number(text));

// What is wrong with the fields as filled in, by key: a required one left
// empty (a box ticked or not is always an answer), a number that isn't
export function problemsOf(
  fields: readonly Field[],
  values: Values,
): Record<string, FieldProblem> {
  const problems: Record<string, FieldProblem> = {};
  for (const { key, type, required } of fields) {
    if (type === 'boolean') continue;
    const text = textOf(values[key]);
    if (!text) {
      if (required) problems[key] = 'required';
    } else if (type === 'number' && !Number.isFinite(numberOf(text)))
      problems[key] = 'number';
  }
  return problems;
}

// The answers to send, by the fields' keys: a number as a number, an
// optional field left empty not at all
export function answersOf(fields: readonly Field[], values: Values): Answers {
  const answers: Answers = {};
  for (const { key, type } of fields) {
    if (type === 'boolean') {
      answers[key] = values[key] === true;
      continue;
    }
    const text = textOf(values[key]);
    if (!text) continue;
    answers[key] = type === 'number' ? numberOf(text) : text;
  }
  return answers;
}
