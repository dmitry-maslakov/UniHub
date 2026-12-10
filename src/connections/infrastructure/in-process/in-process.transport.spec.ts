import { Injectable } from '@nestjs/common';
import { DiscoveryModule } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { create } from '@bufbuild/protobuf';
import {
  ConfigureRequestSchema,
  ConfigureResponseSchema,
  FieldType,
  OwnerKind,
  RunGrantSchema,
  type ConfigureRequest,
} from '@app/connector-kit';
import {
  Connector,
  type ConfigureInput,
  type ConnectsSource,
} from '@app/plugin-sdk';
import { builtin, manifest } from '../../application/connections.fakes.js';
import { ConnectorUnavailableError } from '../../domain/errors.js';
import {
  BuiltinConnector,
  type InProcessConnector,
} from './builtin-connector.js';
import { transportConfig } from '../../../runs/contracts.js';
import { InProcessTransport } from './in-process.transport.js';
import { NestBuiltinConnectors } from './nest-builtin-connectors.js';

@BuiltinConnector()
@Injectable()
class Wiki implements InProcessConnector {
  describe() {
    return manifest('wiki');
  }

  async configure({ step }: ConfigureRequest) {
    return create(ConfigureResponseSchema, { userError: 'step ' + step });
  }
}

// one every user connects for themselves, with no runs to confirm it
@BuiltinConnector({ perUser: true, confirms: false })
@Injectable()
class Drop implements InProcessConnector {
  describe() {
    return manifest('drop');
  }

  async configure() {
    return create(ConfigureResponseSchema, { userError: 'none' });
  }
}

// a plugin's: the sdk's mark, the sdk's plain objects
@Connector({
  manifest: {
    connector: 'site',
    title: 'Site',
    kinds: [{ id: 'page', title: 'Page', owners: ['OWNER_KIND_GROUP'] }],
    initiator: 'RUN_INITIATOR_HUB',
    delivery: 'DELIVERY_PUSH',
    topType: 'page',
  },
})
@Injectable()
class Site implements ConnectsSource {
  async configure({ step, answers, owner }: ConfigureInput) {
    // one that never answers, nor heeds the signal
    if (step === 'stall') return new Promise<never>(() => {});
    if (step === '')
      return {
        form: {
          step: 'url',
          title: 'Address',
          fields: [
            { key: 'url', label: 'URL', type: 'FIELD_TYPE_URL' as const },
          ],
        },
      };
    if (!answers.url) return { error: 'no url' };
    return {
      done: {
        settings: { url: answers.url as string, owner },
        secrets: {},
        label: 'Site',
        expiresAt: new Date('2027-01-01T00:00:00Z'),
      },
    };
  }

  async sync() {}
}

// not marked: no connector
@Injectable()
class Other {}

async function boot() {
  const app = await Test.createTestingModule({
    imports: [DiscoveryModule],
    providers: [
      Wiki,
      Drop,
      Site,
      Other,
      NestBuiltinConnectors,
      InProcessTransport,
      { provide: transportConfig.KEY, useValue: { callTimeoutMs: 50 } },
    ],
  }).compile();
  await app.init();
  return app;
}

describe('built-in connectors', () => {
  it('are the providers marked, by the names they describe themselves by, with what they declare', async () => {
    const app = await boot();
    const found = await app.get(NestBuiltinConnectors).found();
    expect(
      found.map(({ manifest, traits }) => [manifest.connector, traits]),
    ).toEqual([
      ['wiki', { perUser: false, confirms: true }],
      ['drop', { perUser: true, confirms: false }],
      ['site', { perUser: false, confirms: true }],
    ]);
  });

  it('are called in process, the others not here', async () => {
    const transport = (await boot()).get(InProcessTransport);
    const request = create(ConfigureRequestSchema, { kind: 'wiki', step: 's' });
    expect(
      (await transport.configure(builtin('wiki'), request)).userError,
    ).toBe('step s');
    await expect(transport.configure(builtin('gone'), request)).rejects.toThrow(
      ConnectorUnavailableError,
    );
    await expect(
      transport.configure({ ...builtin('wiki'), transport: 'grpc' }, request),
    ).rejects.toThrow(ConnectorUnavailableError);
  });

  it("call a plugin's connector with the proto's messages", async () => {
    const transport = (await boot()).get(InProcessTransport);
    const ask = (step: string, answers: object) =>
      transport.configure(
        builtin('site'),
        create(ConfigureRequestSchema, {
          kind: 'page',
          step,
          answersJson: JSON.stringify(answers),
          ownerKind: OwnerKind.GROUP,
        }),
      );

    const first = await ask('', {});
    expect(first.next.case).toBe('form');
    const form = first.next.case === 'form' ? first.next.value : null;
    expect(form?.step).toBe('url');
    expect(form?.fields[0]).toMatchObject({ key: 'url', type: FieldType.URL });

    expect((await ask('url', {})).userError).toBe('no url');

    const done = await ask('url', { url: 'https://site.test' });
    expect(done.next.case).toBe('done');
    const settled = done.next.case === 'done' ? done.next.value : null;
    expect(JSON.parse(settled!.settingsJson)).toEqual({
      url: 'https://site.test',
      owner: 'group',
    });
    expect(settled?.label).toBe('Site');
    expect(Number(settled?.expiresAt?.seconds)).toBe(
      Date.parse('2027-01-01T00:00:00Z') / 1000,
    );
  });

  it("give up a plugin's step past its time, heeded or not", async () => {
    const transport = (await boot()).get(InProcessTransport);
    await expect(
      transport.configure(
        builtin('site'),
        create(ConfigureRequestSchema, { kind: 'page', step: 'stall' }),
      ),
    ).rejects.toThrow();
  });

  it('push no run: a built-in one runs in process, the others go by the Connect client', async () => {
    const transport = (await boot()).get(InProcessTransport);
    const grant = create(RunGrantSchema, { runId: 'r' });
    await expect(transport.sync(builtin('wiki'), grant)).rejects.toThrow(
      ConnectorUnavailableError,
    );
    await expect(
      transport.sync({ ...builtin('wiki'), transport: 'http' }, grant),
    ).rejects.toThrow(ConnectorUnavailableError);
  });
});
