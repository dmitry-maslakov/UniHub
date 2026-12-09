import {
  listOf,
  parseSection,
  sectionOf,
  websiteSettings,
  type SectionSettings,
} from './website.config.js';

const section = {
  url: 'https://faculty.example.edu',
  name: 'Courses',
  sitemap: '/sitemap.xml',
};
const refused = (answers: Record<string, unknown>) =>
  !parseSection(answers).success;

describe('website settings', () => {
  it('give the requests their defaults, and take them from the environment', () => {
    expect(websiteSettings.parse({})).toEqual({
      userAgent: 'course-sync',
      delayMs: 1000,
      maxRequests: 900,
      maxMs: 45 * 60_000,
    });
    expect(
      websiteSettings.parse({
        WEBSITE_USER_AGENT: 'reader',
        WEBSITE_DELAY_MS: '0',
        WEBSITE_MAX_REQUESTS: '5',
      }),
    ).toEqual({
      userAgent: 'reader',
      delayMs: 0,
      maxRequests: 5,
      maxMs: 45 * 60_000,
    });
    expect(
      websiteSettings.parse({ WEBSITE_DELAY_MS: '', WEBSITE_MAX_REQUESTS: '' }),
    ).toMatchObject({ delayMs: 1000, maxRequests: 900 });
  });

  it('refuse a delay or a budget that is not a number in range', () => {
    for (const rest of [
      { WEBSITE_DELAY_MS: '-1' },
      { WEBSITE_DELAY_MS: 'slow' },
      { WEBSITE_MAX_REQUESTS: '0' },
      { WEBSITE_MAX_MINUTES: '0' },
      { WEBSITE_USER_AGENT: '' },
    ])
      expect(
        websiteSettings.safeParse(rest).success,
        JSON.stringify(rest),
      ).toBe(false);
  });
});

describe('a section’s settings', () => {
  it('take the site as its origin, and give the options their defaults', () => {
    const parsed = parseSection({
      ...section,
      url: 'Faculty.example.edu/news',
    });
    expect(parsed.data).toEqual({
      ...section,
      content: 'main',
      kind: 'page',
      files: false,
    });
  });

  it('leave a field of the form left empty as none', () => {
    expect(
      parseSection({ ...section, include: '', skipFiles: '', revisitDays: '' })
        .data,
    ).toEqual({ ...section, content: 'main', kind: 'page', files: false });
  });

  it('read every option, the patterns as regular expressions', () => {
    const parsed = parseSection({
      ...section,
      include: '^/courses/',
      exclude: 'old',
      content: 'article.body',
      kind: 'notice',
      files: true,
      skipFiles: 'exam',
      revisitDays: '7',
    });
    const read = sectionOf(parsed.data as SectionSettings);
    expect(read.include?.test('/courses/a')).toBe(true);
    expect(read.exclude?.test('/old')).toBe(true);
    expect(read.skipFiles?.test('EXAM.pdf')).toBe(true);
    expect(read).toMatchObject({ content: 'article.body', revisitDays: 7 });
  });

  it('refuse a missing or non-https site', () => {
    expect(refused({ name: 'Courses', sitemap: '/sitemap.xml' })).toBe(true);
    for (const url of [
      '',
      'http://faculty.example.edu',
      'https://faculty.example.edu:8443',
      'https://user@faculty.example.edu',
      'https://10.0.0.1',
    ])
      expect(refused({ ...section, url }), url).toBe(true);
  });

  it('refuse a bad name, sitemap or option, and unknown keys', () => {
    for (const bad of [
      { name: '' },
      { sitemap: 'sitemap.xml' },
      { sitemap: '//elsewhere.example.org/sitemap.xml' },
      { sitemap: '/\\elsewhere.example.org/sitemap.xml' },
      { revisitDays: 0 },
      { revisitDays: 1.5 },
      { files: 'yes' },
      { kind: 'k'.repeat(65) },
      { colour: 'red' },
    ])
      expect(refused({ ...section, ...bad }), JSON.stringify(bad)).toBe(true);
  });

  it('refuse a pattern that is no regular expression', () => {
    for (const key of ['include', 'exclude', 'skipFiles'])
      expect(refused({ ...section, [key]: '(' }), key).toBe(true);
  });

  it('refuse a content that is no selector', () => {
    for (const content of ['div[', ':::'])
      expect(refused({ ...section, content }), content).toBe(true);
  });
});

describe("a section's list", () => {
  const list = (rest: Partial<SectionSettings>) =>
    listOf({ sitemap: '/sitemap.xml', ...rest });

  it('is the sitemap alone for a section that keeps all of it', () => {
    expect(list({})).toBe('/sitemap.xml');
  });

  it('tells sections of one sitemap apart by what they include and exclude', () => {
    const all = [
      list({}),
      list({ include: '^/a' }),
      list({ include: '^/b' }),
      list({ exclude: '^/a' }),
      list({ include: '^/a', exclude: '^/b' }),
    ];
    expect(new Set(all).size).toBe(all.length);
    expect(list({ include: '^/a' })).toBe(list({ include: '^/a' }));
    expect(
      sectionOf(parseSection({ ...section, include: '^/a' }).data!).list,
    ).toBe(list({ include: '^/a' }));
  });
});
