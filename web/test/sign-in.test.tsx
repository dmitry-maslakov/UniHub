import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderApp } from './render';
import { auth, refused, server, session, user } from './server';

describe('sign-in', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    Reflect.deleteProperty(navigator, 'credentials');
  });

  it('signs in and goes on to where it was asked to', async () => {
    let signedIn = false;
    server.use(
      http.get(auth('/get-session'), () =>
        HttpResponse.json(signedIn ? session : null),
      ),
      http.post(auth('/sign-in/email'), async ({ request }) => {
        expect(await request.json()).toEqual({
          email: 'ana@uni.test',
          password: 'pw',
        });
        signedIn = true;
        return HttpResponse.json({ redirect: false, token: 't', user });
      }),
    );
    const { router } = renderApp('/sign-in?next=/connect');

    await userEvent.type(await screen.findByLabelText('Email'), 'ana@uni.test');
    await userEvent.type(screen.getByLabelText('Password'), 'pw');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(
      await screen.findByRole('heading', { name: 'Connect AI' }),
    ).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/connect');
  });

  it('signs in with a passkey and goes on to where it was asked to', async () => {
    let signedIn = false;
    // the browser's side of the ceremony: a passkey on this device
    const bytes = new Uint8Array([1, 2, 3]).buffer;
    const get = vi.fn(async () => ({
      id: 'cred-p1',
      rawId: bytes,
      type: 'public-key',
      response: {
        authenticatorData: bytes,
        clientDataJSON: bytes,
        signature: bytes,
        userHandle: bytes,
      },
      getClientExtensionResults: () => ({}),
    }));
    vi.stubGlobal('PublicKeyCredential', class {});
    Object.defineProperty(navigator, 'credentials', {
      configurable: true,
      value: { get },
    });
    server.use(
      http.get(auth('/get-session'), () =>
        HttpResponse.json(signedIn ? session : null),
      ),
      http.get(auth('/passkey/generate-authenticate-options'), () =>
        HttpResponse.json({ challenge: 'Y2hhbGxlbmdl', rpId: 'localhost' }),
      ),
      http.post(auth('/passkey/verify-authentication'), () => {
        signedIn = true;
        return HttpResponse.json({ session, user });
      }),
    );
    const { router } = renderApp('/sign-in?next=/connect');

    await userEvent.click(
      await screen.findByRole('button', { name: 'Sign in with a passkey' }),
    );

    expect(
      await screen.findByRole('heading', { name: 'Connect AI' }),
    ).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/connect');
    expect(get).toHaveBeenCalledOnce();
  });

  it('offers no passkey in a browser without them', async () => {
    renderApp('/sign-in');
    expect(
      await screen.findByRole('button', { name: 'Sign in' }),
    ).toBeVisible();
    expect(
      screen.queryByRole('button', { name: 'Sign in with a passkey' }),
    ).toBeNull();
  });

  it('says what went wrong', async () => {
    server.use(
      http.post(auth('/sign-in/email'), () =>
        refused(401, 'INVALID_EMAIL_OR_PASSWORD'),
      ),
    );
    renderApp('/sign-in');

    await userEvent.type(await screen.findByLabelText('Email'), 'ana@uni.test');
    await userEvent.type(screen.getByLabelText('Password'), 'wrong');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      "That email and password don't match an account",
    );
  });

  it('never goes to another site after signing in', async () => {
    renderApp('/sign-in?next=//evil.test');
    await screen.findByLabelText('Email');
    expect(
      screen
        .getByRole('link', { name: 'Create an account' })
        .getAttribute('href'),
    ).toBe('/sign-up?next=%2F%2Fevil.test');
    // the form itself goes to safeNext's '/', checked in safe-next.test
  });

  it("keeps an OAuth client's signed query as it came", async () => {
    const query =
      '?client_id=app&ba_iat=1730000000&ba_param=ba_iat&ba_param=client_id&sig=a1';
    const { router } = renderApp(`/sign-in${query}`);
    await screen.findByLabelText('Email');
    expect(router.history.location.search).toBe(query);
    expect(
      screen
        .getByRole('link', { name: 'Create an account' })
        .getAttribute('href'),
    ).toBe(`/sign-up${query}`);
  });

  it('sends the signed out from an app page to sign in, and back', async () => {
    const { router } = renderApp('/device?user_code=ABCD2345');
    await screen.findByLabelText('Email');
    await waitFor(() =>
      expect(router.state.location.search).toEqual({
        next: '/device?user_code=ABCD2345',
      }),
    );
  });
});
