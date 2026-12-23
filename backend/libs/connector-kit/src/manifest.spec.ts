import { ManifestError, parseManifest } from './manifest.js';

const valid = () => ({
  connector: 'canvas',
  title: 'Canvas',
  topType: 'course',
  initiator: 'RUN_INITIATOR_HUB',
  delivery: 'DELIVERY_PUSH',
  kinds: [
    {
      id: 'token',
      title: 'With a token',
      owners: ['OWNER_KIND_USER'],
      fields: [
        { key: 'site', label: 'Site', type: 'FIELD_TYPE_URL', required: true },
        { key: 'token', label: 'Token', type: 'FIELD_TYPE_TEXT', secret: true },
      ],
    },
  ],
});

const issues = (json: unknown) => {
  try {
    parseManifest(json);
  } catch (e) {
    return (e as ManifestError).issues.join('\n');
  }
  return '';
};

describe('parseManifest', () => {
  it('names a field it does not know', () => {
    expect(issues({ ...valid(), host: 'x' })).toMatch(/host/);
  });

  it('refuses a stepped kind', () => {
    const m = valid();
    (m.kinds[0] as Record<string, unknown>).stepped = true;
    expect(issues(m)).toMatch(/one step only/);
  });
});
