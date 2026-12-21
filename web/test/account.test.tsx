import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderApp } from './render';
import { auth, server, session, signedIn, user } from './server';

const chrome =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';
const safari =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';

const account = (providerId: string) => ({
  id: `a-${providerId}`,
  providerId,
  accountId: 'u1',
  userId: 'u1',
  scopes: [],
  createdAt: '2026-11-01T10:00:00.000Z',
  updatedAt: '2026-11-01T10:00:00.000Z',
});

const row = (id: string, userAgent: string, updatedAt: string) => ({
  ...session.session,
  id,
  token: `token-${id}`,
  userAgent,
  ipAddress: '203.0.113.7',
  updatedAt,
});

const passkey = (id: string, name: string) => ({
  id,
  name,
  userId: 'u1',
  credentialID: `cred-${id}`,
  publicKey: 'pk',
  counter: 0,
  deviceType: 'multiDevice',
  backedUp: true,
  createdAt: '2026-11-02T10:00:00.000Z',
});

// signed in, with a password, the one session and no passkeys unless a
// test says so
function setUp(
  options: {
    accounts?: string[];
    sessions?: ReturnType<typeof row>[];
    passkeys?: ReturnType<typeof passkey>[];
  } = {},
) {
  signedIn();
  let sessions = options.sessions ?? [
    row('s1', chrome, '2026-11-06T10:00:00.000Z'),
  ];
  let passkeys = options.passkeys ?? [];
  server.use(
    http.get(auth('/list-accounts'), () =>
      HttpResponse.json((options.accounts ?? ['credential']).map(account)),
    ),
    http.get(auth('/list-sessions'), () => HttpResponse.json(sessions)),
    http.get(auth('/passkey/list-user-passkeys'), () =>
      HttpResponse.json(passkeys),
    ),
  );
  return {
    drop: (keep: (s: (typeof sessions)[number]) => boolean) => {
      sessions = sessions.filter(keep);
    },
    setPasskeys: (next: typeof passkeys) => {
      passkeys = next;
    },
  };
}

