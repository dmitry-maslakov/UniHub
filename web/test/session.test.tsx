import { notifications } from '@mantine/notifications';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { delay, http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createQueryClient } from '@/app/entrypoint/query-client';
import { coursesQuery } from '@/entities/course';
import { followUser, sessionQuery } from '@/entities/session';
import { renderApp } from './render';
import { auth, server, session, user } from './server';

const api = (path: string) => `http://localhost:3000/api${path}`;

type Name = 'Ana' | 'Bob';
const sessions = {
  Ana: session,
  Bob: {
    user: { ...user, id: 'u2', name: 'Bob', email: 'bob@uni.test' },
    session: { ...session.session, id: 's2', userId: 'u2' },
  },
};

const folderOf = (name: Name) => ({
  slug: `t~${name}`,
  name: `Folder of ${name}`,
  sources: ['uploads'],
  sourceCourses: [
    {
      id: `top-${name}`,
      space: 'uploads',
      key: name,
      title: `Folder of ${name}`,
      url: null,
      year: null,
      connector: 'uploads',
      via: 'own',
      placedBy: null,
    },
  ],
  mode: 'main',
  defaultMode: 'main',
  modeSet: false,
});

// a hub that answers whoever's session the browser holds
const hub = (first: Name) => {
  const state: { who: Name | null; down: boolean } = {
    who: first,
    down: false,
  };
  const asUser = (answer: (name: Name) => object) => () =>
    state.who
      ? HttpResponse.json(answer(state.who))
      : HttpResponse.json({ statusCode: 401 }, { status: 401 });
  server.use(
    http.get(auth('/get-session'), () =>
      state.down
        ? HttpResponse.json({ message: 'down' }, { status: 500 })
        : HttpResponse.json(state.who && sessions[state.who]),
    ),
    http.post(auth('/sign-in/email'), () => {
      state.who = 'Bob';
      return HttpResponse.json({ redirect: false, token: 't', user });
    }),
    http.get(
      api('/courses'),
      asUser((name) => [folderOf(name)]),
    ),
    http.get(
      api('/courses/:slug/items'),
      asUser(() => []),
    ),
    http.get(
      api('/courses/:slug/files'),
      asUser(() => []),
    ),
    http.get(
      api('/me/connections'),
      asUser(() => []),
    ),
    http.get(
      api('/me/uploads/usage'),
      asUser(() => ({ bytes: 0, items: 0, maxBytes: 1e9, maxItems: 100 })),
    ),
    // an upload that never ends by itself
    http.post(
      api('/me/uploads'),
      () =>
        new HttpResponse(null, {
          status: 201,
          headers: {
            'Tus-Resumable': '1.0.0',
            Location: '/api/me/uploads/up1',
          },
        }),
    ),
    http.patch(api('/me/uploads/:id'), async () => {
      await delay('infinite');
      return new HttpResponse(null, { status: 204 });
    }),
  );
  return state;
};

const signIn = async () => {
  await userEvent.type(await screen.findByLabelText('Email'), 'bob@uni.test');
  await userEvent.type(screen.getByLabelText('Password'), 'pw');
  await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
};

const upload = async () => {
  await userEvent.upload(
    document.querySelector<HTMLInputElement>('input[type="file"]')!,
    new File(['abc'], 'slow.txt'),
  );
  await screen.findByText(/Uploading/);
};

// whether `text` was on the page beside Bob's own menu, at any moment
const watchBeside = (text: string) => {
  let seen = false;
  const observer = new MutationObserver(() => {
    seen ||=
      !!screen.queryByLabelText('Account menu for Bob') &&
      !!document.body.textContent?.includes(text);
  });
  observer.observe(document.body, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
  });
  return () => seen;
};

