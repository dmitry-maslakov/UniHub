import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import type { Schemas } from '@/shared/api';
import { renderApp } from './render';
import { refused, server, signedIn } from './server';

const api = (path: string) => `http://localhost:3000/api${path}`;
const TOKEN = 'canvas-secret-token-4711';

const field = (
  over: Partial<Schemas['FieldResponse']>,
): Schemas['FieldResponse'] => ({
  key: 'site',
  label: 'Site',
  description: null,
  type: 'text',
  secret: false,
  required: false,
  options: [],
  ...over,
});

const canvas: Schemas['ConnectorResponse'] = {
  id: 'canvas',
  title: 'Canvas',
  description: 'The school LMS',
  personal: false,
  kinds: [
    {
      id: 'account',
      title: 'Canvas account',
      description: 'Your own account',
      multiple: false,
      stepped: false,
      fields: [
        field({
          key: 'site',
          label: 'School address',
          type: 'url',
          required: true,
        }),
        field({
          key: 'token',
          label: 'Token',
          secret: true,
          required: true,
        }),
        field({
          key: 'term',
          label: 'Term',
          type: 'select',
          options: [
            { value: 'fall', label: 'Fall' },
            { value: 'spring', label: 'Spring' },
          ],
        }),
        field({ key: 'files', label: 'Read files too', type: 'boolean' }),
        field({ key: 'limit', label: 'Courses at most', type: 'number' }),
      ],
    },
  ],
};

const wiki: Schemas['ConnectorResponse'] = {
  id: 'pmwiki',
  title: 'PmWiki',
  description: null,
  personal: true,
  kinds: [
    {
      id: 'wiki',
      title: 'A wiki',
      description: null,
      multiple: true,
      stepped: true,
      fields: [field({ key: 'url', label: 'Wiki address', type: 'url' })],
    },
  ],
};

const connection = (
  over: Partial<Schemas['ConnectionResponse']> = {},
): Schemas['ConnectionResponse'] => ({
  id: 'c1',
  connector: 'canvas',
  kind: 'account',
  label: 'Canvas of ana',
  owner: { type: 'user', id: 'u1' },
  settings: {},
  status: 'active',
  expiresAt: null,
  createdAt: '2026-12-01T10:00:00.000Z',
  perUser: false,
  ...over,
});

const hub = ({
  connections = [] as Schemas['ConnectionResponse'][],
  connectors = [canvas, wiki],
} = {}) => {
  signedIn();
  server.use(
    http.get(api('/connectors'), () => HttpResponse.json(connectors)),
    http.get(api('/me/connections'), () => HttpResponse.json(connections)),
  );
};

const fill = async () => {
  await userEvent.type(
    await screen.findByLabelText(/School address/),
    'canvas.example.edu',
  );
  await userEvent.type(screen.getByLabelText(/Token/), TOKEN);
};

const openCanvas = async () =>
  userEvent.click(
    await screen.findByRole('button', {
      name: 'Connect Canvas account of Canvas',
    }),
  );

