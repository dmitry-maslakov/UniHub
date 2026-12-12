import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderApp } from './render';
import { auth, refused, server, signedIn } from './server';

// the apps let in: none, unless a test says so
const noApps = () =>
  server.use(
    http.get(auth('/oauth2/get-consents'), () => HttpResponse.json([])),
  );

describe('Connect AI', () => {
  beforeEach(noApps);

  it('shows the MCP address of this hub, ready to copy', async () => {
    signedIn();
    renderApp('/connect');

    expect(
      await screen.findByRole('heading', {
        name: 'Your UniHub address for AI apps',
      }),
    ).toBeVisible();
    expect(screen.getByText('http://localhost:3000/api/mcp')).toBeVisible();
    expect(
      screen.getByRole('button', { name: 'Copy MCP address' }),
    ).toBeVisible();
  });

  it('lists connected apps by name and host, and revokes one after a confirm', async () => {
    signedIn();
    let consents = [
      {
        id: 'c1',
        clientId: 'https://agent.example/oauth/client.json',
        createdAt: '2026-11-05T09:00:00.000Z',
      },
      {
        id: 'c2',
        clientId: 'https://other.example/client.json',
        createdAt: '2026-11-06T09:00:00.000Z',
      },
    ];
    const revoked: unknown[] = [];
    server.use(
      http.get(auth('/oauth2/get-consents'), () => HttpResponse.json(consents)),
      http.get(auth('/oauth2/public-client'), ({ request }) => {
        const id = new URL(request.url).searchParams.get('client_id');
        return id?.includes('agent')
          ? HttpResponse.json({ client_id: id, client_name: 'Agent' })
          : refused(404, 'NOT_FOUND');
      }),
      http.post(auth('/oauth2/delete-consent'), async ({ request }) => {
        const body = (await request.json()) as { id: string };
        revoked.push(body);
        consents = consents.filter((c) => c.id !== body.id);
        return HttpResponse.json({});
      }),
    );
    renderApp('/connect');

    const list = await screen.findByRole('list', { name: 'Connected apps' });
    const rows = within(list).getAllByRole('listitem');
    // newest first; one that gives no name is named by its host
    expect(rows[0]).toHaveTextContent('other.example');
    expect(rows[1]).toHaveTextContent('Agent');
    expect(rows[1]).toHaveTextContent('agent.example');
    expect(rows[1]).toHaveTextContent('Connected Nov 5, 2026');

    await userEvent.click(
      within(rows[1]!).getByRole('button', { name: 'Revoke Agent' }),
    );
    expect(await screen.findByText('Revoke Agent?')).toBeVisible();
    expect(revoked).toEqual([]);
    await userEvent.click(
      screen.getByRole('button', { name: 'Revoke access' }),
    );

    expect(await screen.findByText('Agent is disconnected.')).toBeVisible();
    expect(revoked).toEqual([{ id: 'c1' }]);
    await vi.waitFor(() =>
      expect(within(list).getAllByRole('listitem')).toHaveLength(1),
    );
  });

  it('sends to sign in, and back, a session that ended meanwhile', async () => {
    signedIn();
    const { router, queryClient } = renderApp('/connect');
    await screen.findByRole('heading', { name: 'Connected apps' });

    server.use(http.get(auth('/get-session'), () => HttpResponse.json(null)));
    await queryClient.invalidateQueries({ queryKey: ['session'] });

    expect(
      await screen.findByRole('heading', { name: 'Sign in to UniHub' }),
    ).toBeVisible();
    expect(router.state.location.search).toEqual({
      next: '/connect',
    });
  });
});
