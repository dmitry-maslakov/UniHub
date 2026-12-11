import { describe, expect, it } from 'vitest';
import type { Schemas } from '@/shared/api';
import { answersOf, initialValues, problemsOf } from './answers';

const field = (
  key: string,
  type: Schemas['FieldResponse']['type'],
  over: Partial<Schemas['FieldResponse']> = {},
): Schemas['FieldResponse'] => ({
  key,
  label: key,
  description: null,
  type,
  secret: false,
  required: false,
  options: [],
  ...over,
});

const fields = [
  field('site', 'url', { required: true }),
  field('token', 'text', { secret: true, required: true }),
  field('limit', 'number'),
  field('flavour', 'select', { options: [{ value: 'a', label: 'A' }] }),
  field('full', 'boolean'),
];

describe('initialValues', () => {
  it('starts every field empty, a box unticked', () => {
    expect(initialValues(fields)).toEqual({
      site: '',
      token: '',
      limit: '',
      flavour: '',
      full: false,
    });
  });
});

describe('problemsOf', () => {
  it('names required fields left empty, blanks included', () => {
    expect(
      problemsOf(fields, { ...initialValues(fields), site: '  ' }),
    ).toEqual({ site: 'required', token: 'required' });
  });

  it('names a number that is not one, and leaves an empty optional one alone', () => {
    const values = { ...initialValues(fields), site: 'x', token: 'y' };
    expect(problemsOf(fields, values)).toEqual({});
    expect(problemsOf(fields, { ...values, limit: '12x' })).toEqual({
      limit: 'number',
    });
    expect(problemsOf(fields, { ...values, limit: '2.5' })).toEqual({});
  });

  it('takes a ticked or unticked box as an answer', () => {
    expect(
      problemsOf([field('full', 'boolean', { required: true })], {
        full: false,
      }),
    ).toEqual({});
  });
});

describe('answersOf', () => {
  it('trims text, sends numbers as numbers and boxes as booleans, and leaves optional empty ones out', () => {
    expect(
      answersOf(fields, {
        site: ' https://wiki.example.edu ',
        token: ' s3cret ',
        limit: '20',
        flavour: '',
        full: true,
      }),
    ).toEqual({
      site: 'https://wiki.example.edu',
      token: 's3cret',
      limit: 20,
      full: true,
    });
  });
});