describe('connections', () => {
  it('lists the connections with the ones to connect again first, and the expiry', async () => {
    hub({
      connections: [
        connection({ id: 'c1', label: 'Alpha' }),
        connection({
          id: 'c2',
          label: 'Zeta',
          status: 'rejected',
          expiresAt: '2026-12-30T08:00:00.000Z',
        }),
      ],
    });
    renderApp('/connections');

    const list = await screen.findByRole('list', { name: 'Your connections' });
    const rows = within(list).getAllByRole('listitem');
    expect(rows[0]).toHaveTextContent(
      'ZetaNeeds connecting againCanvas, Canvas account · Credential works until Dec 30, 2026',
    );
    expect(rows[1]).toHaveTextContent('AlphaCanvas, Canvas account');
    expect(within(rows[1]!).queryByText('Needs connecting again')).toBeNull();
  });

  it("leaves the user's uploads' connection to My files", async () => {
    hub({
      connections: [
        connection({ id: 'c1', label: 'Alpha' }),
        connection({
          id: 'c2',
          connector: 'uploads',
          kind: 'files',
          label: 'Your files',
          perUser: true,
        }),
      ],
    });
    renderApp('/connections');

    const list = await screen.findByRole('list', { name: 'Your connections' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(1);
    expect(within(list).queryByText('Your files')).toBeNull();
  });

  it('says so when there is nothing yet, and offers the sources by what the connector says', async () => {
    hub();
    renderApp('/connections');

    expect(await screen.findByText('No connections yet')).toBeVisible();
    expect(
      await screen.findByRole('heading', { name: 'Canvas', level: 3 }),
    ).toBeVisible();
    expect(screen.getByText('The school LMS')).toBeVisible();
    expect(screen.getByText(/Run by someone else/)).toBeVisible();
  });

  it('offers nothing of a connector listed with no kind, such as the uploads', async () => {
    hub({
      connectors: [
        canvas,
        {
          id: 'uploads',
          title: 'Your files',
          description: null,
          personal: true,
          kinds: [],
        },
      ],
    });
    renderApp('/connections');

    expect(
      await screen.findByRole('heading', { name: 'Canvas', level: 3 }),
    ).toBeVisible();
    expect(screen.queryByRole('heading', { name: 'Your files' })).toBeNull();
  });

  it('does not offer a kind of one that is connected already', async () => {
    hub({ connections: [connection()] });
    renderApp('/connections');

    expect(
      await screen.findByText(/You have this one connected already/),
    ).toBeVisible();
    expect(
      screen.queryByRole('button', {
        name: 'Connect Canvas account of Canvas',
      }),
    ).toBeNull();
    expect(
      screen.getByRole('button', { name: 'Connect A wiki of PmWiki' }),
    ).toBeVisible();
  });

  it('draws the form from the manifest, asks for what is required and sends nothing before', async () => {
    hub();
    let sent = 0;
    server.use(
      http.post(api('/me/connections/configure'), () => {
        sent += 1;
        return HttpResponse.json({ form: null, connection: connection() });
      }),
    );
    renderApp('/connections');

    await openCanvas();
    expect(await screen.findByLabelText(/School address/)).toBeVisible();
    expect(screen.getByLabelText(/Token/)).toHaveAttribute('type', 'password');
    expect(screen.getByRole('combobox', { name: 'Term' })).toBeVisible();
    expect(
      screen.getByRole('checkbox', { name: 'Read files too' }),
    ).not.toBeChecked();
    await userEvent.type(screen.getByLabelText('Courses at most'), '12x');
    await userEvent.click(screen.getByRole('button', { name: 'Connect' }));

    expect(screen.getAllByText('This is needed')).toHaveLength(2);
    expect(screen.getByText('Enter a number')).toBeVisible();
    expect(sent).toBe(0);
  });

  it('sends the answers once, keeps the secret nowhere, and closes when connected', async () => {
    hub();
    const bodies: unknown[] = [];
    server.use(
      http.post(api('/me/connections/configure'), async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json({ form: null, connection: connection() });
      }),
    );
    const { queryClient } = renderApp('/connections');

    await openCanvas();
    await fill();
    await userEvent.click(screen.getByRole('combobox', { name: 'Term' }));
    await userEvent.click(
      await screen.findByRole('option', { name: 'Spring' }),
    );
    await userEvent.click(
      screen.getByRole('checkbox', { name: 'Read files too' }),
    );
    await userEvent.type(screen.getByLabelText('Courses at most'), '12');
    await userEvent.click(screen.getByRole('button', { name: 'Connect' }));

    expect(await screen.findByText('Connected')).toBeVisible();
    expect(bodies).toEqual([
      {
        connector: 'canvas',
        kind: 'account',
        answers: {
          site: 'canvas.example.edu',
          token: TOKEN,
          term: 'spring',
          files: true,
          limit: 12,
        },
      },
    ]);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.body.innerHTML).not.toContain(TOKEN);
    expect(
      JSON.stringify(
        queryClient
          .getMutationCache()
          .getAll()
          .map((m) => [m.state.variables, m.state.context, m.state.data]),
      ),
    ).not.toContain(TOKEN);
  });

  it('empties the secret the moment it is sent, whatever comes of it, and shows the connector’s words as text', async () => {
    hub();
    server.use(
      http.post(api('/me/connections/configure'), () =>
        refused(
          422,
          'CONFIGURE_REFUSED',
          'Canvas said <b>no</b> to that token',
        ),
      ),
    );
    renderApp('/connections');

    await openCanvas();
    await fill();
    await userEvent.click(screen.getByRole('button', { name: 'Connect' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Canvas said <b>no</b> to that token');
    expect(alert.querySelector('b')).toBeNull();
    expect(screen.getByLabelText(/Token/)).toHaveValue('');
    expect(screen.getByLabelText(/School address/)).toHaveValue(
      'canvas.example.edu',
    );
    expect(document.body.innerHTML).not.toContain(TOKEN);
  });

  it('goes on to the next step with the answers so far, secrets too', async () => {
    hub({ connectors: [wiki] });
    const bodies: unknown[] = [];
    server.use(
      http.post(api('/me/connections/configure'), async ({ request }) => {
        const body = (await request.json()) as { step?: string };
        bodies.push(body);
        return HttpResponse.json(
          body.step
            ? {
                form: null,
                connection: connection({ connector: 'pmwiki', kind: 'wiki' }),
              }
            : {
                form: {
                  step: 'login',
                  title: 'Sign in',
                  text: 'The wiki wants a password.\nUse yours.',
                  fields: [
                    field({
                      key: 'password',
                      label: 'Password',
                      secret: true,
                      required: true,
                    }),
                  ],
                },
                connection: null,
              },
        );
      }),
    );
    renderApp('/connections');

    await userEvent.click(
      await screen.findByRole('button', { name: 'Connect A wiki of PmWiki' }),
    );
    await userEvent.type(
      await screen.findByLabelText('Wiki address'),
      'wiki.example.edu',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));

    expect(await screen.findByText(/The wiki wants a password/)).toBeVisible();
    await userEvent.type(screen.getByLabelText(/Password/), 'hunter2');
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));

    expect(await screen.findByText('Connected')).toBeVisible();
    expect(bodies).toEqual([
      {
        connector: 'pmwiki',
        kind: 'wiki',
        answers: { url: 'wiki.example.edu' },
      },
      {
        connector: 'pmwiki',
        kind: 'wiki',
        step: 'login',
        answers: { url: 'wiki.example.edu', password: 'hunter2' },
      },
    ]);
  });

  it('asks to sign in again when the session is not fresh', async () => {
    hub();
    server.use(
      http.post(api('/me/connections/configure'), () =>
        refused(403, 'SESSION_NOT_FRESH'),
      ),
    );
    renderApp('/connections');

    await openCanvas();
    await fill();
    await userEvent.click(screen.getByRole('button', { name: 'Connect' }));

    expect(
      await screen.findByText(/Sign in again to connect an account/),
    ).toBeVisible();
  });

  it('connects a rejected one again with the form of its kind', async () => {
    hub({ connections: [connection({ status: 'rejected' })] });
    const bodies: unknown[] = [];
    server.use(
      http.post(api('/me/connections/c1/configure'), async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json({ form: null, connection: connection() });
      }),
    );
    renderApp('/connections');

    await userEvent.click(
      await screen.findByRole('button', {
        name: 'Connect Canvas of ana again',
      }),
    );
    await fill();
    await userEvent.click(screen.getByRole('button', { name: 'Connect' }));

    expect(await screen.findByText('Connected')).toBeVisible();
    expect(bodies).toEqual([
      { answers: { site: 'canvas.example.edu', token: TOKEN, files: false } },
    ]);
  });

  it('asks for a run now, and removes after a confirm', async () => {
    hub({ connections: [connection()] });
    const calls: string[] = [];
    server.use(
      http.post(api('/me/connections/c1/sync'), () => {
        calls.push('sync');
        return new HttpResponse(null, { status: 202 });
      }),
      http.delete(api('/me/connections/c1'), () => {
        calls.push('delete');
        return new HttpResponse(null, { status: 204 });
      }),
    );
    renderApp('/connections');

    await userEvent.click(
      await screen.findByRole('button', { name: 'Read Canvas of ana now' }),
    );
    expect(await screen.findByText('Reading it soon')).toBeVisible();
    await userEvent.click(
      screen.getByRole('button', { name: 'Remove Canvas of ana' }),
    );
    expect(calls).toEqual(['sync']);
    await userEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', {
        name: 'Remove',
      }),
    );

    expect(await screen.findByText('Removed')).toBeVisible();
    expect(calls).toEqual(['sync', 'delete']);
  });

  it('takes the old address to Connections', async () => {
    hub();
    const { router } = renderApp('/sources');

    expect(
      await screen.findByRole('heading', { name: 'Connections', level: 1 }),
    ).toBeVisible();
    expect(router.state.location.pathname).toBe('/connections');
  });
});
