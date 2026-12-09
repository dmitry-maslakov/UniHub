import {
  CONTENT_REFERENCED,
  CONTENT_UNREFERENCED,
  TEXT_REFERENCED,
  type Message,
} from '@app/plugin-sdk';
import * as catalog from '../../catalog/contracts.js';

// Catalog's events are internal; plugins get the sdk's messages, so the two
// can change apart. A topic with no sdk message isn't for plugins. Every
// catalog event is mapped: one left out doesn't compile.
export function toSdkMessage(topic: string, payload: unknown): Message | null {
  const event = { topic, payload } as catalog.CatalogEvent;
  switch (event.topic) {
    case catalog.CONTENT_REFERENCED:
      return {
        topic: CONTENT_REFERENCED,
        payload: { hash: event.payload.hash },
      };
    case catalog.CONTENT_UNREFERENCED:
      return {
        topic: CONTENT_UNREFERENCED,
        payload: { hash: event.payload.hash },
      };
    case catalog.TEXT_REFERENCED:
      return { topic: TEXT_REFERENCED, payload: { hash: event.payload.hash } };
    default:
      event satisfies never;
      return null;
  }
}
