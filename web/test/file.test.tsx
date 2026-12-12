import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { leaveTo } from '@/shared/lib';
import { renderApp } from './render';
import { server, signedIn } from './server';

// the page stays; the browser is sent to the zip
vi.mock('@/shared/lib/leave', () => ({ leaveTo: vi.fn() }));

const api = (path: string) => `http://localhost:3000/api${path}`;

const details = (over: object = {}) => ({
  id: 'f1',
  portal: 'canvas',
  itemId: null,
  name: 'Lecture 5.pdf',
  path: 'Predavanja',
  url: null,
  size: 1_400_000,
  mime: 'application/pdf',
  changedAt: '2026-11-03T12:00:00.000Z',
  hasContent: true,
  texts: [{ processor: 'office-text', version: 1, pages: 12 }],
  ...over,
});

const member = (over: object = {}) => ({
  path: 'lab/main.c',
  size: 900,
  mime: 'text/x-c',
  leftOut: null,
  texts: [{ processor: 'plain-text', version: 1, pages: 1 }],
  ...over,
});

const asked: URLSearchParams[] = [];
const memberOffsets: number[] = [];

const setup = ({
  file = details(),
  members = [] as unknown[],
  text = (query: URLSearchParams) =>
    HttpResponse.json({
      processor: query.get('processor') ?? 'office-text',
      version: 1,
      pages: 12,
      page: Number(query.get('page') ?? 1),
      text: `text of part ${query.get('page') ?? 1}`,
    }),
} = {}) => {
  signedIn();
  asked.length = 0;
  memberOffsets.length = 0;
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
        },
      ]),
    ),
    http.get(api('/files/f1'), () => HttpResponse.json(file)),
    http.get(api('/files/f1/members'), ({ request }) => {
      const query = new URL(request.url).searchParams;
      const offset = Number(query.get('offset') ?? 0);
      memberOffsets.push(offset);
      return HttpResponse.json(
        members.slice(offset, offset + Number(query.get('limit') ?? 50)),
      );
    }),
    http.get(api('/files/f1/text'), ({ request }) => {
      const query = new URL(request.url).searchParams;
      asked.push(query);
      return text(query);
    }),
  );
};

