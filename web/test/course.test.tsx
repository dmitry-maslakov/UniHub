import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { i18n } from '@/shared/i18n';
import { leaveTo } from '@/shared/lib';
import {
  courseProcessingQuery,
  PROCESSING_REFRESH,
} from '@/pages/course/api/processing';
import { renderApp } from './render';
import { server, signedIn } from './server';

// the page stays; the browser is sent to the zip
vi.mock('@/shared/lib/leave', () => ({ leaveTo: vi.fn() }));

const api = (path: string) => `http://localhost:3000/api${path}`;

const post = (n: number) => ({
  id: `i${n}`,
  parentId: null,
  type: 'announcement',
  title: `Post ${n}`,
  url: null,
  publishedAt: '2026-11-01T10:00:00.000Z',
  changedAt: null,
  meta: null,
  attrs: null,
  hasText: true,
});

const file = (n: number, hasContent = true, path = 'lectures') => ({
  id: `f${n}`,
  parentId: null,
  type: 'file',
  name: `file-${n}.pdf`,
  path,
  url: null,
  size: 1_400_000,
  mime: 'application/pdf',
  changedAt: null as string | null,
  hasContent,
});

const posts = Array.from({ length: 51 }, (_, i) => post(i + 1));
const offsets: number[] = [];
const fileOffsets: number[] = [];

const setup = (items: unknown[] = posts, files: unknown[] = [file(1)]) => {
  signedIn();
  offsets.length = 0;
  fileOffsets.length = 0;
  server.use(
    http.get(api('/courses'), () =>
      HttpResponse.json([
        {
          slug: 'os',
          name: 'Operating systems',
          sources: [],
          sourceCourses: [],
          mode: 'main',
          defaultMode: 'main',
          modeSet: false,
          hidden: false,
        },
      ]),
    ),
    http.get(api('/courses/os/items'), ({ request }) => {
      const offset = Number(
        new URL(request.url).searchParams.get('offset') ?? 0,
      );
      offsets.push(offset);
      return HttpResponse.json(items.slice(offset, offset + 50));
    }),
    http.get(api('/courses/os/files'), ({ request }) => {
      const query = new URL(request.url).searchParams;
      const offset = Number(query.get('offset') ?? 0);
      const limit = Number(query.get('limit') ?? 50);
      fileOffsets.push(offset);
      return HttpResponse.json(files.slice(offset, offset + limit));
    }),
    http.get(api('/connectors'), () => HttpResponse.json([])),
    http.get(api('/courses/os/processing'), () =>
      HttpResponse.json(processing()),
    ),
  );
};

const processing = (text = 0, pictures = 0, total = 8) => ({
  total,
  waiting: { text, pictures },
});

const manyFiles = (n: number) =>
  Array.from({ length: n }, (_, i) => file(i + 1, true, `folder ${i % 3}`));

