import { ManifestError } from '@app/connector-kit';
import type { ConfigureInput, ManifestJson } from './connector.js';
import {
  Aggregator,
  Connector,
  ContentProcessor,
  ContentUnpacker,
  describe as describeConnector,
} from './decorators.js';
import {
  CONTENT_REFERENCED,
  CONTENT_UNREFERENCED,
  type Message,
} from './messages.js';
import type { RunContext } from './run.js';

const manifest: ManifestJson = {
  connector: 'notes',
  title: 'Notes',
  kinds: [{ id: 'site', title: 'A site of notes' }],
  initiator: 'RUN_INITIATOR_HUB',
  delivery: 'DELIVERY_PULL',
  topType: 'course',
};

// These are checked by tsc (npm run typecheck): every @ts-expect-error must
// stay an error, otherwise the decorators stopped guarding plugin classes,
// and the hub doesn't check again at runtime.
describe('plugin decorators', () => {
  it('fit only classes that implement their kind', () => {
    // @ts-expect-error a connector needs sync()
    @Connector({ manifest })
    class ConnectorWithoutSync {
      async configure() {
        return { error: 'no' };
      }
    }

    // @ts-expect-error a connector needs configure()
    @Connector({ manifest })
    class ConnectorWithoutConfigure {
      async sync() {}
    }

    // @ts-expect-error a processor needs process()
    @ContentProcessor({ name: 'c', version: 1, accepts: ['.pdf'] })
    class ProcessorWithoutProcess {}

    // @ts-expect-error an aggregator needs handle()
    @Aggregator({ name: 'd', topics: [CONTENT_REFERENCED] })
    class AggregatorWithoutHandle {}

    // @ts-expect-error an unpacker needs unpack()
    @ContentUnpacker({ name: 'j', version: 1, accepts: ['.zip'] })
    class UnpackerWithoutUnpack {}

    @Connector({ manifest })
    class Fine {
      async configure(input: ConfigureInput) {
        return { done: { settings: {}, secrets: {}, label: input.kind } };
      }
      async sync(run: RunContext) {
        await run.upsert({ key: 'a', type: 'course' });
      }
    }

    expect([
      ConnectorWithoutSync,
      ConnectorWithoutConfigure,
      ProcessorWithoutProcess,
      AggregatorWithoutHandle,
      UnpackerWithoutUnpack,
      Fine,
    ]).toHaveLength(6);
  });

  it('give a connector the manifest it names, checked', () => {
    @Connector({ manifest })
    class Notes {
      async configure() {
        return { error: 'no' };
      }
      async sync() {}
    }

    expect(describeConnector(new Notes())).toMatchObject({
      connector: 'notes',
      topType: 'course',
    });
    expect(() => Connector({ manifest: { ...manifest, kinds: [] } })).toThrow(
      ManifestError,
    );
    expect(() =>
      describeConnector({ configure: vi.fn(), sync: vi.fn() }),
    ).toThrow(/no @Connector/);
  });

  it('give an aggregator the messages of its topics', () => {
    // @ts-expect-error a topic that doesn't exist
    @Aggregator({ name: 'f', topics: ['course.ingested'] })
    class UnknownTopic {
      async handle() {}
    }

    // @ts-expect-error it listens to item.removed but handles only item.ingested
    @Aggregator({
      name: 'g',
      topics: [CONTENT_REFERENCED, CONTENT_UNREFERENCED],
    })
    class HandlesTooFew {
      async handle(message: Message<typeof CONTENT_REFERENCED>) {
        void message.payload.hash;
      }
    }

    @Aggregator({
      name: 'h',
      topics: [CONTENT_REFERENCED, CONTENT_UNREFERENCED],
    })
    class HandlesBoth {
      async handle(
        message: Message<'content.referenced' | 'content.unreferenced'>,
      ) {
        void message.payload.hash;
      }
    }

    @Aggregator({ name: 'i', topics: [CONTENT_REFERENCED] })
    class HandlesAny {
      async handle(message: Message) {
        void message.topic;
      }
    }

    expect([UnknownTopic, HandlesTooFew, HandlesBoth, HandlesAny]).toHaveLength(
      4,
    );
  });
});
