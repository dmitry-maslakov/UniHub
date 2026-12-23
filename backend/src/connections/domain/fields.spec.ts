import { manifest } from './connectors.fixtures.js';
import { answerByFields } from './fields.js';

const [kind] = manifest('acs', [
  {
    id: 'department',
    title: 'Department courses',
    fields: [
      { key: 'courses', label: 'C', type: 'FIELD_TYPE_TEXT', required: true },
      {
        key: 'repository',
        label: 'R',
        type: 'FIELD_TYPE_SELECT',
        options: [{ value: 'off', label: 'Off' }],
      },
      { key: 'site', label: 'S', type: 'FIELD_TYPE_URL' },
      { key: 'days', label: 'D', type: 'FIELD_TYPE_NUMBER' },
      { key: 'files', label: 'F', type: 'FIELD_TYPE_BOOLEAN' },
      { key: 'key', label: 'K', type: 'FIELD_TYPE_TEXT', secret: true },
    ],
  },
]).kinds;

describe('answerByFields', () => {
  it('settles the answers its fields take, a secret one among the secrets, the kind’s title its label', () => {
    expect(
      answerByFields(kind, {
        courses: '1,2',
        repository: 'off',
        site: 'https://a.example.edu',
        days: '7',
        files: true,
        key: 's3cret',
      }),
    ).toEqual({
      settings: {
        courses: '1,2',
        repository: 'off',
        site: 'https://a.example.edu',
        days: 7,
        files: true,
      },
      secrets: { key: 's3cret' },
      label: 'Department courses',
    });
  });

  it('leaves an empty answer out', () => {
    expect(answerByFields(kind, { courses: '1', repository: '' })).toEqual({
      settings: { courses: '1' },
      secrets: {},
      label: 'Department courses',
    });
  });

  it('names each answer it refuses', () => {
    expect(
      answerByFields(kind, {
        repository: 'all',
        site: 'ftp://a.example.edu',
        days: 'soon',
        files: 'yes',
        other: 1,
      }),
    ).toEqual({
      error:
        'other: no such field; courses: required; repository: one of off; site: an http(s) address; days: a number; files: true or false',
    });
  });
});
