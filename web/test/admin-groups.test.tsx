import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { renderApp } from './render';
import { auth, server, signedInAsAdmin } from './server';

const api = (path: string) => `http://localhost:3000/api${path}`;

const ftn = {
  id: 'g1',
  slug: 'ftn',
  name: 'FTN',
  emailDomains: ['ftn.uns.ac.rs'],
};

const rule = {
  userId: 'u1',
  name: 'Ana Student',
  email: 'ana@ftn.uns.ac.rs',
  source: 'rule',
};
const manual = {
  userId: 'u2',
  name: 'Boris Guest',
  email: 'boris@mail.test',
  source: 'manual',
};

describe('admin, groups', () => {
  it('lists the groups with their domains, and links each to its page', async () => {
    signedInAsAdmin();
    server.use(
      http.get(api('/admin/groups'), () =>
        HttpResponse.json([
          ftn,
          { ...ftn, id: 'g2', slug: 'all', name: 'Open', emailDomains: [] },
        ]),
      ),
    );
    renderApp('/admin/groups');

    const list = await screen.findByRole('list', { name: 'Groups' });
    const rows = within(list).getAllByRole('listitem');
    expect(rows[0]).toHaveTextContent('FTNftn · ftn.uns.ac.rs');
    expect(rows[1]).toHaveTextContent('Openall · No email domains');
    expect(within(rows[0]!).getByRole('link')).toHaveAttribute(
      'href',
      '/admin/groups/g1',
    );
    expect(screen.getByRole('link', { name: 'Groups' })).toHaveAttribute(
      'aria-current',
      'page',
    );
  });

  it('makes a group from a name, an address and the domains as typed', async () => {
    signedInAsAdmin();
    const bodies: unknown[] = [];
    server.use(
      http.get(api('/admin/groups'), () => HttpResponse.json([])),
      http.post(api('/admin/groups'), async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json({ id: 'g1' }, { status: 201 });
      }),
      http.get(api('/admin/groups/g1/members'), () => HttpResponse.json([])),
    );
    const { router } = renderApp('/admin/groups');

    await userEvent.type(await screen.findByLabelText('Name'), 'FTN');
    await userEvent.type(screen.getByLabelText('Address'), 'Not valid');
    await userEvent.type(
      screen.getByLabelText('Email domains'),
      '@FTN.uns.ac.rs, uns.ac.rs',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Create group' }));
    expect(await screen.findByText(/Use lower case words/)).toBeVisible();
    expect(bodies).toEqual([]);

    await userEvent.clear(screen.getByLabelText('Address'));
    await userEvent.type(screen.getByLabelText('Address'), 'ftn');
    await userEvent.click(screen.getByRole('button', { name: 'Create group' }));

    await waitFor(() =>
      expect(router.state.location.pathname).toBe('/admin/groups/g1'),
    );
    expect(bodies).toEqual([
      {
        name: 'FTN',
        slug: 'ftn',
        emailDomains: ['ftn.uns.ac.rs', 'uns.ac.rs'],
      },
    ]);
  });

  it('says the address is taken when the hub says so', async () => {
    signedInAsAdmin();
    server.use(
      http.get(api('/admin/groups'), () => HttpResponse.json([])),
      http.post(api('/admin/groups'), () =>
        HttpResponse.json({ code: 'GROUP_SLUG_TAKEN' }, { status: 409 }),
      ),
    );
    renderApp('/admin/groups');

    await userEvent.type(await screen.findByLabelText('Name'), 'FTN');
    await userEvent.type(screen.getByLabelText('Address'), 'ftn');
    await userEvent.click(screen.getByRole('button', { name: 'Create group' }));

    expect(
      await screen.findByText('Another group has this address.'),
    ).toBeVisible();
  });

  describe('a group', () => {
    const open = () => {
      signedInAsAdmin();
      const state = { members: [rule, manual] };
      server.use(
        http.get(api('/admin/groups'), () => HttpResponse.json([ftn])),
        http.get(api('/admin/groups/g1/members'), () =>
          HttpResponse.json(state.members),
        ),
        http.get(auth('/admin/list-users'), () =>
          HttpResponse.json({
            users: [{ id: 'u3', name: 'Cara Teacher', email: 'cara@ftn.test' }],
            total: 1,
            limit: 20,
            offset: 0,
          }),
        ),
      );
      renderApp('/admin/groups/g1');
      return state;
    };

    it('shows who is in it, a rule’s members apart and not removable here', async () => {
      open();

      const list = await screen.findByRole('list', { name: 'Members' });
      const rows = within(list).getAllByRole('listitem');
      expect(rows[0]).toHaveTextContent(
        'Ana StudentBy email domainana@ftn.uns.ac.rs',
      );
      expect(within(rows[0]!).queryByRole('button')).toBeNull();
      expect(
        within(rows[1]!).getByRole('button', {
          name: 'Remove Boris Guest from the group',
        }),
      ).toBeVisible();
    });

    it('asks for the next page of members by offset, and stops at a short one', async () => {
      signedInAsAdmin();
      const member = (n: number) => ({
        userId: `m${n}`,
        name: `Member ${n}`,
        email: `m${n}@ftn.uns.ac.rs`,
        source: 'rule',
      });
      const asked: string[][] = [];
      server.use(
        http.get(api('/admin/groups'), () => HttpResponse.json([ftn])),
        http.get(api('/admin/groups/g1/members'), ({ request }) => {
          const url = new URL(request.url);
          const limit = url.searchParams.get('limit')!;
          const offset = url.searchParams.get('offset')!;
          asked.push([limit, offset]);
          const from = Number(offset);
          const count = from === 0 ? 50 : 3;
          return HttpResponse.json(
            Array.from({ length: count }, (_, i) => member(from + i)),
          );
        }),
      );
      renderApp('/admin/groups/g1');

      await userEvent.click(
        await screen.findByRole('button', { name: 'Show more' }),
      );

      expect(await screen.findByText('Member 52')).toBeVisible();
      expect(asked).toEqual([
        ['50', '0'],
        ['50', '50'],
      ]);
      expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull();
    });

    it('saves the name and the domains as typed', async () => {
      open();
      const bodies: unknown[] = [];
      server.use(
        http.patch(api('/admin/groups/g1'), async ({ request }) => {
          bodies.push(await request.json());
          return new HttpResponse(null, { status: 204 });
        }),
      );

      const domains = await screen.findByLabelText('Email domains');
      expect(domains).toHaveValue('ftn.uns.ac.rs');
      await userEvent.type(domains, ', @Other.edu');
      await userEvent.click(screen.getByRole('button', { name: 'Save' }));

      expect(await screen.findByText('Saved')).toBeVisible();
      expect(bodies).toEqual([
        { name: 'FTN', emailDomains: ['ftn.uns.ac.rs', 'other.edu'] },
      ]);
    });

    it('puts a user found by email in the group, and takes a manual one out after a confirm', async () => {
      open();
      const calls: string[] = [];
      server.use(
        http.put(api('/admin/groups/g1/members/u3'), () => {
          calls.push('put u3');
          return new HttpResponse(null, { status: 204 });
        }),
        http.delete(api('/admin/groups/g1/members/u2'), () => {
          calls.push('delete u2');
          return new HttpResponse(null, { status: 204 });
        }),
      );

      await userEvent.click(
        await screen.findByRole('combobox', { name: 'User' }),
      );
      await userEvent.click(
        await screen.findByRole('option', {
          name: 'Cara Teacher · cara@ftn.test',
        }),
      );
      await userEvent.click(screen.getByRole('button', { name: 'Add' }));
      expect(
        await screen.findByText('Cara Teacher is in the group'),
      ).toBeVisible();

      await userEvent.click(
        screen.getByRole('button', {
          name: 'Remove Boris Guest from the group',
        }),
      );
      expect(calls).toEqual(['put u3']);
      await userEvent.click(
        within(await screen.findByRole('dialog')).getByRole('button', {
          name: 'Remove',
        }),
      );
      expect(
        await screen.findByText('Boris Guest is out of the group'),
      ).toBeVisible();
      expect(calls).toEqual(['put u3', 'delete u2']);
    });

    it('deletes the group after a confirm and goes back to the list', async () => {
      open();
      let deleted = 0;
      server.use(
        http.delete(api('/admin/groups/g1'), () => {
          deleted += 1;
          return new HttpResponse(null, { status: 204 });
        }),
      );

      await userEvent.click(
        await screen.findByRole('button', { name: 'Delete group' }),
      );
      expect(deleted).toBe(0);
      await userEvent.click(
        within(await screen.findByRole('dialog')).getByRole('button', {
          name: 'Delete',
        }),
      );

      expect(await screen.findByText('The group is gone')).toBeVisible();
      expect(deleted).toBe(1);
    });
  });

  it('finds nothing for a group that is not there', async () => {
    signedInAsAdmin();
    server.use(http.get(api('/admin/groups'), () => HttpResponse.json([ftn])));
    renderApp('/admin/groups/nope');

    expect(await screen.findByText('No such group')).toBeVisible();
  });
});
