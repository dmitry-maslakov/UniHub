import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import type { Schemas } from '@/shared/api';
import { renderApp } from './render';
import { refused, server, signedInAsAdmin } from './server';

const api = (path: string) => `http://localhost:3000/api${path}`;

const wikiKind: Schemas['KindResponse'] = {
  id: 'wiki',
  title: 'A wiki',
  description: null,
  multiple: true,
  stepped: false,
  fields: [
    {
      key: 'url',
      label: 'Wiki address',
      description: null,
      type: 'url',
      secret: false,
      required: true,
      options: [],
    },
  ],
};

const connectors: Schemas['AdminConnectorResponse'][] = [
  {
    id: 'canvas',
    transport: 'builtin',
    trust: 'trusted',
    url: null,
    described: true,
    groupKinds: [],
  },
  {
    id: 'pmwiki',
    transport: 'grpc',
    trust: 'trusted',
    url: 'https://pmwiki.example.edu:50051',
    described: true,
    groupKinds: [wikiKind],
  },
];

const wikiConnection: Schemas['ConnectionResponse'] = {
  id: 'w1',
  connector: 'pmwiki',
  kind: 'wiki',
  label: 'Course wiki',
  owner: { type: 'group', id: 'g1' },
  settings: {},
  status: 'active',
  expiresAt: null,
  createdAt: '2026-12-01T10:00:00.000Z',
  perUser: false,
};

const open = (keys: Schemas['ConnectorKeyResponse'][] = []) => {
  signedInAsAdmin();
  server.use(
    http.get(api('/admin/connectors'), () => HttpResponse.json(connectors)),
    http.get(api('/admin/connections'), () =>
      HttpResponse.json([wikiConnection]),
    ),
    http.get(api('/admin/groups'), () =>
      HttpResponse.json([
        { id: 'g1', slug: 'ftn', name: 'FTN', emailDomains: [] },
      ]),
    ),
    http.get(api('/admin/connectors/pmwiki/keys'), () =>
      HttpResponse.json(keys),
    ),
  );
  renderApp('/admin/connections');
};

