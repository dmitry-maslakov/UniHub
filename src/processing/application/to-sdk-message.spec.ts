import {
  CONTENT_REFERENCED,
  CONTENT_UNREFERENCED,
  TEXT_REFERENCED,
} from '@app/plugin-sdk';
import * as catalog from '../../catalog/contracts.js';
import { sha256 } from '../../../test/sha256.js';
import { toSdkMessage } from './to-sdk-message.js';

const hash = sha256('content');

describe('toSdkMessage', () => {
  it("turns each of catalog's events into its sdk message", () => {
    expect(
      [
        catalog.CONTENT_REFERENCED,
        catalog.CONTENT_UNREFERENCED,
        catalog.TEXT_REFERENCED,
      ].map((topic) => toSdkMessage(topic, { hash })),
    ).toEqual([
      { topic: CONTENT_REFERENCED, payload: { hash } },
      { topic: CONTENT_UNREFERENCED, payload: { hash } },
      { topic: TEXT_REFERENCED, payload: { hash } },
    ]);
  });

  it('passes on only what the sdk message has', () => {
    const payload = { hash, internal: true };
    expect(toSdkMessage(catalog.CONTENT_REFERENCED, payload)?.payload).toEqual({
      hash,
    });
  });

  it('has no message for a topic it does not know', () => {
    expect(toSdkMessage('catalog.course-renamed', {})).toBeNull();
  });
});