describe('the account', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    Reflect.deleteProperty(navigator, 'credentials');
  });

  it('saves a new name', async () => {
    setUp();
    let name = user.name;
    server.use(
      http.get(auth('/get-session'), () =>
        HttpResponse.json({ ...session, user: { ...user, name } }),
      ),
      http.post(auth('/update-user'), async ({ request }) => {
        name = ((await request.json()) as { name: string }).name;
        return HttpResponse.json({ status: true });
      }),
    );
    renderApp('/account');

    const field = await screen.findByLabelText('Name');
    expect(field).toHaveValue('Ana Student');
    expect(screen.getByText(/Your email is ana@uni.test/)).toBeVisible();
    await userEvent.clear(field);
    await userEvent.type(field, '  Ana K  ');
    await userEvent.click(screen.getByRole('button', { name: 'Save name' }));

    expect(await screen.findByText('Name saved.')).toBeVisible();
    expect(name).toBe('Ana K');
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Ana K' }),
    ).toBeVisible();
  });

  it('changes the password and says what else it ends', async () => {
    setUp();
    const sent: unknown[] = [];
    server.use(
      http.post(auth('/change-password'), async ({ request }) => {
        sent.push(await request.json());
        return HttpResponse.json({ token: 't2', user });
      }),
    );
    renderApp('/account');

    expect(
      await screen.findByText(
        'Changing it signs out your other devices, disconnects your AI apps and removes your passkeys.',
      ),
    ).toBeVisible();
    await userEvent.type(
      await screen.findByLabelText('Current password'),
      'old pass 1',
    );
    await userEvent.type(
      screen.getByLabelText(/^New password$/),
      'new pass 22',
    );
    await userEvent.type(
      screen.getByLabelText('New password again'),
      'new pass 22',
    );
    await userEvent.click(
      screen.getByRole('button', { name: 'Change password' }),
    );

    expect(
      await screen.findByText('Password changed. This device stays signed in.'),
    ).toBeVisible();
    expect(sent).toEqual([
      {
        currentPassword: 'old pass 1',
        newPassword: 'new pass 22',
        revokeOtherSessions: true,
      },
    ]);
    expect(screen.getByLabelText('Current password')).toHaveValue('');
  });

  it('lists signed-in devices with this one marked, and signs another out', async () => {
    const state = setUp({
      sessions: [
        row('s2', safari, '2026-11-05T10:00:00.000Z'),
        row('s1', chrome, '2026-11-06T10:00:00.000Z'),
      ],
    });
    const revoked: unknown[] = [];
    server.use(
      http.post(auth('/revoke-session'), async ({ request }) => {
        revoked.push(await request.json());
        state.drop((s) => s.id !== 's2');
        return HttpResponse.json({ status: true });
      }),
    );
    renderApp('/account');

    const list = await screen.findByRole('list', { name: 'Signed-in devices' });
    const rows = within(list).getAllByRole('listitem');
    // this device first, whatever was active later
    expect(rows[0]).toHaveTextContent('Chrome on macOS');
    expect(rows[0]).toHaveTextContent('This device');
    expect(rows[0]).toHaveTextContent('203.0.113.7');
    expect(within(rows[0]!).queryByRole('button')).toBeNull();
    expect(rows[1]).toHaveTextContent('Safari on iOS');

    await userEvent.click(
      within(rows[1]!).getByRole('button', { name: 'Sign out Safari on iOS' }),
    );
    await vi.waitFor(() =>
      expect(within(list).getAllByRole('listitem')).toHaveLength(1),
    );
    expect(revoked).toEqual([{ token: 'token-s2' }]);
    // nothing else to sign out
    expect(
      screen.queryByRole('button', { name: 'Sign out everywhere else' }),
    ).toBeNull();
  });

  it('adds a passkey named by the device, and removes one', async () => {
    const state = setUp({ passkeys: [passkey('p1', 'Safari on iOS')] });
    // the browser's side of the ceremony: a passkey made on this device
    const bytes = new Uint8Array([1, 2, 3]).buffer;
    const create = vi.fn(async () => ({
      id: 'cred-p2',
      rawId: bytes,
      type: 'public-key',
      response: { attestationObject: bytes, clientDataJSON: bytes },
      getClientExtensionResults: () => ({}),
    }));
    vi.stubGlobal('PublicKeyCredential', class {});
    Object.defineProperty(navigator, 'credentials', {
      configurable: true,
      value: { create },
    });
    const registered: unknown[] = [];
    server.use(
      http.get(auth('/passkey/generate-register-options'), () =>
        HttpResponse.json({
          challenge: 'Y2hhbGxlbmdl',
          rp: { name: 'UniHub', id: 'localhost' },
          user: { id: 'dTE', name: 'ana@uni.test', displayName: 'Ana' },
          pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
        }),
      ),
      http.post(auth('/passkey/verify-registration'), async ({ request }) => {
        registered.push(await request.json());
        const added = passkey('p2', 'Chrome on macOS');
        state.setPasskeys([passkey('p1', 'Safari on iOS'), added]);
        return HttpResponse.json(added);
      }),
    );
    const removed: unknown[] = [];
    server.use(
      http.post(auth('/passkey/delete-passkey'), async ({ request }) => {
        removed.push(await request.json());
        state.setPasskeys([passkey('p2', 'Chrome on macOS')]);
        return HttpResponse.json({ status: true });
      }),
    );
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(chrome);
    renderApp('/account');

    const list = await screen.findByRole('list', { name: 'Passkeys' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(1);
    await userEvent.click(
      screen.getByRole('button', { name: 'Add a passkey' }),
    );
    expect(
      await screen.findByText('Passkey added. Next time, sign in with it.'),
    ).toBeVisible();
    expect(create).toHaveBeenCalledOnce();
    expect(registered).toEqual([
      expect.objectContaining({ name: 'Chrome on macOS' }),
    ]);
    await vi.waitFor(() =>
      expect(within(list).getAllByRole('listitem')).toHaveLength(2),
    );

    await userEvent.click(
      within(list).getByRole('button', { name: 'Remove Safari on iOS' }),
    );
    const dialog = await screen.findByRole('dialog', {
      name: 'Remove Safari on iOS?',
    });
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Remove passkey' }),
    );
    await vi.waitFor(() =>
      expect(within(list).getAllByRole('listitem')).toHaveLength(1),
    );
    expect(removed).toEqual([{ id: 'p1' }]);
    expect(list).toHaveTextContent('Chrome on macOS');
  });

  it('deletes the account with the password, then goes to sign in', async () => {
    setUp();
    const sent: unknown[] = [];
    server.use(
      http.post(auth('/delete-user'), async ({ request }) => {
        sent.push(await request.json());
        // the cookie is gone with the account
        server.use(
          http.get(auth('/get-session'), () => HttpResponse.json(null)),
        );
        return HttpResponse.json({ success: true, message: 'User deleted' });
      }),
    );
    const { router } = renderApp('/account');

    await userEvent.click(
      await screen.findByRole('button', { name: 'Delete account…' }),
    );
    const dialog = await screen.findByRole('dialog', {
      name: 'Delete your account?',
    });
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Delete account' }),
    );
    expect(
      await within(dialog).findByText('Enter your password'),
    ).toBeVisible();
    expect(sent).toEqual([]);

    await userEvent.type(
      within(dialog).getByLabelText('Your password'),
      'pw 12345',
    );
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Delete account' }),
    );

    expect(
      await screen.findByRole('heading', { name: 'Sign in to UniHub' }),
    ).toBeVisible();
    expect(sent).toEqual([{ password: 'pw 12345' }]);
    expect(router.state.location.pathname).toBe('/sign-in');
    expect(await screen.findByText('Your account is deleted.')).toBeVisible();
  });

  it('deletes an account without a password by its session alone', async () => {
    setUp({ accounts: ['google'] });
    const sent: unknown[] = [];
    server.use(
      http.post(auth('/delete-user'), async ({ request }) => {
        sent.push(await request.json());
        server.use(
          http.get(auth('/get-session'), () => HttpResponse.json(null)),
        );
        return HttpResponse.json({ success: true, message: 'User deleted' });
      }),
    );
    const { router } = renderApp('/account');

    await userEvent.click(
      await screen.findByRole('button', { name: 'Delete account…' }),
    );
    const dialog = await screen.findByRole('dialog');
    // no password to ask for
    expect(within(dialog).queryByLabelText('Your password')).toBeNull();
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Delete account' }),
    );

    expect(
      await screen.findByRole('heading', { name: 'Sign in to UniHub' }),
    ).toBeVisible();
    expect(sent).toEqual([{}]);
    expect(router.state.location.pathname).toBe('/sign-in');
  });
});
