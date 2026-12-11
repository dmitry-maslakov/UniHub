import { render, screen, within } from '@testing-library/react';
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { Providers } from '@/app/entrypoint/providers';
import { createQueryClient } from '@/app/entrypoint/query-client';
import { RunHistory, RunStatus } from '@/widgets/run-status';
import { server, signedIn } from './server';

const api = (path: string) => `http://localhost:3000/api${path}`;
const ID = '11111111-1111-4111-8111-111111111111';

const run = (status: string, over: object = {}) => ({
  id: `r-${status}`,
  connectionId: ID,
  trigger: 'schedule',
  status,
  attempt: 1,
  createdAt: '2026-12-09T10:00:00.000Z',
  startedAt: '2026-12-09T10:00:00.000Z',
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

const runs = (list: object[]) =>
  server.use(
    http.get(api(`/me/connections/${ID}/runs`), () => HttpResponse.json(list)),
  );

function show(widget: 'status' | 'history') {
  signedIn();
  const queryClient = createQueryClient();
  const root = createRootRoute({
    component: () =>
      widget === 'status' ? (
        <RunStatus connectionId={ID} />
      ) : (
        <RunHistory connectionId={ID} />
      ),
  });
  const router = createRouter({
    routeTree: root,
    history: createMemoryHistory({ initialEntries: ['/'] }),
  });
  render(
    <Providers queryClient={queryClient}>
      <RouterProvider router={router} />
    </Providers>,
  );
}

describe('the run status', () => {
  it('says a first run is going, with how far it got', async () => {
    runs([run('running', { upserts: 40, blobs: 3, expected: 100 })]);
    show('status');

    expect(await screen.findByText('Reading')).toBeVisible();
    expect(screen.getByText('Reading for the first time')).toBeVisible();
    expect(
      screen.getByText('Records read: 40 of about 100 · files downloaded: 3'),
    ).toBeVisible();
    expect(
      screen.getByRole('progressbar', { name: 'Progress of the run' }),
    ).toHaveAttribute('aria-valuenow', '40');
  });

  it('counts what a run sent while its connector gives no estimate', async () => {
    runs([run('running', { upserts: 40, blobs: 3 }), run('succeeded')]);
    show('status');

    expect(
      await screen.findByText('Records read so far: 40 · files downloaded: 3'),
    ).toBeVisible();
    expect(screen.queryByText('Reading it for the first time')).toBeNull();
  });

  it('says a refused sign-in asks to connect again', async () => {
    runs([run('failed', { failCode: 'auth', failMessage: 'token expired' })]);
    show('status');

    expect(await screen.findByText('Failed')).toBeVisible();
    expect(screen.getByText(/The source refused your sign-in/)).toBeVisible();
    expect(screen.getByRole('link', { name: 'Connect again' })).toBeVisible();
    expect(screen.getByText('token expired')).toBeVisible();
  });

  it('says another failure without asking to connect again', async () => {
    runs([run('failed', { failCode: 'down' })]);
    show('status');

    expect(
      await screen.findByText(/The source is not answering/),
    ).toBeVisible();
    expect(screen.queryByRole('link', { name: 'Connect again' })).toBeNull();
  });

  it('says a partial run read in part', async () => {
    runs([run('partial', { failMessage: 'one course was forbidden' })]);
    show('status');

    expect(await screen.findByText('Read in part')).toBeVisible();
    expect(screen.getByText('Some of it could not be read.')).toBeVisible();
  });

  it('says a connection is up to date after a run that succeeded', async () => {
    runs([run('succeeded')]);
    show('status');

    expect(await screen.findByText('Up to date')).toBeVisible();
  });
});

describe('the run history', () => {
  it('lists the runs newest first, each with what started it', async () => {
    runs([
      run('succeeded', { id: 'a', trigger: 'manual' }),
      run('failed', { id: 'b', failCode: 'rate_limited' }),
    ]);
    show('history');

    const list = await screen.findByRole('list', {
      name: 'Recent runs of this connection',
    });
    const [first, second] = within(list).getAllByRole('listitem');
    expect(first).toHaveTextContent('Up to date');
    expect(first).toHaveTextContent('Started by you');
    expect(second).toHaveTextContent('Failed');
    expect(second).toHaveTextContent('asked us to slow down');
  });

  it('says there are none yet', async () => {
    runs([]);
    show('history');

    expect(await screen.findByText('No runs yet.')).toBeVisible();
  });
});