describe('a file', () => {
  it('reads the part a search found', async () => {
    setup({
      file: details({
        texts: [
          { processor: 'ocr', version: 1, pages: 12 },
          { processor: 'office-text', version: 1, pages: 12 },
        ],
      }),
    });
    renderApp('/courses/os/files/f1?page=3&processor=office-text');

    expect(await screen.findByText('Page 3 of 12')).toBeVisible();
    expect(screen.getByText('text of part 3')).toBeVisible();
    expect(asked.at(-1)?.get('page')).toBe('3');
    expect(asked.at(-1)?.get('processor')).toBe('office-text');
  });

  it('says a text read off a picture was read by machine, and no other', async () => {
    setup({
      file: details({
        texts: [
          { processor: 'office-text', version: 1, pages: 12 },
          { processor: 'ocr', version: 1, pages: 12 },
        ],
      }),
      text: (query) =>
        HttpResponse.json({
          processor: query.get('processor') ?? 'ocr',
          version: 1,
          pages: 12,
          page: 1,
          text: 'a slide',
        }),
    });
    const { router } = renderApp('/courses/os/files/f1');
    const note = 'Read from the picture by machine, so it can have mistakes.';

    expect(await screen.findByText(note)).toBeVisible();

    await router.navigate({
      to: '/courses/$slug/files/$fileId',
      params: { slug: 'os', fileId: 'f1' },
      search: { processor: 'office-text' },
    });
    await waitFor(() => expect(screen.queryByText(note)).toBeNull());
    expect(await screen.findByText('a slide')).toBeVisible();
  });

  it('opens a PDF in a new tab and downloads other types', async () => {
    setup();
    renderApp('/courses/os/files/f1');

    const open = await screen.findByRole('link', { name: 'Open the original' });
    expect(open).toHaveAttribute(
      'href',
      '/api/files/f1/content?disposition=inline',
    );
    expect(open).toHaveAttribute('target', '_blank');
    expect(open).toHaveAttribute('rel', 'noopener noreferrer');
    expect(screen.queryByRole('link', { name: 'Download' })).toBeNull();
  });

  it.each([
    [
      'notes.docx',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    ],
    // a page the browser would run
    ['page.html', 'text/html'],
    ['picture.svg', 'image/svg+xml'],
  ])('downloads %s, never opens it', async (name, mime) => {
    setup({ file: details({ name, mime }) });
    renderApp('/courses/os/files/f1');

    const download = await screen.findByRole('link', { name: 'Download' });
    expect(download).toHaveAttribute('href', '/api/files/f1/content');
    expect(download).not.toHaveAttribute('target');
    expect(
      screen.queryByRole('link', { name: 'Open the original' }),
    ).toBeNull();
  });

  it("lists an archive's members and reads one", async () => {
    setup({
      file: details({
        name: 'lab.zip',
        mime: 'application/zip',
        texts: [],
      }),
      members: [
        member(),
        member({ path: 'lab/data.bin', texts: [], mime: null }),
        member({
          path: 'lab/huge.iso',
          texts: [],
          leftOut: 'TOO_LARGE',
          size: 9e9,
        }),
      ],
      text: (query) =>
        HttpResponse.json({
          processor: query.get('processor') ?? 'plain-text',
          version: 1,
          pages: 1,
          page: 1,
          text: query.get('member') ? 'int main() {}' : 'whole',
        }),
    });
    const { router } = renderApp('/courses/os/files/f1');

    const tree = await screen.findByRole('navigation', {
      name: 'Files in the archive',
    });
    // the folder they sit in, open, and the file with a text a link
    expect(within(tree).getByText('lab')).toBeVisible();
    const text = within(tree).getByRole('link', { name: /main\.c/ });
    expect(text).toHaveAttribute(
      'href',
      '/courses/os/files/f1?member=lab%2Fmain.c',
    );
    expect(text).toHaveTextContent('900 B');
    // no text of its own, but what is inside is shown, not "no text"
    expect(screen.queryByText('No text in this file')).toBeNull();
    const bin =
      within(tree).getByText('data.bin').parentElement!.parentElement!;
    expect(bin).toHaveTextContent('No text');
    expect(within(bin).getByRole('link', { name: 'Download' })).toHaveAttribute(
      'href',
      '/api/files/f1/content?member=lab%2Fdata.bin',
    );
    // left out: its reason, no link and no box
    const huge =
      within(tree).getByText('huge.iso').parentElement!.parentElement!;
    expect(huge).toHaveTextContent('Left out: too large');
    expect(within(huge).queryByRole('link')).toBeNull();
    expect(
      screen.queryByRole('checkbox', { name: 'Select huge.iso' }),
    ).toBeNull();
    expect(
      screen.getByRole('checkbox', { name: 'Select data.bin' }),
    ).toBeVisible();

    await userEvent.click(text);

    expect(
      await screen.findByRole('heading', { level: 1, name: 'main.c' }),
    ).toBeVisible();
    expect(await screen.findByText('int main() {}')).toBeVisible();
    expect(asked.at(-1)?.get('member')).toBe('lab/main.c');
    expect(router.state.location.search).toEqual({ member: 'lab/main.c' });
    // its archive, and a download that is always a download
    expect(screen.getByText(/In lab\.zip/)).toBeVisible();
    expect(screen.getByRole('link', { name: 'Download' })).toHaveAttribute(
      'href',
      '/api/files/f1/content?member=lab%2Fmain.c',
    );
    expect(
      screen.queryByRole('navigation', { name: 'Files in the archive' }),
    ).toBeNull();
    expect(
      screen.getByRole('link', { name: 'Back to lab.zip' }),
    ).toHaveAttribute('href', '/courses/os/files/f1');
  });

  it('stops at 2,000 members, and says so', async () => {
    const many = Array.from({ length: 2100 }, (_, i) =>
      member({ path: `f${i}.c` }),
    );
    setup({
      file: details({ mime: 'application/zip', texts: [] }),
      members: many,
    });
    renderApp('/courses/os/files/f1');

    // two thousand rows take a while to draw
    expect(
      await screen.findByText(
        /Showing the first 2,000/,
        {},
        { timeout: 10_000 },
      ),
    ).toBeVisible();
    expect(memberOffsets).toHaveLength(10);
  }, 20_000);

  it('downloads two members of an archive', async () => {
    const asked: unknown[] = [];
    setup({
      file: details({ name: 'lab.zip', mime: 'application/zip', texts: [] }),
      members: [
        member(),
        member({ path: 'lab/data.bin', texts: [], mime: null, size: 100 }),
        member({ path: 'README.md', size: 50 }),
        member({ path: 'lab/huge.iso', texts: [], leftOut: 'TOO_LARGE' }),
      ],
    });
    server.use(
      http.post(api('/downloads'), async ({ request }) => {
        asked.push(await request.json());
        return HttpResponse.json(
          { url: '/api/downloads/xyz', name: 'lab.zip', count: 2, size: 1000 },
          { status: 201 },
        );
      }),
    );
    renderApp('/courses/os/files/f1');

    const folder = await screen.findByRole('checkbox', {
      name: 'Select everything in lab',
    });
    await userEvent.click(
      screen.getByRole('checkbox', { name: 'Select main.c' }),
    );
    expect(folder).toBePartiallyChecked();
    await userEvent.click(
      screen.getByRole('checkbox', { name: 'Select data.bin' }),
    );
    // the folder's box is checked when all it can tick is
    expect(folder).toBeChecked();
    expect(screen.getByText('2 selected, 1.0 kB')).toBeVisible();

    await userEvent.click(
      screen.getByRole('button', { name: 'Download as ZIP' }),
    );

    await waitFor(() =>
      expect(leaveTo).toHaveBeenCalledWith('/api/downloads/xyz'),
    );
    expect(asked).toEqual([
      {
        items: [
          { file: 'f1', member: 'lab/main.c' },
          { file: 'f1', member: 'lab/data.bin' },
        ],
      },
    ]);
  });

  it("shows an image as the hub's picture of it, with no empty state", async () => {
    setup({
      file: details({ name: 'plot.png', mime: 'image/png', texts: [] }),
    });
    renderApp('/courses/os/files/f1');

    const image = await screen.findByRole('img', { name: 'plot.png' });
    expect(image).toHaveAttribute('src', '/api/files/f1/view');
    expect(screen.queryByText('No text in this file')).toBeNull();
    expect(screen.queryByRole('radio', { name: 'Page' })).toBeNull();
    expect(asked).toEqual([]);
  });

  it('shows no picture of an SVG', async () => {
    setup({
      file: details({
        name: 'logo.svg',
        mime: 'image/svg+xml',
        texts: [],
      }),
    });
    renderApp('/courses/os/files/f1');
    expect(await screen.findByRole('heading', { level: 1 })).toBeVisible();
    expect(screen.queryByRole('img')).toBeNull();
  });

  it("switches a PDF between its text and its pages' pictures, kept in the address", async () => {
    setup();
    const { router } = renderApp('/courses/os/files/f1?page=2');

    expect(await screen.findByText('text of part 2')).toBeVisible();
    expect(
      screen.getByRole('radio', { name: 'Text', checked: true }),
    ).toBeVisible();
    expect(screen.queryByRole('img', { name: /Lecture 5/ })).toBeNull();

    await userEvent.click(screen.getByRole('radio', { name: 'Page' }));
    const image = await screen.findByRole('img', {
      name: 'Lecture 5.pdf, Page 2',
    });
    expect(image).toHaveAttribute('src', '/api/files/f1/view?page=2');
    expect(router.state.location.search).toEqual({ page: '2', show: 'page' });
    expect(screen.queryByText('text of part 2')).toBeNull();

    // the same paging control turns the page
    await userEvent.click(screen.getByRole('button', { name: 'Next part' }));
    expect(
      await screen.findByRole('img', { name: 'Lecture 5.pdf, Page 3' }),
    ).toHaveAttribute('src', '/api/files/f1/view?page=3');

    await userEvent.click(screen.getByRole('radio', { name: 'Text' }));
    expect(await screen.findByText('text of part 3')).toBeVisible();
    expect(router.state.location.search).toEqual({ page: '3' });
  });

  it('says a file is not found', async () => {
    setup();
    server.use(
      http.get(api('/files/f1'), () =>
        HttpResponse.json({ statusCode: 404 }, { status: 404 }),
      ),
    );
    renderApp('/courses/os/files/f1');

    expect(
      await screen.findByRole('heading', { name: 'File not found' }),
    ).toBeVisible();
    expect(
      screen.getByRole('link', { name: 'Back to the course' }),
    ).toHaveAttribute('href', '/courses/os');
  });

  it('goes back to the search it was opened from, kind and typed words too', async () => {
    setup();
    renderApp(
      '/courses/os/files/f1?q=stack&course=os&type=files&from=stack%20OS',
    );

    const back = await screen.findByRole('link', {
      name: 'Back to search results',
    });
    expect(back).toHaveAttribute(
      'href',
      '/search?q=stack&course=os&type=files&from=stack+OS',
    );
  });

  it('shows text as text, never as HTML', async () => {
    setup({
      text: () =>
        HttpResponse.json({
          processor: 'office-text',
          version: 1,
          pages: 1,
          page: 1,
          text: '<img src=x onerror=alert(1)>',
        }),
    });
    renderApp('/courses/os/files/f1');

    expect(
      await screen.findByText('<img src=x onerror=alert(1)>'),
    ).toBeVisible();
    expect(document.querySelector('img')).toBeNull();
  });
});
