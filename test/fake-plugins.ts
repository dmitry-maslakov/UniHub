import { Readable } from 'node:stream';
import { text } from 'node:stream/consumers';
import { Injectable, Module } from '@nestjs/common';
import {
  Aggregator,
  ContentProcessor,
  ContentUnpacker,
  CONTENT_REFERENCED,
  CONTENT_UNREFERENCED,
  type HandlesMessages,
  type Message,
  type ProcessesContent,
  type ProcessorInput,
  type UnpackerInput,
  type UnpacksContent,
} from '@app/plugin-sdk';

// Plugins the way a real one is written: only @app/plugin-sdk, no hub imports.

@ContentProcessor({ name: 'fake-text', version: 1, accepts: ['.TXT'] })
@Injectable()
export class FakeTextProcessor implements ProcessesContent {
  seen: string[] = [];

  async process(input: ProcessorInput) {
    const content = await text(await input.content());
    this.seen.push(content);
    return { parts: content.split('\f') };
  }
}

@ContentProcessor({
  name: 'fake-pdf',
  version: 1,
  accepts: ['application/pdf', '.pdf'],
})
@Injectable()
export class FakePdfProcessor implements ProcessesContent {
  seen: string[] = [];

  async process(input: ProcessorInput) {
    this.seen.push(input.name);
    return { parts: [] };
  }
}

// backed by a model: its jobs wait in the `models` queue
@ContentProcessor({
  name: 'fake-heavy',
  version: 1,
  accepts: ['.heavy'],
  heavy: { timeoutMinutes: 5 },
})
@Injectable()
export class FakeHeavyProcessor implements ProcessesContent {
  seen: string[] = [];

  async process(input: ProcessorInput) {
    const content = await text(await input.content());
    this.seen.push(content);
    return { parts: [`read: ${content}`] };
  }
}

// Processors of these names that take no file, so none of them runs: a spec
// writes their texts to postgres itself, read as long as they're on.
export function processorsOn(...names: string[]) {
  const processors = names.map((name) => {
    @ContentProcessor({ name, version: 1, accepts: ['.none'] })
    @Injectable()
    class On implements ProcessesContent {
      async process() {
        return { parts: [] };
      }
    }
    return On;
  });
  @Module({ providers: processors })
  class ProcessorsOnModule {}
  return ProcessorsOnModule;
}

// a .bundle is JSON, { path: text }: each path a member holding its text
@ContentUnpacker({ name: 'fake-bundle', version: 1, accepts: ['.bundle'] })
@Injectable()
export class FakeUnpacker implements UnpacksContent {
  async *unpack(input: UnpackerInput) {
    const members: Record<string, string> = JSON.parse(
      await text(await input.content()),
    );
    for (const [path, content] of Object.entries(members))
      yield {
        path,
        size: Buffer.byteLength(content),
        content: Readable.from([Buffer.from(content)]),
      };
  }
}

type ContentMessage = Message<
  typeof CONTENT_REFERENCED | typeof CONTENT_UNREFERENCED
>;

@Aggregator({
  name: 'fake-feed',
  topics: [CONTENT_REFERENCED, CONTENT_UNREFERENCED],
})
@Injectable()
export class FakeAggregator implements HandlesMessages<
  ContentMessage['topic']
> {
  received: ContentMessage[] = [];

  async handle(message: ContentMessage) {
    this.received.push(message);
  }
}

// fails the first time it sees each message
@Aggregator({ name: 'flaky-feed', topics: [CONTENT_REFERENCED] })
@Injectable()
export class FlakyAggregator implements HandlesMessages<
  typeof CONTENT_REFERENCED
> {
  failed = new Set<string>();
  received: Message<typeof CONTENT_REFERENCED>[] = [];

  async handle(message: Message<typeof CONTENT_REFERENCED>) {
    const key = JSON.stringify(message);
    if (!this.failed.has(key)) {
      this.failed.add(key);
      throw new Error('flaky');
    }
    this.received.push(message);
  }
}

@Module({
  providers: [
    FakeTextProcessor,
    FakePdfProcessor,
    FakeUnpacker,
    FakeAggregator,
    FlakyAggregator,
    FakeHeavyProcessor,
  ],
})
export class FakePluginsModule {}
