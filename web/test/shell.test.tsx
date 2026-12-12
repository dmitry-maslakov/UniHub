import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { renderApp } from './render';
import { server, signedIn } from './server';

const api = (path: string) => `http://localhost:3000/api${path}`;

const os = {
  slug: 'os',
  name: 'Operating systems',
  sources: [],
  sourceCourses: [],
  mode: 'main',
  defaultMode: 'main',
  modeSet: false,
};

const hub = () => {
  signedIn();
  server.use(
    http.get(api('/courses'), () => HttpResponse.json([os])),
    http.get(api('/me/connections'), () => HttpResponse.json([])),
    http.get(api('/courses/os/items'), () => HttpResponse.json([])),
    http.get(api('/courses/os/files'), () => HttpResponse.json([])),
  );
};

const openMenu = async () => {
  await userEvent.click(
    await screen.findByRole('button', { name: 'Account menu for Ana Student' }),
  );
  // the menu fades in: it is there to use once its items are
  await screen.findByRole('menuitem', { name: 'Account' });
  return within(document.body);
};

describe('the shell', () => {
  it('lands on My courses', async () => {
    hub();
    const { router } = renderApp('/');

    expect(
      await screen.findByRole('heading', { name: 'My courses', level: 1 }),
    ).toBeVisible();
    expect(router.state.location.pathname).toBe('/');
  });

  it('puts Account, the theme, the language, Privacy and Sign out in the user menu', async () => {
    hub();
    renderApp('/');

    const menu = await openMenu();
    expect(
      menu.getAllByRole('menuitem').map((item) => item.textContent),
    ).toEqual([
      'Account',
      'Light',
      'Dark',
      'Match system',
      'Srpski (latinica)',
      'English',
      'Privacy',
      'Sign out',
    ]);
    // the current theme and language are marked
    expect(menu.getByRole('menuitem', { name: 'English' })).toHaveAttribute(
      'aria-current',
      'true',
    );
    expect(
      menu.getByRole('menuitem', { name: 'Match system' }),
    ).toHaveAttribute('aria-current', 'true');
    expect(menu.getByRole('menuitem', { name: 'Dark' })).not.toHaveAttribute(
      'aria-current',
    );
    expect(menu.getByText('ana@uni.test')).toBeVisible();
    expect(menu.getByText(/^Version /)).toBeVisible();
  });

  it('switches to dark from the user menu and remembers it', async () => {
    hub();
    renderApp('/');

    const menu = await openMenu();
    await userEvent.click(menu.getByRole('menuitem', { name: 'Dark' }));

    expect(document.documentElement).toHaveAttribute(
      'data-mantine-color-scheme',
      'dark',
    );
    expect(localStorage.getItem('mantine-color-scheme-value')).toBe('dark');
  });
});

describe('states', () => {
  it('keeps a list on screen when a refetch of it fails', async () => {
    signedIn();
    let failing = false;
    server.use(
      http.get(api('/courses'), () =>
        failing
          ? HttpResponse.json({ statusCode: 500 }, { status: 500 })
          : HttpResponse.json([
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
      http.get(api('/me/connections'), () => HttpResponse.json([])),
    );
    const { queryClient } = renderApp('/');
    expect(await screen.findByText('Operating systems')).toBeVisible();

    failing = true;
    await queryClient.invalidateQueries({ queryKey: ['get', '/api/courses'] });

    expect(screen.getByText('Operating systems')).toBeVisible();
    expect(screen.queryByText("Couldn't load this")).toBeNull();
  }, 15000);

  it('shows a retry on a list that failed, and loads it again', async () => {
    signedIn();
    let failing = true;
    server.use(
      http.get(api('/courses'), () =>
        failing
          ? HttpResponse.json({ statusCode: 500 }, { status: 500 })
          : HttpResponse.json([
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
      http.get(api('/me/connections'), () => HttpResponse.json([])),
    );
    renderApp('/');

    // a failure is tried twice more before it is shown
    expect(
      await screen.findByText("Couldn't load this", {}, { timeout: 5000 }),
    ).toBeVisible();
    expect(
      screen.getByText(/Something went wrong on UniHub's side/),
    ).toBeVisible();
    failing = false;
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText('Operating systems')).toBeVisible();
    expect(screen.queryByText("Couldn't load this")).toBeNull();
  });

  it('says offline when the network fails', async () => {
    signedIn();
    server.use(
      http.get(api('/courses'), () => HttpResponse.error()),
      http.get(api('/me/connections'), () => HttpResponse.json([])),
    );
    renderApp('/');

    expect(
      await screen.findByText(/You seem to be offline/, {}, { timeout: 5000 }),
    ).toBeVisible();
  });
});

describe('privacy policy', () => {
  it('is open to someone signed out, and says who to write to', async () => {
    const { router } = renderApp('/privacy');

    expect(
      await screen.findByRole('heading', { name: 'Privacy policy' }),
    ).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/privacy');
    expect(screen.getByText('Last updated Dec 12, 2026')).toBeInTheDocument();
    expect(
      screen.getAllByRole('link', {
        name: 'unihub-support@googlegroups.com',
      })[0],
    ).toHaveAttribute('href', 'mailto:unihub-support@googlegroups.com');
  });

  it('is linked from the sign-in page', async () => {
    renderApp('/sign-in');

    expect(
      await screen.findByRole('link', { name: 'Privacy' }),
    ).toHaveAttribute('href', '/privacy');
  });
});
