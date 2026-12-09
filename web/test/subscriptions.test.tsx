import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import type { Schemas } from '@/shared/api';
import { renderApp } from './render';
import { server, signedIn } from './server';

const api = (path: string) => `http://localhost:3000/api${path}`;

const wiki: Schemas['GroupConnectionResponse'] = {
  id: 'g1',
  connector: 'pmwiki',
  kind: 'wiki',
  label: 'Course wiki',
  status: 'active',
  subscribed: false,
};

describe('subscriptions', () => {
  it('lists the connections of the groups with where each stands', async () => {
    signedIn();
    server.use(
      http.get(api('/me/subscriptions'), () =>
        HttpResponse.json([
          wiki,
          { ...wiki, id: 'g2', label: 'Another', subscribed: true },
        ]),
      ),
    );
    renderApp('/subscriptions');

    const list = await screen.findByRole('list', {
      name: 'Sources of your groups',
    });
    const rows = within(list).getAllByRole('listitem');
    expect(rows[0]).toHaveTextContent('AnotherIn your searches');
    expect(rows[1]).toHaveTextContent(
      'Course wikiNot in your searches by default',
    );
    expect(
      within(rows[0]!).getByRole('switch', {
        name: 'Search Another by default',
      }),
    ).toBeChecked();
  });

  it('subscribes and unsubscribes, and reads the list again', async () => {
    signedIn();
    const state = { subscribed: false };
    const calls: string[] = [];
    server.use(
      http.get(api('/me/subscriptions'), () =>
        HttpResponse.json([{ ...wiki, subscribed: state.subscribed }]),
      ),
      http.put(api('/me/subscriptions/g1'), () => {
        calls.push('put');
        state.subscribed = true;
        return new HttpResponse(null, { status: 204 });
      }),
      http.delete(api('/me/subscriptions/g1'), () => {
        calls.push('delete');
        state.subscribed = false;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    renderApp('/subscriptions');

    const toggle = await screen.findByRole('switch', {
      name: 'Search Course wiki by default',
    });
    await userEvent.click(toggle);
    await waitFor(() => expect(toggle).toBeChecked());
    await userEvent.click(toggle);
    await waitFor(() => expect(toggle).not.toBeChecked());
    expect(calls).toEqual(['put', 'delete']);
  });

  it('says so when no group has a source', async () => {
    signedIn();
    server.use(http.get(api('/me/subscriptions'), () => HttpResponse.json([])));
    renderApp('/subscriptions');

    expect(await screen.findByText('Nothing to subscribe to')).toBeVisible();
  });
});
