import { create } from '@bufbuild/protobuf';
import {
  Delivery,
  ManifestSchema,
  RunInitiator,
} from './gen/unihub/connector/v2/types_pb.js';
import { ManifestError, parseManifest, validateManifest } from './manifest.js';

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
  it('hands back the message of a good manifest', () => {
    const m = parseManifest(valid());
    expect(m.connector).toBe('canvas');
    expect(m.initiator).toBe(RunInitiator.HUB);
    expect(m.delivery).toBe(Delivery.PUSH);
    expect(m.kinds[0].fields.map((f) => f.key)).toEqual(['site', 'token']);
    expect(m.kinds[0].fields[1].secret).toBe(true);
  });

  it('names a field it does not know', () => {
    expect(issues({ ...valid(), host: 'x' })).toMatch(/host/);
  });

  it('wants a kind', () => {
    expect(issues({ ...valid(), kinds: [] })).toMatch(/kinds/);
  });

  it('refuses a kind or a field named twice', () => {
    const m = valid();
    m.kinds.push(structuredClone(m.kinds[0]));
    expect(issues(m)).toMatch(/kind token is named twice/);
    const f = valid();
    f.kinds[0].fields.push({ ...f.kinds[0].fields[0] });
    expect(issues(f)).toMatch(/field site is named twice/);
  });

  it('wants options from a select, and from it only', () => {
    const m = valid();
    m.kinds[0].fields[0] = {
      key: 'x',
      label: 'X',
      type: 'FIELD_TYPE_SELECT',
    } as never;
    expect(issues(m)).toMatch(/names its options/);
    const t = valid();
    (t.kinds[0].fields[0] as Record<string, unknown>).options = [
      { value: 'a', label: 'A' },
    ];
    expect(issues(t)).toMatch(/only a select/);
  });

  it('refuses a connector that decides when to go and is called by the hub', () => {
    expect(
      issues({ ...valid(), initiator: 'RUN_INITIATOR_CONNECTOR' }),
    ).toMatch(/delivery/);
    expect(
      issues({
        ...valid(),
        initiator: 'RUN_INITIATOR_CONNECTOR',
        delivery: 'DELIVERY_PULL',
      }),
    ).toBe('');
  });

  it('refuses a stepped kind', () => {
    const m = valid();
    (m.kinds[0] as Record<string, unknown>).stepped = true;
    expect(issues(m)).toMatch(/one step only/);
  });

  it('refuses an id that is not lowercase', () => {
    expect(issues({ ...valid(), connector: 'Canvas' })).toMatch(/connector/);
  });
});

describe('validateManifest', () => {
  it('checks a message as it came over the wire', () => {
    const m = create(ManifestSchema, parseManifest(valid()));
    expect(validateManifest(m).connector).toBe('canvas');
    expect(() => validateManifest(create(ManifestSchema, {}))).toThrow(
      ManifestError,
    );
  });
});
