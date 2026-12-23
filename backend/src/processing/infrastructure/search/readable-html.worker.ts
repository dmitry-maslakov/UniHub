import { parentPort, workerData } from 'node:worker_threads';
import {
  convert,
  type DomNode,
  type FormatCallback,
  type HtmlToTextOptions,
} from 'html-to-text';
import { Parser } from 'htmlparser2';

// Run by officeparser-html-text.ts in a thread of its own. Imports nothing
// of this repo: in tests node runs it as it is, types stripped. HTML past
// the limits below ends the thread with an error before it is built in
// memory.
const { html, url }: { html: string; url?: string | null } = workerData;

const MAX_DEPTH = 100;
// its tags, comments and lines
const MAX_PARTS = 100_000;
// the depths of them all: a line is indented by each list it is in
const MAX_DEPTHS = 1_000_000;
// the addresses of a page's links in all: a relative one gets longer
const MAX_ADDRESS_CHARS = 1_000_000;

function checkLimits() {
  let depth = 0;
  let parts = 0;
  let depths = 0;
  const part = () => {
    parts++;
    depths += depth;
    if (depth > MAX_DEPTH) throw new Error(`nested past ${MAX_DEPTH} levels`);
    if (parts > MAX_PARTS || depths > MAX_DEPTHS)
      throw new Error('too many tags and lines');
  };
  new Parser({
    onopentagname() {
      depth++;
      part();
    },
    onclosetag: () => void depth--,
    ontext(data) {
      for (
        let at = data.indexOf('\n');
        at >= 0;
        at = data.indexOf('\n', at + 1)
      )
        part();
    },
    oncomment: part,
    onprocessinginstruction: part,
  }).end(html);
}

// Where a link leads, as a reader is shown it: null for a place on the page,
// a script, data, or a relative address of a page whose own isn't known
function addressOf(href = '') {
  if (!href.trim() || href.trim().startsWith('#')) return null;
  const at = URL.parse(href, url ?? undefined);
  if (!at || /^(javascript|vbscript|data):$/.test(at.protocol)) return null;
  return at.protocol === 'mailto:' ? at.pathname : at.href;
}

// an address without what a link's text may leave out of it
const bare = (address: string) =>
  address
    .trim()
    .replace(/^[a-z][a-z\d+.-]*:(\/\/)?/i, '')
    .replace(/\/$/, '')
    .toLowerCase();

const pictureText = ({ attribs }: DomNode) =>
  attribs?.alt?.trim() ? `[Image: ${attribs.alt.trim()}]` : '[Image]';

const wordsOf = (node: DomNode): string =>
  node.type === 'text'
    ? (node.data ?? '')
    : node.name === 'img'
      ? pictureText(node)
      : (node.children ?? []).map(wordsOf).join('');

let addressChars = 0;
function addAddress(
  builder: Parameters<FormatCallback>[2],
  words: string,
  address: string,
) {
  addressChars += address.length;
  if (addressChars > MAX_ADDRESS_CHARS)
    throw new Error(`addresses past ${MAX_ADDRESS_CHARS} characters`);
  builder.addInline(words.trim() ? ` (${address})` : ` ${address} `);
}

// its text, then its address unless the text is the address already
const link: FormatCallback = (node, walk, builder) => {
  walk(node.children, builder);
  const address = addressOf(node.attribs.href);
  if (!address) return;
  const words = wordsOf(node);
  if (bare(words) === bare(address)) return;
  addAddress(builder, words, address);
  // the space the link ended with
  if (words.trimEnd() !== words) builder.addInline(' ');
};

// A video or a page shown inside the post: its title and address, or what it
// holds for a reader who can't be shown it
const embedded: FormatCallback = (node, walk, builder) => {
  const { src, data, title = '' } = node.attribs;
  const sources = (node.children ?? []).filter(({ name }) => name === 'source');
  const address = [src, data, ...sources.map(({ attribs }) => attribs?.src)]
    .map((from) => addressOf(from))
    .find(Boolean);
  if (!address) return walk(node.children, builder);
  builder.addInline(title);
  addAddress(builder, title, address);
};

const picture: FormatCallback = (node, _, builder) =>
  builder.addInline(pictureText(node));

// numbers alone, as `type` may ask for letters or a Roman number of any size
const numbered: FormatCallback = (node, walk, builder, options) => {
  delete node.attribs.type;
  if (!/^\d{1,4}$/.test(node.attribs.start ?? '')) delete node.attribs.start;
  builder.options.formatters!.orderedList!(node, walk, builder, options);
};

// a table's rows, whatever they are wrapped in; a cell in none is one
const rowsOf = (node: DomNode): DomNode[][] =>
  (node.children ?? []).flatMap((child) => {
    if (child.name === 'caption') return [];
    if (child.name === 'tr') return [child.children.filter(isCell)];
    return isCell(child) ? [[child]] : rowsOf(child);
  });
const isCell = ({ name }: DomNode) => name === 'td' || name === 'th';

// A row a line, its cells apart by a bar; one with a cell of several lines
// (a table that lays a page out) has them one under another
const table: FormatCallback = (node, walk, builder) => {
  const rows = rowsOf(node);
  if (!rows.length) return walk(node.children, builder);
  walk(
    node.children.filter(({ name }) => name === 'caption'),
    builder,
  );
  builder.openTable();
  for (const cells of rows) {
    builder.openTableRow();
    for (const cell of cells) {
      builder.openTableCell();
      walk(cell.children, builder);
      builder.closeTableCell();
    }
    builder.closeTableRow();
  }
  builder.closeTable({
    tableToString: (made) =>
      made
        .map((cells) => cells.map(({ text }) => text))
        .map((texts) =>
          texts.some((text) => text.includes('\n'))
            ? texts.filter(Boolean).join('\n')
            : texts.join(' | '),
        )
        .join('\n'),
  });
};

const options: HtmlToTextOptions = {
  wordwrap: false,
  // a non-breaking space too, or a paragraph of one alone is a line
  whitespaceCharacters: ' \t\r\n\f\u200b\u00a0',
  // all of it: a stray <body> isn't where a post starts
  baseElements: { selectors: [] },
  formatters: { link, picture, embedded, numbered, bars: table },
  selectors: [
    { selector: 'head', format: 'skip' },
    { selector: 'a', format: 'link' },
    { selector: 'img', format: 'picture' },
    ...['iframe', 'video', 'audio', 'object', 'embed'].map((selector) => ({
      selector,
      format: 'embedded',
    })),
    { selector: 'ol', format: 'numbered' },
    { selector: 'ul', options: { itemPrefix: '- ' } },
    { selector: 'table', format: 'bars' },
    { selector: 'hr', options: { length: 3 } },
    ...['h1', 'h2', 'h3', 'h4', 'h5', 'h6'].map((selector) => ({
      selector,
      options: { uppercase: false },
    })),
    // a paragraph makes no blank line in an item or a cell
    ...['li > p', 'td > p'].map((selector) => ({
      selector,
      format: 'paragraph',
      options: { leadingLineBreaks: 1, trailingLineBreaks: 1 },
    })),
    // blocks it takes for inline
    ...'address caption dd details dt fieldset figcaption figure summary'
      .split(' ')
      .map((selector) => ({
        selector,
        format: 'block',
        options: { leadingLineBreaks: 1, trailingLineBreaks: 1 },
      })),
  ],
};

checkLimits();
const text = convert(html, options);
// one blank line at most, as empty paragraphs would add their own
parentPort!.postMessage(
  text
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/^\n/, '')
    .trimEnd(),
);
