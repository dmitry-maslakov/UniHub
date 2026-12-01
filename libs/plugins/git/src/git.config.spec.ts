import { gitSettings } from './git.config.js';

const parse = (env: Record<string, string>) => gitSettings.safeParse(env);

describe('gitSettings', () => {
  it('reads the forges, comma or space apart, lower-case, and the defaults', () => {
    expect(
      parse({ GIT_HOSTS: 'GitHub.com, codeberg.org\ngit.example.edu' }).data,
    ).toEqual({
      hosts: ['github.com', 'codeberg.org', 'git.example.edu'],
      cachePath: './data/git',
      keepDays: 7,
      maxFileBytes: 10 * 1024 * 1024,
      maxFiles: 2000,
      maxReadBytes: 1024 * 1024 * 1024,
      maxRepoBytes: 200 * 1024 * 1024,
      userAgent: 'course-sync',
    });
    expect(parse({}).data?.hosts).toEqual([
      'github.com',
      'gitlab.com',
      'codeberg.org',
    ]);
  });

  it('refuses a host that is no host name, and numbers that are none', () => {
    for (const env of [
      { GIT_HOSTS: 'https://github.com' },
      { GIT_HOSTS: 'localhost' },
      { GIT_MAX_FILES: '0' },
      { GIT_MAX_FILE_MB: 'ten' },
    ] as Record<string, string>[])
      expect(parse(env).success, JSON.stringify(env)).toBe(false);
  });
});
