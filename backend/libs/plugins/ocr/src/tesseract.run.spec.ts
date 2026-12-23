import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Logger } from '@nestjs/common';
import { ocrSettings } from './ocr.config.js';
import { Tesseract } from './tesseract.js';

// A stand-in `tesseract` script first on PATH, to see what the real run does
// with a binary that fails, hangs or isn't there.
describe('Tesseract (a fake binary)', () => {
  const path = process.env.PATH;
  let dir: string;
  const script = (body: string) => {
    const file = join(dir, 'tesseract');
    writeFileSync(file, `#!/bin/sh\n${body}\n`);
    chmodSync(file, 0o755);
  };
  const tesseract = (languages = 'eng') =>
    new Tesseract(ocrSettings.parse({ OCR_LANGUAGES: languages }));

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'fake-tesseract-'));
    process.env.PATH = `${dir}:${path}`;
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    process.env.PATH = path;
    rmSync(dir, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  describe('read', () => {
    it('fails when the binary is missing', async () => {
      process.env.PATH = dir; // empty of tesseract

      await expect(tesseract().read(Buffer.from('png'))).rejects.toMatchObject({
        code: 'ENOENT',
      });
    });
  });

  describe('ready', () => {
    const listing = (langs: string[]) =>
      script(
        `echo 'List of available languages in "/x" (${langs.length}):'; ${langs
          .map((l) => `echo ${l};`)
          .join(' ')}`,
      );

    it('names a language that is missing', async () => {
      listing(['eng', 'srp']);

      await expect(
        tesseract('srp_latn+eng,srp=srp+eng').ready(),
      ).rejects.toThrow('srp_latn');
    });

    it('fails when the binary is missing', async () => {
      process.env.PATH = dir;

      await expect(tesseract().ready()).rejects.toMatchObject({
        code: 'ENOENT',
      });
    });
  });
});