describe('admin, connections', () => {
  it("lists the groups' connections with the group each is for", async () => {
    open();

    const list = await screen.findByRole('list', {
      name: "Groups' connections",
    });
    expect(within(list).getByRole('listitem')).toHaveTextContent(
      'Course wikipmwiki, A wiki · For FTN',
    );
    expect(
      within(list).getByRole('button', { name: 'Connect Course wiki again' }),
    ).toBeVisible();
  });

  it('lists the connectors, and keys only for the ones that are not built in', async () => {
    open([
      { id: 'k1', createdAt: '2026-12-01T10:00:00.000Z', revokedAt: null },
      {
        id: 'k2',
        createdAt: '2026-11-01T10:00:00.000Z',
        revokedAt: '2026-11-20T10:00:00.000Z',
      },
    ]);

    const list = await screen.findByRole('list', { name: 'Connectors' });
    const rows = within(list).getAllByRole('listitem');
    expect(rows[0]).toHaveTextContent('canvasBuilt in');
    expect(rows[1]).toHaveTextContent('pmwikigRPC');
    expect(
      await screen.findByRole('heading', { name: 'Keys of pmwiki' }),
    ).toBeVisible();
    expect(
      screen.queryByRole('heading', { name: 'Keys of canvas' }),
    ).toBeNull();
    const keys = await screen.findByRole('list', { name: 'Keys of pmwiki' });
    const keyRows = within(keys).getAllByRole('listitem');
    expect(keyRows[0]).toHaveTextContent('Issued Dec 1, 2026Opens the hub');
    expect(keyRows[1]).toHaveTextContent('Revoked Nov 20, 2026');
    expect(within(keyRows[1]!).queryByRole('button')).toBeNull();
  });

  it('shows an issued key once, to copy', async () => {
    open();
    const state = { issued: false };
    server.use(
      http.post(api('/admin/connectors/pmwiki/keys'), () => {
        state.issued = true;
        return HttpResponse.json(
          { id: 'k9', key: 'uhk_secret-key-value' },
          { status: 201 },
        );
      }),
    );

    await userEvent.click(
      await screen.findByRole('button', { name: 'Issue a key for pmwiki' }),
    );

    expect(await screen.findByText('uhk_secret-key-value')).toBeVisible();
    expect(state.issued).toBe(true);
    await userEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.queryByText('uhk_secret-key-value')).toBeNull();
  });

  it('asks to sign in again when issuing needs a fresh session', async () => {
    open();
    server.use(
      http.post(api('/admin/connectors/pmwiki/keys'), () =>
        refused(403, 'SESSION_NOT_FRESH'),
      ),
    );

    await userEvent.click(
      await screen.findByRole('button', { name: 'Issue a key for pmwiki' }),
    );

    expect(
      await screen.findByText(/Sign in again to issue a key/),
    ).toBeVisible();
  });

  it('revokes a key after a confirm', async () => {
    open([
      { id: 'k1', createdAt: '2026-12-01T10:00:00.000Z', revokedAt: null },
    ]);
    const deleted: string[] = [];
    server.use(
      http.delete(api('/admin/connectors/pmwiki/keys/k1'), ({ request }) => {
        deleted.push(new URL(request.url).pathname);
        return new HttpResponse(null, { status: 204 });
      }),
    );

    await userEvent.click(
      await screen.findByRole('button', { name: 'Revoke a key of pmwiki' }),
    );
    expect(deleted).toEqual([]);
    await userEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', {
        name: 'Revoke',
      }),
    );

    expect(await screen.findByText('Revoked')).toBeVisible();
    expect(deleted).toEqual(['/api/admin/connectors/pmwiki/keys/k1']);
  });

  it('connects a source for a group by the group, the connector and the kind', async () => {
    open();
    const bodies: unknown[] = [];
    server.use(
      http.post(api('/admin/connections/configure'), async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json({ form: null, connection: wikiConnection });
      }),
    );

    await userEvent.click(
      await screen.findByRole('combobox', { name: 'Group' }),
    );
    await userEvent.click(await screen.findByRole('option', { name: 'FTN' }));
    await userEvent.click(screen.getByRole('combobox', { name: 'Source' }));
    await userEvent.click(
      await screen.findByRole('option', { name: 'pmwiki' }),
    );
    await userEvent.click(screen.getByRole('combobox', { name: 'Kind' }));
    await userEvent.click(
      await screen.findByRole('option', { name: 'A wiki' }),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Connect…' }));
    await userEvent.type(
      await screen.findByLabelText(/Wiki address/),
      'wiki.example.edu',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Connect' }));

    expect(await screen.findByText('Connected')).toBeVisible();
    expect(bodies).toEqual([
      {
        group: 'g1',
        connector: 'pmwiki',
        kind: 'wiki',
        answers: { url: 'wiki.example.edu' },
      },
    ]);
  });

  it('registers a connector, and says when the name is taken', async () => {
    open();
    const bodies: unknown[] = [];
    server.use(
      http.post(api('/admin/connectors'), async ({ request }) => {
        bodies.push(await request.json());
        return bodies.length === 1
          ? HttpResponse.json({ code: 'CONNECTOR_EXISTS' }, { status: 409 })
          : new HttpResponse(null, { status: 204 });
      }),
    );

    await userEvent.type(await screen.findByLabelText('Name'), 'acs');
    await userEvent.type(
      screen.getByLabelText('Address'),
      'https://acs.example.edu',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Register' }));
    expect(
      await screen.findByText('A connector of that name is there.'),
    ).toBeVisible();

    await userEvent.clear(screen.getByLabelText('Name'));
    await userEvent.type(screen.getByLabelText('Name'), 'acs2');
    await userEvent.click(screen.getByRole('button', { name: 'Register' }));

    expect(await screen.findByText('Registered')).toBeVisible();
    expect(bodies).toEqual([
      { id: 'acs', transport: 'grpc', url: 'https://acs.example.edu' },
      { id: 'acs2', transport: 'grpc', url: 'https://acs.example.edu' },
    ]);
  });
});
