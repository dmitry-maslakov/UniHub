import type { ConnectorTrust } from './connector.js';

const MAX = 500;
const CONTROL = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu;
// anything that reads as an address, with a scheme or a www.
const ADDRESS = /\b(?:[a-z][a-z0-9+.-]*:\/\/|www\.)\S+/gi;
// what markdown or HTML would read as markup
const MARKUP = /[<>[\]`*_#|]/g;

// A connector's words for the person to read (Configure's user_error), as
// plain text on one line, cut short. A personal connector's are someone
// else's code's (connectors-v3.md, §5): no links and no markup either, so
// it can't dress a page of the hub as its own.
export function plainText(message: string, trust: ConnectorTrust) {
  let text = message.replace(CONTROL, ' ');
  if (trust === 'personal')
    text = text.replace(MARKUP, ' ').replace(ADDRESS, '(link)');
  text = text.replace(/\s+/g, ' ').trim();
  if (text.length > MAX) text = `${text.slice(0, MAX - 1)}…`;
  return text || 'the connector refused it';
}
