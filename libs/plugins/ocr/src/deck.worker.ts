import { parentPort, workerData } from 'node:worker_threads';
import { OfficeParser, type OfficeContentNode } from 'officeparser';

// Run by picture-walk.ts in a thread of its own: parses a pptx with
// officeparser (as office-text does, so the slides are numbered alike) and
// finds the pictures on the slides with little text. Imports nothing of this
// repo: in tests node runs it as it is, types stripped.
//
// `{ data }` posts `{ slides, pictures }`: the number of slides, and for each
// slide with under `MIN_TEXT` characters that aren't white space,
// `[slide (1-based), entries]`, the names of its pictures' entries in the
// zip (`MAX_PICTURES` at most, in document order, of the types read), read
// one by one by deck.ts. `{ refused: true }` when it is not a deck that can
// be read, which is the file's fault. No media is inflated here.
const MAX_PICTURES = 6;
const MIN_TEXT = 30;
const EXTENSIONS = /\.(png|jpe?g|gif|webp|tiff?)$/i;
// a deck's XML within the worker's heap (512 MB); its media isn't read
const LIMITS = {
  maxZipEntries: 20_000,
  maxUncompressedBytes: 128 * 1024 * 1024,
};

async function scan(data: Uint8Array) {
  const ast = await OfficeParser.parseOffice(Buffer.from(data), {
    ignoreNotes: true,
    decompressionLimits: LIMITS,
  });
  if (ast.type !== 'pptx') throw new Error('not a pptx');
  let slides = 0;
  const pictures: [number, string[]][] = [];
  for (const slide of ast.content) {
    const number = slide.type === 'slide' && slide.metadata?.slideNumber;
    if (!number) continue;
    slides = Math.max(slides, number);
    let text = '';
    const names: string[] = [];
    const walk = (node: OfficeContentNode) => {
      if (!node.children?.length) text += node.text ?? '';
      // officeparser names a picture by its file in ppt/media
      const name =
        node.type === 'image' &&
        (node.metadata as { attachmentName?: string } | undefined)
          ?.attachmentName;
      if (name && EXTENSIONS.test(name)) names.push(`ppt/media/${name}`);
      for (const child of node.children ?? []) walk(child);
    };
    walk(slide);
    if (text.replace(/\s/g, '').length >= MIN_TEXT) continue;
    if (names.length) pictures.push([number, names.slice(0, MAX_PICTURES)]);
  }
  return { slides, pictures };
}

const { data }: { data: Uint8Array } = workerData;
// whatever goes wrong in reading the deck is the file's
parentPort!.postMessage(await scan(data).catch(() => ({ refused: true })));
