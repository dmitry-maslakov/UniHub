import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { delay, http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { renderApp } from './render';
import { server, signedIn } from './server';

const api = (path: string) => `http://localhost:3000/api${path}`;

const connectors = [
  {
    id: 'canvas',
    title: 'Canvas',
    description: null,
    personal: false,
    kinds: [],
  },
  { id: 'git', title: 'Git', description: null, personal: false, kinds: [] },
  // the user's uploads': listed for its name, nothing of it to connect
  {
    id: 'uploads',
    title: 'Your files',
    description: null,
    personal: true,
    kinds: [],
  },
];
const connection = {
  id: '11111111-1111-4111-8111-111111111111',
  connector: 'canvas',
  kind: 'token',
  label: 'Canvas',
  owner: { type: 'user', id: 'u1' },
  settings: {},
  status: 'active',
  expiresAt: null,
  createdAt: '2026-12-01T10:00:00.000Z',
  perUser: false,
};
const run = (status: string, over = {}) => ({
  id: 'r1',
  connectionId: connection.id,
  trigger: 'schedule',
  status,
  attempt: 1,
  createdAt: '2026-12-09T10:00:00.000Z',
  startedAt: null,
  finishedAt: null,
  upserts: 0,
  blobs: 0,
  bytes: 0,
  expected: null,
  failCode: null,
  failScope: null,
  failMessage: null,
  retryAfter: null,
  ...over,
});
// the connections of the user and the runs of each, by status
const connections = (runs: object[] = [run('succeeded')]) => [
  http.get(api('/connectors'), () => HttpResponse.json(connectors)),
  http.get(api('/me/connections'), () => HttpResponse.json([connection])),
  http.get(api('/me/connections/:id/runs'), () => HttpResponse.json(runs)),
];
const part = (
  connector: string,
  year: number | null,
  via: 'own' | 'group' | 'granted' | 'admin',
) => ({
  space: connector,
  key: `${connector}-os`,
  title: 'Operativni sistemi',
  url: null,
  year,
  connector,
  via,
});
const os = {
  slug: 'canvas~297',
  name: 'Operativni sistemi',
  sources: ['canvas', 'git'],
  sourceCourses: [part('canvas', 2026, 'own'), part('git', null, 'granted')],
  mode: 'main',
  defaultMode: 'main',
  modeSet: false,
  hidden: false,
};
const algo = {
  slug: 'algo',
  name: 'Algoritmi',
  sources: ['canvas'],
  sourceCourses: [part('canvas', 2025, 'group')],
  mode: 'background',
  defaultMode: 'background',
  modeSet: false,
  hidden: false,
};

describe('My courses', () => {
  it('is the home page: one list, each course with its sources by name', async () => {
    signedIn();
    server.use(
      http.get(api('/courses'), () => HttpResponse.json([os])),
      ...connections(),
    );
    renderApp('/');

    expect(
      await screen.findByRole('heading', { name: 'My courses', level: 1 }),
    ).toBeVisible();
    const list = await screen.findByRole('list', { name: 'Your courses' });
    const row = within(list).getByRole('link', { name: /Operativni sistemi/ });
    expect(row).toHaveAttribute('href', '/courses/canvas~297');
    expect(await within(row).findByText('Canvas')).toBeVisible();
    expect(within(row).getByText('Git')).toBeVisible();
    expect(within(row).getByText('2026')).toBeVisible();
  });

  it("names the user's uploads among a course's sources", async () => {
    signedIn();
    server.use(
      http.get(api('/courses'), () =>
        HttpResponse.json([{ ...os, sources: ['canvas', 'uploads'] }]),
      ),
      ...connections(),
    );
    renderApp('/');

    const list = await screen.findByRole('list', { name: 'Your courses' });
    const row = within(list).getByRole('link', { name: /Operativni sistemi/ });
    expect(await within(row).findByText('Your files')).toBeVisible();
    expect(within(row).queryByText('uploads')).toBeNull();
  });

  it('moves a course to the background, a section that opens, and back to its default from there', async () => {
    signedIn();
    const set = new Map<string, string>();
    const net = { ...os, slug: 'canvas~15', name: 'Internet mreže' };
    const changed: string[] = [];
    server.use(
      http.get(api('/courses'), () =>
        HttpResponse.json(
          [os, net].map((c) => ({
            ...c,
            mode: set.get(c.slug) ?? c.defaultMode,
            modeSet: set.has(c.slug),
          })),
        ),
      ),
      ...connections(),
      http.put(api('/courses/:slug/mode'), async ({ params, request }) => {
        const { mode } = (await request.json()) as { mode: string };
        set.set(String(params.slug), mode);
        changed.push(`${mode} ${String(params.slug)}`);
        return new HttpResponse(null, { status: 204 });
      }),
      http.delete(api('/courses/:slug/mode'), ({ params }) => {
        set.delete(String(params.slug));
        changed.push(`reset ${String(params.slug)}`);
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const { router } = renderApp('/');

    const list = await screen.findByRole('list', { name: 'Your courses' });
    expect(
      screen.queryByRole('button', { name: /In the background/ }),
    ).toBeNull();
    await userEvent.click(
      within(list).getByRole('button', {
        name: 'Move Internet mreže (now: On My courses)',
      }),
    );
    expect(
      screen.getByRole('menuitemradio', { name: /On My courses/ }),
    ).toHaveAttribute('aria-checked', 'true');
    expect(screen.queryByRole('menuitem', { name: /Back to/ })).toBeNull();
    await userEvent.click(
      screen.getByRole('menuitemradio', { name: /In the background/ }),
    );

    const toggle = await screen.findByRole('button', {
      name: 'In the background (1)',
    });
    expect(await screen.findByText('Now in the background')).toBeVisible();
    expect(
      within(list).queryByRole('link', { name: /Internet mreže/ }),
    ).toBeNull();
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    // its button went with its row: focus on the next row
    await waitFor(() =>
      expect(
        within(list).getByRole('link', { name: /Operativni sistemi/ }),
      ).toHaveFocus(),
    );
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(router.state.location.search).toEqual({ show: 'background' });
    const background = await screen.findByRole('list', {
      name: 'Courses in the background',
    });
    expect(
      within(background).getByRole('link', { name: /Internet mreže/ }),
    ).toHaveAttribute('href', '/courses/canvas~15');
    expect(screen.getByText(/your AI apps read them/)).toBeVisible();

    await userEvent.click(
      within(background).getByRole('button', {
        name: 'Move Internet mreže (now: In the background)',
      }),
    );
    await userEvent.click(
      screen.getByRole('menuitem', {
        name: 'Back to the default: On My courses',
      }),
    );
    const back = await within(list).findByRole('link', {
      name: /Internet mreže/,
    });
    expect(back).toBeVisible();
    // the last of its section: focus follows it to My courses
    await waitFor(() => expect(back).toHaveFocus());
    expect(
      screen.queryByRole('button', { name: /In the background/ }),
    ).toBeNull();
    expect(router.state.location.search).toEqual({});
    expect(changed).toEqual(['background canvas~15', 'reset canvas~15']);
  });

  it('says so when moving a course fails', async () => {
    signedIn();
    server.use(
      http.get(api('/courses'), () => HttpResponse.json([os])),
      ...connections(),
      http.put(api('/courses/:slug/mode'), () =>
        HttpResponse.json({ statusCode: 500 }, { status: 500 }),
      ),
    );
    renderApp('/');

    await userEvent.click(
      await screen.findByRole('button', {
        name: /^Move Operativni sistemi/,
      }),
    );
    await userEvent.click(
      screen.getByRole('menuitemradio', { name: /In search only/ }),
    );
    expect(
      await screen.findByText("Couldn't move the course. Try again."),
    ).toBeVisible();
  });

  it('points to the courses in the background when none is on My courses', async () => {
    signedIn();
    server.use(
      http.get(api('/courses'), () => HttpResponse.json([algo])),
      ...connections(),
    );
    renderApp('/');

    expect(await screen.findByText('Nothing on My courses yet')).toBeVisible();
    expect(
      screen.getByText(/1 course you read is in the background/),
    ).toBeVisible();
    await userEvent.click(
      screen.getByRole('link', { name: 'Show the courses in the background' }),
    );
    const background = await screen.findByRole('list', {
      name: 'Courses in the background',
    });
    expect(
      within(background).getByRole('link', { name: /Algoritmi/ }),
    ).toBeVisible();
    expect(
      screen.queryByRole('link', {
        name: 'Show the courses in the background',
      }),
    ).toBeNull();
  });

  it('shows a first visit with no course where to connect a source', async () => {
    signedIn();
    server.use(
      http.get(api('/courses'), () => HttpResponse.json([])),
      http.get(api('/connectors'), () => HttpResponse.json(connectors)),
      http.get(api('/me/connections'), () => HttpResponse.json([])),
    );
    renderApp('/');

    expect(await screen.findByText('No courses yet')).toBeVisible();
    expect(
      screen.getByRole('link', { name: 'Connect a source' }),
    ).toHaveAttribute('href', '/sources');
    expect(screen.getByText(/Nothing to read yet/)).toBeVisible();
    expect(screen.queryByText(/for the first time/)).toBeNull();
  });

  it('opens the section the address names, the courses on My courses above it', async () => {
    signedIn();
    const net = {
      ...algo,
      slug: 'net',
      name: 'Mreže',
      mode: 'search',
      modeSet: true,
    };
    server.use(
      http.get(api('/courses'), () => HttpResponse.json([os, algo, net])),
      ...connections(),
    );
    renderApp('/?show=search');

    const list = await screen.findByRole('list', { name: 'Your courses' });
    expect(within(list).getAllByRole('link')).toHaveLength(1);
    expect(
      screen.getByRole('button', { name: 'In search only (1)' }),
    ).toHaveAttribute('aria-expanded', 'true');
    expect(
      within(
        screen.getByRole('list', { name: 'Courses in search only' }),
      ).getByRole('link', { name: /Mreže/ }),
    ).toBeVisible();
    expect(
      screen.getByRole('button', { name: 'In the background (1)' }),
    ).toHaveAttribute('aria-expanded', 'false');
  });

  it('leaves a section that holds nothing out of the address', async () => {
    signedIn();
    server.use(
      http.get(api('/courses'), () => HttpResponse.json([os])),
      ...connections(),
    );
    const { router } = renderApp('/?show=search');

    await screen.findByRole('list', { name: 'Your courses' });
    await waitFor(() => expect(router.state.location.search).toEqual({}));
  });

  it('opens the courses in the background from the old Subscriptions address', async () => {
    signedIn();
    server.use(
      http.get(api('/courses'), () => HttpResponse.json([os, algo])),
      ...connections(),
    );
    const { router } = renderApp('/subscriptions');

    expect(
      await screen.findByRole('list', { name: 'Courses in the background' }),
    ).toBeVisible();
    expect(router.state.location.pathname).toBe('/');
    expect(router.state.location.search).toEqual({ show: 'background' });
  });

  it('says a connection is read for the first time, in place of the courses, and asks again every 30 s', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      signedIn();
      let read = false;
      server.use(
        http.get(api('/courses'), () => HttpResponse.json(read ? [os] : [])),
        http.get(api('/connectors'), () => HttpResponse.json(connectors)),
        http.get(api('/me/connections'), () => HttpResponse.json([connection])),
        http.get(api('/me/connections/:id/runs'), () =>
          HttpResponse.json([run(read ? 'succeeded' : 'running')]),
        ),
      );
      renderApp('/');

      const status = (
        await screen.findByText('Reading your Canvas for the first time')
      ).closest('output')!;
      expect(status).toHaveTextContent(
        'Your courses show up here in a few minutes. You can leave this page open.',
      );
      expect(screen.queryByText(/Nothing to read yet/)).toBeNull();

      read = true;
      await vi.advanceTimersByTimeAsync(30_000);
      const list = await screen.findByRole('list', { name: 'Your courses' });
      expect(
        within(list).getByRole('link', { name: /Operativni sistemi/ }),
      ).toBeVisible();
      expect(
        screen.queryByText('Reading your Canvas for the first time'),
      ).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('asks for the courses once more as the first run ends, whichever answer comes first', async () => {
    signedIn();
    let read = false;
    server.use(
      http.get(api('/courses'), () => HttpResponse.json(read ? [os] : [])),
      http.get(api('/connectors'), () => HttpResponse.json(connectors)),
      http.get(api('/me/connections'), () => HttpResponse.json([connection])),
      http.get(api('/me/connections/:id/runs'), () =>
        HttpResponse.json([run(read ? 'succeeded' : 'queued')]),
      ),
    );
    const { queryClient } = renderApp('/');
    expect(
      await screen.findByText('Reading your Canvas for the first time'),
    ).toBeVisible();

    // the run says it ended before the courses were asked again
    read = true;
    await queryClient.refetchQueries({
      queryKey: ['get', '/api/me/connections/{id}/runs'],
    });

    const list = await screen.findByRole('list', { name: 'Your courses' });
    expect(
      within(list).getByRole('link', { name: /Operativni sistemi/ }),
    ).toBeVisible();
  });

  it('notes a first run above the courses already there', async () => {
    signedIn();
    server.use(
      http.get(api('/courses'), () => HttpResponse.json([os])),
      ...connections([run('running')]),
    );
    renderApp('/');

    const note = await screen.findByText(
      'Reading your Canvas for the first time',
    );
    expect(note.closest('output')).not.toBeNull();
    expect(screen.getByRole('list', { name: 'Your courses' })).toBeVisible();
  });

  it('shows what a source says when its last run failed, with a way to connect again', async () => {
    signedIn();
    server.use(
      http.get(api('/courses'), () => HttpResponse.json([os])),
      ...connections([run('failed', { failCode: 'auth' })]),
    );
    renderApp('/');

    expect(
      await screen.findByRole('heading', { name: 'Your sources' }),
    ).toBeVisible();
    expect(screen.getByText(/The source refused your sign-in/)).toBeVisible();
    expect(screen.getByRole('link', { name: 'Connect again' })).toHaveAttribute(
      'href',
      '/sources',
    );
  });

  it("shows no status for the user's uploads' connection, whose runs are their writes", async () => {
    signedIn();
    server.use(
      http.get(api('/courses'), () => HttpResponse.json([os])),
      http.get(api('/connectors'), () => HttpResponse.json(connectors)),
      http.get(api('/me/connections'), () =>
        HttpResponse.json([
          { ...connection, connector: 'uploads', kind: 'files', perUser: true },
        ]),
      ),
      http.get(api('/me/connections/:id/runs'), () =>
        HttpResponse.json([run('failed', { failCode: 'auth' })]),
      ),
    );
    renderApp('/');

    await screen.findByRole('list', { name: 'Your courses' });
    expect(screen.queryByRole('heading', { name: 'Your sources' })).toBeNull();
  });

  it('shows no status for sources that are up to date', async () => {
    signedIn();
    server.use(
      http.get(api('/courses'), () => HttpResponse.json([os])),
      ...connections([run('succeeded')]),
    );
    renderApp('/');

    await screen.findByRole('list', { name: 'Your courses' });
    expect(screen.queryByRole('heading', { name: 'Your sources' })).toBeNull();
  });

  it('shows no empty state before the connections have answered', async () => {
    signedIn();
    server.use(
      http.get(api('/courses'), () => HttpResponse.json([])),
      http.get(api('/connectors'), () => HttpResponse.json(connectors)),
      http.get(api('/me/connections'), async () => {
        await delay(100);
        return HttpResponse.json([connection]);
      }),
      http.get(api('/me/connections/:id/runs'), () =>
        HttpResponse.json([run('running')]),
      ),
    );
    renderApp('/');

    expect(await screen.findByText('Loading your courses')).toBeVisible();
    expect(screen.queryByText('No courses yet')).toBeNull();
    expect(
      await screen.findByText('Reading your Canvas for the first time'),
    ).toBeVisible();
  });

  it('takes the old courses address home, and keeps the account at its own', async () => {
    signedIn();
    server.use(http.get(api('/courses'), () => HttpResponse.json([])));
    const { router } = renderApp('/courses');

    expect(
      await screen.findByRole('heading', { name: 'My courses', level: 1 }),
    ).toBeVisible();
    expect(router.state.location.pathname).toBe('/');
    await router.navigate({ to: '/account' });
    expect(
      await screen.findByRole('heading', { name: 'Ana Student', level: 1 }),
    ).toBeVisible();
  });
});