describe('a course', () => {
  it('says how far the text is read while any waits', async () => {
    setup();
    server.use(
      http.get(api('/courses/os/processing'), () =>
        HttpResponse.json(processing(3, 3, 8)),
      ),
    );
    renderApp('/courses/os');

    expect(
      await screen.findByText('Still reading this course: 5 of 8 files ready'),
    ).toBeVisible();
    expect(screen.getByRole('progressbar')).toBeVisible();
    expect(screen.queryByText(/pictures are read/)).toBeNull();
  });

  it('says the text is ready, and how many pictures are read, once only pictures wait', async () => {
    setup();
    server.use(
      http.get(api('/courses/os/processing'), () =>
        HttpResponse.json(processing(0, 3, 8)),
      ),
    );
    renderApp('/courses/os');

    expect(
      await screen.findByText(
        'Text is ready; pictures are read in the background: 5 of 8 files done',
      ),
    ).toBeVisible();
  });

  it('is quiet when none wait', async () => {
    setup();
    let asked = false;
    server.use(
      http.get(api('/courses/os/processing'), () => {
        asked = true;
        return HttpResponse.json(processing());
      }),
    );
    renderApp('/courses/os');

    await screen.findByRole('tab', { name: /^Files/ });
    await waitFor(() => expect(asked).toBe(true));
    expect(screen.queryByText(/Still reading/)).toBeNull();
    expect(screen.queryByText(/pictures are read/)).toBeNull();
    expect(screen.queryByRole('progressbar')).toBeNull();
  });

  it('asks again every minute while something waits, and stops when nothing does', () => {
    const { refetchInterval } = courseProcessingQuery('os') as unknown as {
      refetchInterval: (q: { state: { data: unknown } }) => number | false;
    };
    const every = (data: unknown) => refetchInterval({ state: { data } });
    expect(every(processing(1, 0))).toBe(PROCESSING_REFRESH);
    expect(every(processing(0, 1))).toBe(PROCESSING_REFRESH);
    expect(every(processing())).toBe(false);
    expect(every(undefined)).toBe(false);
  });

  it('opens on Files with the folders of a course that has files', async () => {
    setup(posts, [file(1, true, 'Predavanja'), file(2, true, 'Vežbe')]);
    const { router } = renderApp('/courses/os');

    expect(
      await screen.findByRole('tab', { name: 'Files (2)', selected: true }),
    ).toBeVisible();
    const tree = screen.getByRole('navigation', { name: 'Files by folder' });
    expect(within(tree).getByText('Predavanja')).toBeVisible();
    expect(within(tree).getByText('Vežbe')).toBeVisible();
    // Files come first
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual([
      'Files (2)',
      'Posts',
    ]);
    expect(screen.queryByText('Post 1')).toBeNull();
    expect(router.state.location.search).toEqual({});
  });

  it('opens on Posts for a course without files', async () => {
    setup(posts, []);
    renderApp('/courses/os');

    expect(
      await screen.findByRole('tab', { name: 'Posts', selected: true }),
    ).toBeVisible();
    expect(await screen.findByText('Post 1')).toBeVisible();
  });

  it('keeps the tab chosen in the address', async () => {
    setup();
    const { router } = renderApp('/courses/os');

    await userEvent.click(await screen.findByRole('tab', { name: 'Posts' }));
    expect(await screen.findByText('Post 1')).toBeVisible();
    expect(router.state.location.search).toEqual({ tab: 'posts' });

    await userEvent.click(screen.getByRole('tab', { name: /^Files/ }));
    expect(router.state.location.search).toEqual({ tab: 'files' });
  });

  it('shows its posts newest first, each linking to its page', async () => {
    setup();
    renderApp('/courses/os?tab=posts');

    const list = await screen.findByRole('list', { name: 'Posts' });
    const link = within(list).getByRole('link', { name: /Post 1\b/ });
    expect(link).toHaveAttribute('href', '/courses/os/posts/i1');
    expect(link).toHaveTextContent(/Announcement · Nov 1, 2026/);
    // the portal's own link isn't on the row any more
    expect(within(list).queryByText(/On /)).toBeNull();
  });

  it('pages through posts on request', async () => {
    setup();
    renderApp('/courses/os?tab=posts');

    expect(await screen.findByText('Post 50')).toBeVisible();
    expect(screen.queryByText('Post 51')).toBeNull();
    await userEvent.click(
      screen.getByRole('button', { name: 'Show more posts' }),
    );

    expect(await screen.findByText('Post 51')).toBeVisible();
    expect(offsets).toEqual([0, 50]);
    expect(
      screen.queryByRole('button', { name: 'Show more posts' }),
    ).toBeNull();
  });

  it('says when the next page of posts fails, and loads it on retry', async () => {
    setup();
    let failing = true;
    server.use(
      http.get(api('/courses/os/items'), ({ request }) => {
        const offset = Number(
          new URL(request.url).searchParams.get('offset') ?? 0,
        );
        return offset > 0 && failing
          ? HttpResponse.json({ statusCode: 500 }, { status: 500 })
          : HttpResponse.json(posts.slice(offset, offset + 50));
      }),
    );
    renderApp('/courses/os?tab=posts');
    expect(await screen.findByText('Post 50')).toBeVisible();
    await userEvent.click(
      screen.getByRole('button', { name: 'Show more posts' }),
    );

    expect(
      await screen.findByText("Couldn't load this", {}, { timeout: 8000 }),
    ).toBeVisible();
    expect(screen.getByText('Post 50')).toBeVisible();
    failing = false;
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText('Post 51')).toBeVisible();
  }, 20000);

  it('shows files as folders on the Files tab, and opens one in its page', async () => {
    setup(posts, [
      file(1, true, 'Predavanja/2026'),
      { ...file(2), path: 'Predavanja', name: 'plan.pdf' },
      { ...file(3), path: '', name: 'ispit.pdf', mime: null, size: 2300 },
    ]);
    renderApp('/courses/os?tab=files');

    const tree = await screen.findByRole('navigation', {
      name: 'Files by folder',
    });
    expect(screen.getByText('3 files')).toBeVisible();
    const folder = within(tree).getByText('Predavanja');
    expect(within(tree).getByText('2 files')).toBeVisible();
    // the top level starts open, the folders in it closed
    const sub = within(tree).getByText('2026');
    expect(sub).toBeVisible();
    expect(within(tree).getByRole('link', { name: /plan\.pdf/ })).toBeVisible();
    await userEvent.click(sub);
    expect(
      await within(tree).findByRole('link', { name: /file-1\.pdf/ }),
    ).toHaveAttribute('href', '/courses/os/files/f1');
    expect(
      within(tree).getByRole('link', { name: /ispit\.pdf/ }),
    ).toHaveTextContent('2.3 kB');
    // folders first, then the files of the top
    const names = within(tree)
      .getAllByRole('link')
      .map((link) => link.textContent);
    expect(names.at(-1)).toMatch(/ispit\.pdf/);
    await userEvent.click(folder);
    expect(within(tree).queryByText('2026')).not.toBeVisible();
  });

  it('starts the folders closed past eight', async () => {
    setup(
      posts,
      Array.from({ length: 9 }, (_, i) => file(i + 1, true, `folder ${i}`)),
    );
    renderApp('/courses/os');

    const tree = await screen.findByRole('navigation', {
      name: 'Files by folder',
    });
    expect(within(tree).getByText('folder 0')).toBeVisible();
    expect(within(tree).getAllByText('1 file')).toHaveLength(9);
    expect(
      within(tree).queryByRole('link', { name: /file-1\.pdf/ }),
    ).toBeNull();
    // a folder is a button the keyboard reaches
    const folder = within(tree).getByRole('button', {
      name: /folder 1/,
      expanded: false,
    });
    for (let i = 0; i < 20 && document.activeElement !== folder; i++)
      await userEvent.tab();
    expect(folder).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    expect(
      await within(tree).findByRole('link', { name: /file-2\.pdf/ }),
    ).toBeVisible();
  });

  it('opens the top level when there are eight folders, and remembers what the user opens and closes', async () => {
    setup(
      posts,
      Array.from({ length: 8 }, (_, i) => file(i + 1, true, `folder ${i}`)),
    );
    renderApp('/courses/os');

    const tree = await screen.findByRole('navigation', {
      name: 'Files by folder',
    });
    expect(
      within(tree).getByRole('link', { name: /file-1\.pdf/ }),
    ).toBeVisible();
    await userEvent.click(within(tree).getByText('folder 0'));
    expect(
      await within(tree).findByRole('link', {
        name: /file-1\.pdf/,
        hidden: true,
      }),
    ).not.toBeVisible();
    expect(JSON.parse(localStorage.getItem('unihub.course.os.open')!)).toEqual([
      'folder 1',
      'folder 2',
      'folder 3',
      'folder 4',
      'folder 5',
      'folder 6',
      'folder 7',
    ]);

    // the course opened again keeps it, and another course starts afresh
    cleanup();
    renderApp('/courses/os');
    const again = await screen.findByRole('navigation', {
      name: 'Files by folder',
    });
    expect(
      await within(again).findByRole('link', {
        name: /file-1\.pdf/,
        hidden: true,
      }),
    ).not.toBeVisible();
    expect(
      within(again).getByRole('link', { name: /file-2\.pdf/ }),
    ).toBeVisible();
  });

  it('works when the browser keeps nothing', async () => {
    const blocked = () => {
      throw new Error('blocked');
    };
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(blocked);
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(blocked);
    try {
      setup(posts, [file(1, true, 'Predavanja')]);
      renderApp('/courses/os');

      const tree = await screen.findByRole('navigation', {
        name: 'Files by folder',
      });
      await userEvent.click(within(tree).getByText('Predavanja'));
      expect(
        await within(tree).findByRole('link', {
          name: /file-1\.pdf/,
          hidden: true,
        }),
      ).not.toBeVisible();
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('opens an archive in the tree and reads a member', async () => {
    setup(posts, [
      { ...file(1, true, ''), name: 'lab.zip', mime: 'application/zip' },
    ]);
    const asked: string[] = [];
    server.use(
      http.get(api('/files/f1/members'), ({ request }) => {
        asked.push(request.url);
        return HttpResponse.json([
          {
            path: 'src/main.c',
            size: 900,
            mime: 'text/x-c',
            leftOut: null,
            texts: [{ processor: 'plain-text', version: 1, pages: 1 }],
          },
        ]);
      }),
    );
    const { router } = renderApp('/courses/os');

    const tree = await screen.findByRole('navigation', {
      name: 'Files by folder',
    });
    // a row that opens, not a link; members are not asked for until then
    const row = within(tree).getByRole('button', { name: /^lab\.zip/ });
    expect(within(tree).queryByRole('link', { name: /^lab\.zip/ })).toBeNull();
    expect(asked).toEqual([]);
    expect(
      within(tree).getByRole('link', { name: 'Download lab.zip' }),
    ).toHaveAttribute('href', '/api/files/f1/content');
    expect(
      within(tree).getByRole('checkbox', { name: 'Select lab.zip' }),
    ).toBeVisible();

    await userEvent.click(row);
    const member = await within(tree).findByRole('link', { name: /main\.c/ });
    expect(asked).toHaveLength(1);
    expect(member).toHaveAttribute(
      'href',
      '/courses/os/files/f1?member=src%2Fmain.c',
    );
    expect(within(tree).getByText('src')).toBeVisible();

    await userEvent.click(member);
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ member: 'src/main.c' }),
    );
    expect(router.state.location.pathname).toBe('/courses/os/files/f1');
  });

  it('keeps a member ticked in the tree when the file list is read again', async () => {
    const zip = {
      ...file(1, true, ''),
      name: 'lab.zip',
      mime: 'application/zip',
    };
    setup(posts, [zip]);
    server.use(
      http.get(api('/files/f1/members'), () =>
        HttpResponse.json([
          {
            path: 'src/main.c',
            size: 900,
            mime: 'text/x-c',
            leftOut: null,
            texts: [],
          },
        ]),
      ),
    );
    const { queryClient } = renderApp('/courses/os');

    const tree = await screen.findByRole('navigation', {
      name: 'Files by folder',
    });
    await userEvent.click(
      within(tree).getByRole('button', { name: /^lab\.zip/ }),
    );
    await userEvent.click(
      await within(tree).findByRole('checkbox', { name: 'Select main.c' }),
    );
    expect(screen.getByText('1 selected, 900 B')).toBeVisible();

    // a sync added a file: the list comes back as new data
    server.use(
      http.get(api('/courses/os/files'), () =>
        HttpResponse.json([zip, file(2, true, '')]),
      ),
    );
    await queryClient.invalidateQueries();
    expect(await within(tree).findByText('file-2.pdf')).toBeVisible();
    expect(screen.getByText('1 selected, 900 B')).toBeVisible();
  });

  it('says when nothing inside an archive could be read, and when it fails', async () => {
    setup(posts, [
      { ...file(1, true, ''), name: 'lab.zip', mime: 'application/zip' },
    ]);
    let fail = true;
    server.use(
      http.get(api('/files/f1/members'), () =>
        fail ? HttpResponse.json({}, { status: 403 }) : HttpResponse.json([]),
      ),
    );
    renderApp('/courses/os');

    const tree = await screen.findByRole('navigation', {
      name: 'Files by folder',
    });
    await userEvent.click(
      within(tree).getByRole('button', { name: /^lab\.zip/ }),
    );
    const retry = await within(tree).findByRole('button', {
      name: 'Try again',
    });
    fail = false;
    await userEvent.click(retry);
    expect(
      await within(tree).findByText('Nothing inside could be read.'),
    ).toBeVisible();
  });

  it('keeps an archive open as it was left, asking for its members at once', async () => {
    setup(posts, [
      { ...file(1, true, ''), name: 'lab.zip', mime: 'application/zip' },
    ]);
    localStorage.setItem('unihub.course.os.open', '["f1"]');
    let asked = 0;
    server.use(
      http.get(api('/files/f1/members'), () => {
        asked += 1;
        return HttpResponse.json([]);
      }),
    );
    renderApp('/courses/os');

    expect(
      await screen.findByText('Nothing inside could be read.'),
    ).toBeVisible();
    expect(asked).toBe(1);
  });

  it('keeps an archive without content a plain row', async () => {
    setup(posts, [
      { ...file(1, false, ''), name: 'lab.zip', mime: 'application/zip' },
    ]);
    renderApp('/courses/os');

    const tree = await screen.findByRole('navigation', {
      name: 'Files by folder',
    });
    expect(within(tree).getByRole('link', { name: /^lab\.zip/ })).toBeVisible();
    expect(within(tree).queryByRole('button')).toBeNull();
  });

  it('reads every page of files, up to 2,000', async () => {
    setup(posts, manyFiles(450));
    renderApp('/courses/os');

    expect(
      await screen.findByRole('tab', { name: 'Files (450)' }),
    ).toBeVisible();
    // two full pages, then a short one that ends it
    expect(fileOffsets).toEqual([0, 200, 400]);
    expect(screen.queryByText(/Showing the first/)).toBeNull();
  });

  it('stops at 2,000 files, and says so', async () => {
    setup(posts, manyFiles(2100));
    renderApp('/courses/os');

    expect(await screen.findByText(/Showing the first 2,000/)).toBeVisible();
    expect(fileOffsets).toHaveLength(10);
    // a count that may be short isn't put on the tab
    expect(screen.getByRole('tab', { name: 'Files' })).toBeVisible();
  }, 20_000);

  it('says a file without content is not available yet', async () => {
    setup([post(1)], [file(1, false), file(2)]);
    renderApp('/courses/os?tab=files');

    expect(
      await screen.findByText(/1\.4 MB · Not available yet/),
    ).toBeVisible();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('says there is nothing in a tab with nothing in it', async () => {
    setup([], []);
    renderApp('/courses/os?tab=files');

    expect(await screen.findByText('No files yet')).toBeVisible();
    await userEvent.click(screen.getByRole('tab', { name: 'Posts' }));
    expect(await screen.findByText('No posts yet')).toBeVisible();
  });

  describe('downloading several files', () => {
    const asked: unknown[] = [];
    const zipAnswer = () =>
      HttpResponse.json(
        {
          url: '/api/downloads/abc',
          name: 'Operating systems.zip',
          count: 3,
          size: 4_200_000,
        },
        { status: 201 },
      );
    const answerWith = (answer: () => Response = zipAnswer) =>
      server.use(
        http.post(api('/downloads'), async ({ request }) => {
          asked.push(await request.json());
          return answer();
        }),
      );
    const files = [
      file(1, true, 'Predavanja'),
      file(2, true, 'Predavanja'),
      file(3, true, ''),
      file(4, false, ''),
    ];

    it('downloads a folder and a file as one zip', async () => {
      setup(posts, files);
      asked.length = 0;
      answerWith();
      renderApp('/courses/os');

      const box = async (name: string) =>
        screen.findByRole('checkbox', { name });
      const folder = await box('Select everything in Predavanja');
      // a file without content has no box, and no bar before a tick
      expect(
        screen.queryByRole('checkbox', { name: 'Select file-4.pdf' }),
      ).toBeNull();
      expect(
        screen.queryByRole('button', { name: 'Download as ZIP' }),
      ).toBeNull();

      await userEvent.click(folder);
      expect(folder).toBeChecked();
      expect(await box('Select file-1.pdf')).toBeChecked();
      expect(await box('Select file-2.pdf')).toBeChecked();
      expect(screen.getByText('2 selected, 2.8 MB')).toBeVisible();

      // a folder's box follows its files
      await userEvent.click(await box('Select file-1.pdf'));
      expect(folder).toBePartiallyChecked();
      await userEvent.click(await box('Select file-1.pdf'));
      expect(folder).toBeChecked();

      await userEvent.click(await box('Select file-3.pdf'));
      expect(screen.getByText('3 selected, 4.2 MB')).toBeVisible();
      const all = screen.getByRole('checkbox', { name: 'Select all' });
      expect(all).toBeChecked();

      await userEvent.click(
        screen.getByRole('button', { name: 'Download as ZIP' }),
      );

      await waitFor(() =>
        expect(leaveTo).toHaveBeenCalledWith('/api/downloads/abc'),
      );
      expect(asked).toEqual([
        // in the order they were ticked: f1 again after f2
        { items: [{ file: 'f2' }, { file: 'f1' }, { file: 'f3' }] },
      ]);
      // the page stays, with what was ticked
      expect(folder).toBeChecked();
    });

    it('selects all and clears', async () => {
      setup(posts, files);
      renderApp('/courses/os');

      const all = await screen.findByRole('checkbox', { name: 'Select all' });
      await userEvent.click(all);
      expect(screen.getByText('3 selected, 4.2 MB')).toBeVisible();
      expect(
        screen.getByRole('checkbox', { name: 'Select file-3.pdf' }),
      ).toBeChecked();

      await userEvent.click(screen.getByRole('button', { name: 'Clear' }));
      expect(all).not.toBeChecked();
      expect(screen.queryByText(/selected/)).toBeNull();
    });

    it('keeps what is ticked when the tab is changed and back', async () => {
      setup(posts, files);
      renderApp('/courses/os');

      await userEvent.click(
        await screen.findByRole('checkbox', { name: 'Select file-3.pdf' }),
      );
      await userEvent.click(screen.getByRole('tab', { name: 'Posts' }));
      expect(await screen.findByText('Post 1')).toBeVisible();
      expect(screen.queryByText(/selected/)).toBeNull();
      await userEvent.click(screen.getByRole('tab', { name: /^Files/ }));

      expect(await screen.findByText('1 selected, 1.4 MB')).toBeVisible();
    });

    it('says when it is over a gigabyte', async () => {
      setup(posts, files);
      answerWith(() =>
        HttpResponse.json(
          { statusCode: 422, code: 'DOWNLOAD_TOO_LARGE', message: 'big' },
          { status: 422 },
        ),
      );
      renderApp('/courses/os');

      await userEvent.click(
        await screen.findByRole('checkbox', { name: 'Select file-3.pdf' }),
      );
      await userEvent.click(
        screen.getByRole('button', { name: 'Download as ZIP' }),
      );

      expect(
        await screen.findByText("That's over 1 GB. Pick fewer files."),
      ).toBeVisible();
      expect(leaveTo).not.toHaveBeenCalled();
    });

    it('asks the hub for no more than 500 files', async () => {
      setup(posts, manyFiles(600));
      asked.length = 0;
      answerWith();
      renderApp('/courses/os');

      await userEvent.click(
        await screen.findByRole('checkbox', { name: 'Select all' }),
      );
      await userEvent.click(
        screen.getByRole('button', { name: 'Download as ZIP' }),
      );

      expect(
        await screen.findByText("That's over 500 files. Pick fewer files."),
      ).toBeVisible();
      expect(asked).toEqual([]);
    });

    it('says when a file is no longer there', async () => {
      setup(posts, files);
      answerWith(() => HttpResponse.json({}, { status: 404 }));
      renderApp('/courses/os');

      await userEvent.click(
        await screen.findByRole('checkbox', { name: 'Select file-3.pdf' }),
      );
      await userEvent.click(
        screen.getByRole('button', { name: 'Download as ZIP' }),
      );

      expect(
        await screen.findByText(
          'Some of these files are no longer available. Reload the page.',
        ),
      ).toBeVisible();
    });

    it('says what went wrong with any other failure', async () => {
      setup(posts, files);
      answerWith(() => HttpResponse.json({}, { status: 429 }));
      renderApp('/courses/os');

      await userEvent.click(
        await screen.findByRole('checkbox', { name: 'Select file-3.pdf' }),
      );
      await userEvent.click(
        screen.getByRole('button', { name: 'Download as ZIP' }),
      );

      expect(await screen.findByText(/Too many requests/)).toBeVisible();
    });
  });

  it('shows where the course comes from: each source, how she reads it, and a link to it', async () => {
    setup();
    server.use(
      http.get(api('/courses'), () =>
        HttpResponse.json([
          {
            slug: 'os',
            name: 'Operating systems',
            sources: ['canvas', 'git'],
            sourceCourses: [
              {
                space: 'canvas',
                key: '297',
                title: 'OS',
                url: 'https://canvas.example.edu/courses/297',
                year: 2026,
                connector: 'canvas',
                via: 'own',
              },
              {
                space: 'git',
                key: 'os',
                title: 'Operativni sistemi',
                url: 'javascript:alert(1)',
                year: null,
                connector: 'git',
                via: 'group',
              },
            ],
            mode: 'main',
            defaultMode: 'main',
            modeSet: false,
            hidden: false,
          },
        ]),
      ),
      http.get(api('/connectors'), () =>
        HttpResponse.json([
          {
            id: 'canvas',
            title: 'Canvas',
            description: null,
            personal: false,
            kinds: [],
          },
        ]),
      ),
    );
    renderApp('/courses/os');

    const strip = await screen.findByRole('list', { name: 'Sources' });
    const [canvas, picked] = within(strip).getAllByRole('listitem');
    expect(await within(canvas).findByText('Canvas')).toBeVisible();
    expect(
      within(canvas).getByRole('link', { name: 'OS (2026)' }),
    ).toHaveAttribute('href', 'https://canvas.example.edu/courses/297');
    expect(within(canvas).getByText(/through your connection/)).toBeVisible();
    // a connector the hub doesn't list to her goes by its id, and an address
    // that isn't a web one is no link
    expect(within(picked).getByText('git')).toBeVisible();
    expect(within(picked).queryByRole('link')).toBeNull();
    expect(
      within(picked).getByText(/through one of your groups/),
    ).toBeVisible();
  });

  it('searches the course from its page', async () => {
    setup();
    server.use(
      http.get(api('/search'), () => HttpResponse.json({ results: [] })),
    );
    const { router } = renderApp('/courses/os');

    const field = await screen.findByRole('searchbox', {
      name: 'Search in this course',
    });
    expect(field).toHaveAttribute('placeholder', 'Search its files and posts');
    // nothing, or one character, to search for
    await userEvent.type(field, '   {Enter}');
    expect(router.state.location.pathname).toBe('/courses/os');
    await userEvent.clear(field);
    await userEvent.type(field, 'a{Enter}');
    expect(
      await screen.findByText('Type at least 2 characters to search'),
    ).toBeVisible();
    expect(router.state.location.pathname).toBe('/courses/os');

    await userEvent.clear(field);
    await userEvent.type(field, ' stack {Enter}');
    await waitFor(() => expect(router.state.location.pathname).toBe('/search'));
    expect(router.state.location.search).toEqual({ q: 'stack', course: 'os' });
  });

  it('reads a course in the background by its address, and moves it to My courses from there', async () => {
    setup();
    let mode = 'background';
    const net = () => ({
      slug: 'catalog~net',
      name: 'Računarske mreže',
      sources: ['git'],
      sourceCourses: [
        {
          space: 'git',
          key: 'net',
          title: 'Računarske mreže',
          url: null,
          year: null,
          connector: 'git',
          via: 'group',
        },
      ],
      mode,
      defaultMode: 'background',
      modeSet: mode !== 'background',
      hidden: false,
    });
    server.use(
      http.get(api('/courses/catalog~net'), () => HttpResponse.json(net())),
      http.get(api('/courses/catalog~net/items'), () => HttpResponse.json([])),
      http.get(api('/courses/catalog~net/files'), () => HttpResponse.json([])),
      http.get(api('/courses/catalog~net/processing'), () =>
        HttpResponse.json(processing()),
      ),
      http.put(api('/courses/catalog~net/mode'), async ({ request }) => {
        ({ mode } = (await request.json()) as { mode: string });
        return new HttpResponse(null, { status: 204 });
      }),
    );
    renderApp('/courses/catalog~net');

    expect(
      await screen.findByRole('heading', { name: 'Računarske mreže' }),
    ).toBeVisible();
    const menu = screen.getByRole('button', {
      name: 'In the background: where to keep Računarske mreže',
    });
    expect(menu).toHaveTextContent('In the background');
    await userEvent.click(menu);
    expect(
      screen.getByRole('menuitemradio', { name: /In the background/ }),
    ).toHaveTextContent('Default');
    await userEvent.click(
      screen.getByRole('menuitemradio', { name: /On My courses/ }),
    );
    expect(
      await screen.findByRole('button', {
        name: 'On My courses: where to keep Računarske mreže',
      }),
    ).toBeVisible();
  });

  it('says the course is not found when it is neither in the list nor hers to read', async () => {
    setup();
    server.use(
      http.get(api('/courses/other'), () =>
        HttpResponse.json({ statusCode: 404 }, { status: 404 }),
      ),
    );
    renderApp('/courses/other');

    expect(
      await screen.findByRole('heading', { name: 'Course not found' }),
    ).toBeVisible();
    expect(
      screen.getByRole('link', { name: 'Back to My courses' }),
    ).toHaveAttribute('href', '/');
  });
});

describe('the count of files in Serbian', () => {
  it('has the form each number takes', async () => {
    const count = (n: number) =>
      i18n.t('courses:files.count', { count: n, lng: 'sr-Latn' });
    expect([1, 2, 5, 21].map(count)).toEqual([
      '1 fajl',
      '2 fajla',
      '5 fajlova',
      '21 fajl',
    ]);
  });
});

describe("what's new in a course", () => {
  const NOW = new Date('2026-11-07T12:00:00Z');
  const daysAgo = (n: number) =>
    new Date(NOW.getTime() - n * 86_400_000).toISOString();
  const dated = (n: number, changedAt: string | null, path = 'lectures') => ({
    ...file(n, true, path),
    changedAt,
  });

  // Date alone, so MSW, userEvent and Mantine keep real timers
  beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: NOW }));
  afterEach(() => vi.useRealTimers());

  it('lists every file newest first, the undated last, kept in the address', async () => {
    setup(posts, [
      dated(1, daysAgo(40), 'Vežbe'),
      dated(2, null, 'Predavanja'),
      dated(3, daysAgo(3), 'Predavanja'),
      dated(4, null, ''),
    ]);
    const { router } = renderApp('/courses/os?view=newest');

    const list = await screen.findByRole('navigation', {
      name: 'Files, newest first',
    });
    expect(
      within(list)
        .getAllByRole('link')
        .map((link) => link.getAttribute('href')),
    ).toEqual([
      '/courses/os/files/f3',
      '/courses/os/files/f1',
      '/courses/os/files/f4',
      '/courses/os/files/f2',
    ]);

    await userEvent.click(screen.getByRole('radio', { name: 'By folder' }));
    expect(
      await screen.findByRole('navigation', { name: 'Files by folder' }),
    ).toBeVisible();
    expect(router.state.location.search).toEqual({});

    await userEvent.click(screen.getByRole('radio', { name: 'Newest first' }));
    expect(router.state.location.search).toEqual({ view: 'newest' });

    await userEvent.click(screen.getByRole('tab', { name: 'Posts' }));
    expect(router.state.location.search).toEqual({
      view: 'newest',
      tab: 'posts',
    });
  });

  it('offers no newest-first list for a course whose files have no dates', async () => {
    setup(posts, [file(1), file(2)]);
    renderApp('/courses/os?view=newest');

    expect(
      await screen.findByRole('navigation', { name: 'Files by folder' }),
    ).toBeVisible();
    expect(screen.queryByRole('radiogroup', { name: 'Show files' })).toBeNull();
  });

  it("shows a file's size and date on one line", async () => {
    setup(posts, [dated(1, daysAgo(2)), dated(2, '2025-11-05T12:00:00.000Z')]);
    renderApp('/courses/os?tab=files&view=newest');
    await userEvent.click(
      await screen.findByRole('radio', { name: 'By folder' }),
    );

    const tree = await screen.findByRole('navigation', {
      name: 'Files by folder',
    });
    expect(
      within(tree).getByRole('link', { name: /file-1\.pdf/ }),
    ).toHaveTextContent('1.4 MB · Nov 5');
    expect(
      within(tree).getByRole('link', { name: /file-2\.pdf/ }),
    ).toHaveTextContent('1.4 MB · Nov 5, 2025');
  });
});