describe('the session', () => {
  beforeEach(() => void vi.useFakeTimers({ toFake: ['Date'] }));
  afterEach(() => void vi.useRealTimers());

  it('starts the next user of the tab with an empty cache', async () => {
    const state = hub('Ana');
    const { router } = renderApp('/files');
    await screen.findByText('Folder of Ana');
    const seen = watchBeside('Folder of Ana');

    state.who = null;
    vi.setSystemTime(Date.now() + 61_000);
    void router.navigate({ to: '/account' });
    await signIn();

    await screen.findByLabelText('Account menu for Bob');
    void router.navigate({ to: '/files' });
    expect(await screen.findByText('Folder of Bob')).toBeVisible();
    expect(seen()).toBe(false);
  });

  it("drops a request of the user before that hasn't answered yet", async () => {
    const state = hub('Ana');
    const { queryClient } = renderApp('/files');
    await screen.findByText('Folder of Ana');
    const seen = watchBeside('Folder of Ana');
    // one no page shows any more, which can't be aborted
    const queryKey = ['late'];
    let answer: (value: string) => void = () => {};
    const late = queryClient.prefetchQuery({
      queryKey,
      queryFn: () => new Promise<string>((resolve) => (answer = resolve)),
    });

    state.who = 'Bob';
    await queryClient.invalidateQueries(sessionQuery());
    await screen.findByText('Folder of Bob');
    answer('of Ana');
    await late;
    await delay(50);

    expect(queryClient.getQueryData(queryKey)).toBeUndefined();
    expect(seen()).toBe(false);
  });

  it('signs out during an upload without asking, and ends it', async () => {
    const state = hub('Ana');
    server.use(
      http.post(auth('/sign-out'), () => {
        state.who = null;
        return HttpResponse.json({ success: true });
      }),
    );
    const { router } = renderApp('/files');
    await screen.findByText('Folder of Ana');
    await upload();

    await userEvent.click(
      screen.getByLabelText('Account menu for Ana Student'),
    );
    await userEvent.click(
      await screen.findByRole('menuitem', { name: 'Sign out' }),
    );

    expect(await screen.findByLabelText('Email')).toBeVisible();
    expect(router.state.location.pathname).toBe('/sign-in');
    expect(screen.queryByText('Folder of Ana')).toBeNull();
    expect(screen.queryByText(/Uploading/)).toBeNull();
  });

  it('ends the uploads, dialogs and toasts of the user before with their session', async () => {
    const state = hub('Ana');
    const { queryClient } = renderApp('/files');
    await screen.findByText('Folder of Ana');
    await upload();
    await userEvent.click(
      screen.getByRole('button', { name: 'Actions for Folder of Ana' }),
    );
    await userEvent.click(
      await screen.findByRole('menuitem', { name: /Delete/ }),
    );
    await screen.findByRole('dialog', { name: /Folder of Ana/ });
    notifications.show({ message: 'Moved.', autoClose: false });
    await screen.findByText('Moved.');
    const seen = watchBeside('Folder of Ana');

    state.who = 'Bob';
    await queryClient.invalidateQueries(sessionQuery());

    expect(await screen.findByText('Folder of Bob')).toBeVisible();
    expect(seen()).toBe(false);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByText(/Uploading/)).toBeNull();
    // it slides out
    await waitFor(() => expect(screen.queryByText('Moved.')).toBeNull());
  });

  it('reads the session again when another tab finds another user', async () => {
    const state = hub('Ana');
    renderApp('/files');
    await screen.findByText('Folder of Ana');

    state.who = 'Bob';
    const otherTab = createQueryClient();
    const stop = followUser(otherTab);
    await otherTab.fetchQuery(sessionQuery());

    expect(await screen.findByText('Folder of Bob')).toBeVisible();
    stop();
  });

  it('keeps what the user has when the session is read again, or fails to be', async () => {
    const state = hub('Ana');
    const { queryClient } = renderApp('/files');
    await screen.findByText('Folder of Ana');
    await upload();
    const courses = () => queryClient.getQueryData(coursesQuery().queryKey);
    const before = courses();
    expect(before).toBeDefined();

    await queryClient.invalidateQueries(sessionQuery());
    state.down = true;
    await queryClient.invalidateQueries(sessionQuery());

    expect(queryClient.getQueryState(sessionQuery().queryKey)?.status).toBe(
      'error',
    );
    expect(courses()).toBe(before);
    expect(screen.getByText(/Uploading/)).toBeVisible();
  });

  it('takes no answer from before a sign-in for who signed in', async () => {
    const state = hub('Ana');
    state.who = null;
    const { router } = renderApp('/sign-in?next=/files');
    await screen.findByLabelText('Email');
    server.use(
      http.get(
        auth('/get-session'),
        async () => {
          await delay(1500);
          return HttpResponse.json(null);
        },
        { once: true },
      ),
    );
    vi.setSystemTime(Date.now() + 61_000);
    void router.preloadRoute({ to: '/sign-up' });
    await signIn();

    expect(await screen.findByText('Folder of Bob')).toBeVisible();
  });
});
