import { screen, within } from '@testing-library/react';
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
  via: 'own' | 'subscribed' | 'group' | 'other',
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
  sourceCourses: [part('canvas', 2026, 'own'), part('git', null, 'subscribed')],
  hidden: false,
};
const algo = {
  slug: 'algo',
  name: 'Algoritmi',
  sources: ['canvas'],
  sourceCourses: [part('canvas', 2025, 'group')],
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

  it('hides a course into a list of its own, and shows it again from there', async () => {
    signedIn();
    const hidden = new Set<string>();
    const net = { ...os, slug: 'canvas~15', name: 'Internet mreže' };
    const changed: string[] = [];
    server.use(
      http.get(api('/courses'), () =>
        HttpResponse.json(
          [os, net].map((c) => ({ ...c, hidden: hidden.has(c.slug) })),
        ),
      ),
      ...connections(),
      http.put(api('/courses/:slug/hidden'), ({ params }) => {
        hidden.add(String(params.slug));
        changed.push(`hide ${String(params.slug)}`);
        return new HttpResponse(null, { status: 204 });
      }),
      http.delete(api('/courses/:slug/hidden'), ({ params }) => {
        hidden.delete(String(params.slug));
        changed.push(`show ${String(params.slug)}`);
        return new HttpResponse(null, { status: 204 });
      }),
    );
    renderApp('/');

    const list = await screen.findByRole('list', { name: 'Your courses' });
    expect(screen.queryByRole('heading', { name: 'Hidden' })).toBeNull();
    await userEvent.click(
      within(list).getByRole('button', {
        name: 'Hide Internet mreže from My courses',
      }),
    );

    const hiddenList = await screen.findByRole('list', {
      name: 'Hidden courses',
    });
    expect(
      within(hiddenList).getByRole('link', { name: /Internet mreže/ }),
    ).toHaveAttribute('href', '/courses/canvas~15');
    expect(
      within(list).queryByRole('link', { name: /Internet mreže/ }),
    ).toBeNull();
    expect(
      within(list).getByRole('link', { name: /Operativni/ }),
    ).toBeVisible();
    expect(screen.getByText(/your AI apps read them as before/)).toBeVisible();

    await userEvent.click(
      within(hiddenList).getByRole('button', {
        name: 'Show Internet mreže in My courses',
      }),
    );
    expect(
      await within(list).findByRole('link', { name: /Internet mreže/ }),
    ).toBeVisible();
    expect(screen.queryByRole('heading', { name: 'Hidden' })).toBeNull();
    expect(changed).toEqual(['hide canvas~15', 'show canvas~15']);
  });

  it('says so when every course is hidden, and when hiding one fails', async () => {
    signedIn();
    server.use(
      http.get(api('/courses'), () =>
        HttpResponse.json([{ ...os, hidden: true }]),
      ),
      ...connections(),
      http.delete(api('/courses/:slug/hidden'), () =>
        HttpResponse.json({ statusCode: 500 }, { status: 500 }),
      ),
    );
    renderApp('/');

    expect(
      await screen.findByText(/You hide all of your courses/),
    ).toBeVisible();
    await userEvent.click(
      await screen.findByRole('button', {
        name: 'Show Operativni sistemi in My courses',
      }),
    );
    expect(
      await screen.findByText("Couldn't show the course. Try again."),
    ).toBeVisible();
  });

  it('says what is available, not that all is hidden, when the user has only group courses', async () => {
    signedIn();
    server.use(
      http.get(api('/courses'), () => HttpResponse.json([algo])),
      ...connections(),
    );
    renderApp('/');

    expect(
      await screen.findByText(
        /None of your own yet: 1 course from your groups/,
      ),
    ).toBeVisible();
    expect(screen.queryByText(/You hide all of your courses/)).toBeNull();
    await userEvent.click(
      screen.getByRole('switch', { name: /Show everything available/ }),
    );
    expect(
      await screen.findByRole('link', { name: /Algoritmi/ }),
    ).toBeVisible();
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

  it('shows the own courses, and everything available when asked', async () => {
    signedIn();
    server.use(
      http.get(api('/courses'), () => HttpResponse.json([os, algo])),
      ...connections(),
    );
    renderApp('/');

    const list = await screen.findByRole('list', { name: 'Your courses' });
    expect(
      within(list).getByRole('link', { name: /Operativni sistemi/ }),
    ).toBeVisible();
    expect(within(list).queryByRole('link', { name: /Algoritmi/ })).toBeNull();
    expect(screen.getByText('1 more course from your groups')).toBeVisible();

    await userEvent.click(
      screen.getByRole('switch', { name: /Show everything available/ }),
    );
    expect(
      await within(list).findByRole('link', { name: /Algoritmi/ }),
    ).toBeVisible();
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