describe('course placement', () => {
  const WIKI = '55555555-5555-4555-8555-555555555555';
  const NOTES = '66666666-6666-4666-8666-666666666666';
  const CANVAS = '77777777-7777-4777-8777-777777777777';
  const source = (
    id: string,
    connector: string,
    title: string,
    placedBy: 'admin' | 'you' | null,
    overridden = false,
  ) => ({
    id,
    space: connector,
    key: id,
    title,
    url: null,
    year: null,
    connector,
    via: 'group',
    placedBy,
    overridden,
  });
  const course = (slug: string, name: string, sourceCourses: unknown[]) => ({
    slug,
    name,
    sources: [],
    sourceCourses,
    mode: 'background',
    defaultMode: 'background',
    modeSet: false,
    hidden: false,
  });
  const wiki = course('t~wiki', 'Wiki OS', [
    source(WIKI, 'pmwiki', 'Wiki OS', null),
  ]);
  const os = course('os', 'Operating systems', [
    source(CANVAS, 'canvas', 'OS 2026', 'admin', true),
    source(NOTES, 'uploads', 'OS notes', 'you'),
  ]);
  const algebra = course('t~alg', 'Algebra', [
    source('88888888-8888-4888-8888-888888888888', 'git', 'Algebra', null),
  ]);

  const setUp = () => {
    signedIn();
    const writes: { method: string; path: string; body: unknown }[] = [];
    server.use(
      http.get(api('/courses'), () => HttpResponse.json([wiki, os, algebra])),
      http.get(api('/courses/t~wiki'), () =>
        HttpResponse.json({
          ...wiki,
          suggestedInto: { slug: 'os', name: 'Operating systems', shared: 3 },
        }),
      ),
      http.get(api('/courses/:slug/items'), () => HttpResponse.json([])),
      http.get(api('/courses/:slug/files'), () => HttpResponse.json([])),
      http.get(api('/courses/:slug/processing'), () =>
        HttpResponse.json(processing()),
      ),
      http.get(api('/connectors'), () => HttpResponse.json([])),
      http.put(api('/me/placements/:id'), async ({ request }) => {
        writes.push({
          method: 'PUT',
          path: new URL(request.url).pathname,
          body: await request.json(),
        });
        return new HttpResponse(null, { status: 204 });
      }),
      http.delete(api('/me/placements/:id'), ({ request }) => {
        writes.push({
          method: 'DELETE',
          path: new URL(request.url).pathname,
          body: undefined,
        });
        return new HttpResponse(null, { status: 204 });
      }),
    );
    return writes;
  };

  it('shows a course of its own inside another, the suggested one first, and goes there', async () => {
    const writes = setUp();
    const { router } = renderApp('/courses/t~wiki');

    await userEvent.click(
      await screen.findByRole('button', { name: 'Show inside a course…' }),
    );
    const dialog = await screen.findByRole('dialog', {
      name: 'Show “Wiki OS” inside a course',
    });
    // the list waits for the suggestion
    const field = within(dialog).getByRole('combobox', { name: 'Course' });
    await waitFor(() => expect(field).toBeEnabled());
    await userEvent.click(field);
    expect(within(dialog).getByText('Suggested')).toBeVisible();
    const options = await within(dialog).findAllByRole('option');
    // the suggested one first, with what the two share; itself not offered
    expect(options.map((option) => option.textContent)).toEqual([
      'Operating systems3 shared files',
      'Algebra',
    ]);
    await userEvent.click(options[0]);
    const year = within(dialog).getByRole('textbox', {
      name: 'Academic year',
    });
    await userEvent.type(year, '26');
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Show in course' }),
    );
    expect(
      await within(dialog).findByText(
        'Enter a year from 1901 to 2999, like 2026 for 2026/27.',
      ),
    ).toBeVisible();
    await userEvent.clear(year);
    await userEvent.type(year, '2026');
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Show in course' }),
    );

    expect(
      await screen.findByText('Shown inside Operating systems.'),
    ).toBeVisible();
    await waitFor(() =>
      expect(router.state.location.pathname).toBe('/courses/os'),
    );
    // focus on the page it went to
    await waitFor(() =>
      expect(
        screen.getByRole('heading', { level: 1, name: 'Operating systems' }),
      ).toHaveFocus(),
    );
    expect(writes).toEqual([
      {
        method: 'PUT',
        path: `/api/me/placements/${WIKI}`,
        body: { into: 'os', year: 2026 },
      },
    ]);
  });

  it("drops the user's placement of a course an admin put here", async () => {
    const writes = setUp();
    renderApp('/courses/os');

    await userEvent.click(
      await screen.findByRole('button', {
        name: 'Remove my placement of OS 2026',
      }),
    );
    expect(
      await screen.findByText(
        'Your placement is removed. It stays in Operating systems, where an admin put it.',
      ),
    ).toBeVisible();
    expect(writes).toEqual([
      {
        method: 'DELETE',
        path: `/api/me/placements/${CANVAS}`,
        body: undefined,
      },
    ]);
  });

  it.each([
    [
      'INTO_ITSELF',
      422,
      "A course can't go inside itself, or inside a course that is inside it.",
    ],
    [
      'ADMIN_LINKED',
      422,
      'An admin has put this course in one of their courses, and there it stays.',
    ],
    [
      'TOO_DEEP',
      422,
      'Courses go at most 8 deep inside each other. Choose a course further up.',
    ],
    [
      'NOT_READABLE',
      404,
      'That course is no longer one you read. Reload the page, then try again.',
    ],
  ])('says why it was refused: %s', async (code, status, message) => {
    setUp();
    server.use(
      http.get(api('/courses/t~wiki'), () =>
        HttpResponse.json({ ...wiki, suggestedInto: null }),
      ),
      http.put(api('/me/placements/:id'), () =>
        HttpResponse.json({ statusCode: status, code }, { status }),
      ),
    );
    const { router } = renderApp('/courses/t~wiki');

    await userEvent.click(
      await screen.findByRole('button', { name: 'Show inside a course…' }),
    );
    const dialog = await screen.findByRole('dialog');
    const field = within(dialog).getByRole('combobox', { name: 'Course' });
    await waitFor(() => expect(field).toBeEnabled());
    await userEvent.click(field);
    await userEvent.click(
      await within(dialog).findByRole('option', { name: 'Algebra' }),
    );
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Show in course' }),
    );

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(message);
    expect(router.state.location.pathname).toBe('/courses/t~wiki');
    // cancelled, focus is back on the button that opened it
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Cancel' }),
    );
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Show inside a course…' }),
      ).toHaveFocus(),
    );
  });

  it("says who put a source course here, and takes out the user's own", async () => {
    const writes = setUp();
    let removed = false;
    server.use(
      http.get(api('/courses'), () =>
        HttpResponse.json(
          removed
            ? [
                wiki,
                { ...os, sourceCourses: [os.sourceCourses[0]] },
                algebra,
                course('t~notes', 'OS notes', [
                  source(NOTES, 'uploads', 'OS notes', null),
                ]),
              ]
            : [wiki, os, algebra],
        ),
      ),
      http.delete(api('/me/placements/:id'), ({ request }) => {
        removed = true;
        writes.push({
          method: 'DELETE',
          path: new URL(request.url).pathname,
          body: undefined,
        });
        return new HttpResponse(null, { status: 204 });
      }),
    );
    renderApp('/courses/os');

    const strip = await screen.findByRole('list', { name: 'Sources' });
    const [canvas, notes] = within(strip).getAllByRole('listitem');
    expect(
      within(canvas).getByText(
        'An admin placed this course here, not where you put it.',
      ),
    ).toBeVisible();
    expect(within(canvas).queryByText('Added by you')).toBeNull();
    expect(
      within(canvas).getByRole('button', {
        name: 'Remove my placement of OS 2026',
      }),
    ).toBeVisible();
    expect(within(notes).getByText('Added by you')).toBeVisible();
    // an admin's course is no course of the user's own to place
    expect(
      screen.queryByRole('button', { name: 'Show inside a course…' }),
    ).toBeNull();

    await userEvent.click(
      within(notes).getByRole('button', {
        name: 'Remove OS notes from this course',
      }),
    );
    expect(
      await screen.findByText(
        'Removed from Operating systems. The folder stays in My files.',
      ),
    ).toBeVisible();
    // its row gone, focus on the sources
    await waitFor(() =>
      expect(within(strip).getAllByRole('listitem')).toHaveLength(1),
    );
    expect(within(strip).queryByText('OS notes')).toBeNull();
    await waitFor(() => expect(strip).toHaveFocus());
    expect(writes).toEqual([
      {
        method: 'DELETE',
        path: `/api/me/placements/${NOTES}`,
        body: undefined,
      },
    ]);
  });
});
