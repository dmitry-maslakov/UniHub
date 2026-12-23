import { InvalidValueError, MediaType } from '@app/kernel';
import { aggregatorSpec, ProcessorSpec, UnpackerSpec } from './specs.js';

const pdf = MediaType.parse('application/pdf');

describe('ProcessorSpec', () => {
  const spec = ProcessorSpec.of({
    name: 'pdf',
    version: 1,
    accepts: ['.PDF', 'Application/PDF', '.pptx'],
  });

  it('matches a file by extension or media type, in any case', () => {
    expect(spec.match({ name: 'a.pdf', mime: null })).toBe('.PDF');
    expect(spec.match({ name: 'a', mime: pdf })).toBe('Application/PDF');
    expect(spec.match({ name: 'a.txt', mime: null })).toBeNull();
  });

  it('goes by the extension first, the media type being only a hint', () => {
    expect(spec.match({ name: 'slides.PPTX', mime: pdf })).toBe('.pptx');
  });

  it('refuses an entry that is neither an extension nor a media type', () => {
    expect(() =>
      ProcessorSpec.of({ name: 'pdf', version: 1, accepts: ['pdf'] }),
    ).toThrow(new InvalidValueError('accepts entry', 'pdf'));
  });

  it('refuses an extension of two, as a file has its last only', () => {
    expect(() =>
      ProcessorSpec.of({ name: 'tgz', version: 1, accepts: ['.tar.gz'] }),
    ).toThrow(new InvalidValueError('accepts entry', '.tar.gz'));
  });
});

describe('a heavy ProcessorSpec', () => {
  const of = (heavy?: { timeoutMinutes: number }) =>
    ProcessorSpec.of({ name: 'ocr', version: 1, accepts: ['.png'], heavy });

  it('is heavy with a time limit in milliseconds, or else neither', () => {
    expect([of().heavy, of().timeLimitMs]).toEqual([false, null]);
    expect([
      of({ timeoutMinutes: 20 }).heavy,
      of({ timeoutMinutes: 20 }).timeLimitMs,
    ]).toEqual([true, 20 * 60_000]);
  });

  it('refuses a limit that is not a whole number of minutes', () => {
    for (const timeoutMinutes of [0, -5, 1.5, Number.NaN])
      expect(() => of({ timeoutMinutes })).toThrow(
        new InvalidValueError('heavy timeout', String(timeoutMinutes)),
      );
  });
});

describe('UnpackerSpec', () => {
  it("matches as a processor's does, taking its entries as files are matched", () => {
    const spec = UnpackerSpec.of({
      name: 'archives',
      version: 1,
      accepts: ['.ZIP', 'Application/Zip'],
    });

    expect(spec.match({ name: 'labs.zip', mime: null })).toBe('.ZIP');
    expect(spec.takes).toEqual(['.zip', 'application/zip']);
  });
});

describe('plugin specs', () => {
  it("refuse names keys and job ids can't take", () => {
    for (const bad of ['PDF', 'pdf:v2', 'a__b', ''])
      expect(() => aggregatorSpec({ name: bad, topics: [] })).toThrow(
        InvalidValueError,
      );
  });
});
