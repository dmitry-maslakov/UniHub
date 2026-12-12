import { parentPort, workerData } from 'node:worker_threads';
import { OfficeParser, type OfficeContentNode } from 'officeparser';

// Run by picture-walk.ts in a thread of its own: parses a pptx with
// officeparser (as office-text does, so the slides are numbered alike) and
// finds the pictures on the slides with little text. Imports nothing of this
// repo: in tests node runs it as it is, types stripped.
//
// `{ data }` posts `{ slides, pictures }`: the number of slides, and for each
// slide with under `MIN_TEXT` characters that aren't white space,
// `[slide (1-based), pictures]`, the bytes of its pictures (`MAX_PICTURES`
// at most, in document order, of the types read). `{ refused: true }` when
// it is not a deck that can be read, which is the file's fault.
const MAX_PICTURES = 6;
const MIN_TEXT = 30;
const TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/tiff',
]);

async function scan(data: Uint8Array) {
  const ast = await OfficeParser.parseOffice(Buffer.from(data), {
    extractAttachments: true,
    ignoreNotes: true,
  });
  if (ast.type !== 'pptx') throw new Error('not a pptx');
  const attachments = new Map(ast.attachments.map((a) => [a.name, a]));
  let slides = 0;
  const pictures: [number, Buffer[]][] = [];
  for (const slide of ast.content) {
    const number = slide.type === 'slide' && slide.metadata?.slideNumber;
    if (!number) continue;
    slides = Math.max(slides, number);
    let text = '';
    const names: string[] = [];
    const walk = (node: OfficeContentNode) => {
      if (!node.children?.length) text += node.text ?? '';
      const name =
        node.type === 'image' &&
        (node.metadata as { attachmentName?: string } | undefined)
          ?.attachmentName;
      if (name) names.push(name);
      for (const child of node.children ?? []) walk(child);
    };
    walk(slide);
    if (text.replace(/\s/g, '').length >= MIN_TEXT) continue;
    const found = names
      .map((name) => attachments.get(name))
      .filter((a) => a?.type === 'image' && TYPES.has(a.mimeType))
      .slice(0, MAX_PICTURES)
      .map((a) => Buffer.from(a!.data, 'base64'));
    if (found.length) pictures.push([number, found]);
  }
  return { slides, pictures };
}

const { data }: { data: Uint8Array } = workerData;
// whatever goes wrong in reading the deck is the file's
parentPort!.postMessage(await scan(data).catch(() => ({ refused: true })));
