import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { i18n } from '@/shared/i18n';
import { renderApp } from './render';
import { server, signedIn } from './server';

const api = (path: string) => `http://localhost:3000/api${path}`;

describe('languages', () => {
  it('switches to Serbian from the user menu, everywhere at once', async () => {
    signedIn();
    server.use(
      http.get(api('/courses'), () => HttpResponse.json([])),
      http.get(api('/me/connections'), () => HttpResponse.json([])),
    );
    renderApp('/');

    await userEvent.click(
      await screen.findByRole('button', {
        name: 'Account menu for Ana Student',
      }),
    );
    await userEvent.click(
      await screen.findByRole('menuitem', { name: 'Srpski (latinica)' }),
    );

    const nav = await screen.findByRole('navigation', {
      name: 'Glavna navigacija',
    });
    expect(
      within(nav)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual([
      'Moji predmeti',
      'Moji fajlovi',
      'Pretraga',
      'Veze',
      'Poveži AI',
    ]);
    expect(
      await screen.findByRole('heading', { name: 'Moji predmeti', level: 1 }),
    ).toBeVisible();
    expect(document.documentElement).toHaveAttribute('lang', 'sr-Latn');
    expect(localStorage.getItem('unihub.language')).toBe('sr-Latn');
  });

  it('puts the Connections page into Serbian, the connector’s own words kept', async () => {
    signedIn();
    await i18n.changeLanguage('sr-Latn');
    server.use(
      http.get(api('/me/connections'), () => HttpResponse.json([])),
      http.get(api('/connectors'), () =>
        HttpResponse.json([
          {
            id: 'canvas',
            title: 'Canvas',
            description: null,
            personal: false,
            kinds: [
              {
                id: 'account',
                title: 'Canvas nalog',
                description: null,
                multiple: false,
                fields: [],
              },
            ],
          },
        ]),
      ),
    );
    renderApp('/connections');

    expect(
      await screen.findByRole('heading', { name: 'Veze', level: 1 }),
    ).toBeVisible();
    expect(
      await screen.findByRole('button', {
        name: 'Poveži Canvas nalog izvora Canvas',
      }),
    ).toBeVisible();
    expect(screen.getByText('Još nema veza')).toBeVisible();
  });
});
