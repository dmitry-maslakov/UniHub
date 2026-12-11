import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { delay, http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { renderApp } from './render';
import { server, signedIn } from './server';

const api = (path: string) => `http://localhost:3000/api${path}`;

const TOP = '11111111-1111-4111-8111-111111111111';
const SUB = '22222222-2222-4222-8222-222222222222';
const SHOWN = '33333333-3333-4333-8333-333333333333';
const CANVAS = '44444444-4444-4444-8444-444444444444';

const source = (
  id: string,
  connector: string,
  title: string,
  placedBy: 'admin' | 'you' | null = null,
) => ({
  id,
  space: connector,
  key: `${connector}-${id}`,
  title,
  url: null,
  year: null,
  connector,
  via: 'own',
  placedBy,
  overridden: false,
});
const notes = {
  slug: 't~notes',
  name: 'Notes',
  sources: ['uploads'],
  sourceCourses: [source(TOP, 'uploads', 'Notes')],
  mode: 'main',
  defaultMode: 'main',
  modeSet: false,
  hidden: false,
};
const os = {
  slug: 'os',
  name: 'Operating systems',
  sources: ['canvas', 'uploads'],
  sourceCourses: [
    source(CANVAS, 'canvas', 'OS 2026', 'admin'),
    source(SHOWN, 'uploads', 'OS notes', 'you'),
  ],
  mode: 'main',
  defaultMode: 'main',
  modeSet: false,
  hidden: false,
};
const subfolder = {
  id: SUB,
  sourceCourseId: TOP,
  parentId: null,
  type: 'subfolder',
  title: 'Labs',
  url: null,
  publishedAt: null,
  changedAt: null,
  meta: null,
  attrs: null,
  hasText: false,
};
const file = (
  id: string,
  name: string,
  sourceCourseId: string,
  parentId: string | null = null,
) => ({
  id,
  sourceCourseId,
  parentId,
  type: 'file',
  name,
  path: '',
  url: null,
  size: 1_400_000,
  mime: 'application/pdf',
  changedAt: null,
  hasContent: true,
});

// the user's uploads: Notes, a course of its own with Labs in it, and OS
// notes shown in an admin's course beside its own files
const setUp = () => {
  signedIn();
  const writes: { method: string; path: string; body: unknown }[] = [];
  const record = async ({ request }: { request: Request }): Promise<void> => {
    const text = await request.text();
    writes.push({
      method: request.method,
      path: new URL(request.url).pathname,
      body: text ? JSON.parse(text) : undefined,
    });
  };
  server.use(
    http.get(api('/me/connections'), () => HttpResponse.json([])),
    http.get(api('/courses'), () => HttpResponse.json([notes, os])),
    http.get(api('/courses/t~notes/items'), () =>
      HttpResponse.json([subfolder]),
    ),
    http.get(api('/courses/t~notes/files'), () =>
      HttpResponse.json([
        file('f1', 'plan.pdf', TOP),
        file('f2', 'lab1.pdf', TOP, SUB),
      ]),
    ),
    http.get(api('/courses/os/items'), () => HttpResponse.json([])),
    http.get(api('/courses/os/files'), () =>
      HttpResponse.json([
        file('f3', 'lecture.pdf', CANVAS),
        file('f4', 'my-summary.pdf', SHOWN),
      ]),
    ),
    http.get(api('/courses/:slug/processing'), () =>
      HttpResponse.json({ total: 0, waiting: { text: 0, pictures: 0 } }),
    ),
    http.get(api('/me/uploads/usage'), () =>
      HttpResponse.json({
        bytes: 2_800_000,
        items: 5,
        maxBytes: 2_000_000_000,
        maxItems: 20_000,
      }),
    ),
    http.post(api('/me/uploads/folders'), async (info) => {
      await record(info);
      return HttpResponse.json({ id: SUB }, { status: 201 });
    }),
    http.patch(api('/me/uploads/items/:id'), async (info) => {
      await record(info);
      return new HttpResponse(null, { status: 204 });
    }),
    http.delete(api('/me/uploads/items/:id'), async (info) => {
      await record(info);
      return new HttpResponse(null, { status: 204 });
    }),
    http.put(api('/me/uploads/items/:id/course'), async (info) => {
      await record(info);
      return new HttpResponse(null, { status: 204 });
    }),
    http.delete(api('/me/uploads/items/:id/course'), async (info) => {
      await record(info);
      return new HttpResponse(null, { status: 204 });
    }),
    http.get(api('/courses/t~notes'), () =>
      HttpResponse.json({ ...notes, suggestedInto: null }),
    ),
    http.put(api('/me/placements/:id'), async (info) => {
      await record(info);
      return new HttpResponse(null, { status: 204 });
    }),
  );
  return writes;
};

// tus' metadata, as Upload-Metadata has it: each value in base64
const metadataOf = (header: string | null) =>
  Object.fromEntries(
    (header ?? '').split(',').map((pair) => {
      const [key, value = ''] = pair.trim().split(' ');
      return [key, atob(value)];
    }),
  );

const tus = (
  answer: (request: Request) => Response | undefined = () => undefined,
) => {
  const begun: { length: string | null; meta: Record<string, string> }[] = [];
  server.use(
    http.post(api('/me/uploads'), ({ request }) => {
      const length = request.headers.get('Upload-Length');
      begun.push({
        length,
        meta: metadataOf(request.headers.get('Upload-Metadata')),
      });
      const refused = answer(request);
      if (refused) return refused;
      const id = `up${begun.length}`;
      // an empty file is done as it begins
      return new HttpResponse(null, {
        status: 201,
        headers: {
          'Tus-Resumable': '1.0.0',
          Location: `/api/me/uploads/${id}`,
          ...(length === '0' && { 'Upload-Item': `item-${id}` }),
        },
      });
    }),
    http.patch(api('/me/uploads/:id'), async ({ request, params }) => {
      const body = await request.arrayBuffer();
      return new HttpResponse(null, {
        status: 204,
        headers: {
          'Tus-Resumable': '1.0.0',
          'Upload-Offset': String(
            Number(request.headers.get('Upload-Offset')) + body.byteLength,
          ),
          'Upload-Item': `item-${String(params.id)}`,
        },
      });
    }),
  );
  return begun;
};

const dropzoneInput = () =>
  document.querySelector<HTMLInputElement>('input[type="file"]')!;

describe('My files', () => {
  it("lists the user's folders, not their courses, and opens one", async () => {
    setUp();
    renderApp('/files');

    const top = await screen.findByRole('list', { name: 'Your folders' });
    const rows = within(top).getAllByRole('link');
    expect(rows.map((row) => row.textContent)).toEqual([
      'Notes2 files',
      'OS notes1 file · Shown in Operating systems',
    ]);
    expect(await screen.findByText(/2.8 MB of 2.0 GB/)).toBeVisible();
    expect(screen.getByText('5 of 20,000 files and folders')).toBeVisible();
    expect(screen.getByText('They go into the folder My files.')).toBeVisible();

    await userEvent.click(within(top).getByRole('link', { name: /^Notes/ }));
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Notes' }),
    ).toBeVisible();
    const inside = screen.getByRole('list', { name: 'In Notes' });
    expect(
      within(inside)
        .getAllByRole('link')
        .map((row) => row.textContent),
    ).toEqual(['Labs1 file', 'plan.pdf1.4 MB']);
    expect(
      within(inside).getByRole('link', { name: /plan\.pdf/ }),
    ).toHaveAttribute('href', '/courses/t~notes/files/f1');

    await userEvent.click(within(inside).getByRole('link', { name: /^Labs/ }));
    const crumbs = await screen.findByRole('navigation', {
      name: 'Where you are',
    });
    expect(
      within(crumbs)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual(['My files', 'Notes']);
    expect(screen.getByText('They go into Labs.')).toBeVisible();
  });

  it("says a folder that isn't there any longer", async () => {
    setUp();
    renderApp('/files?folder=gone');

    expect(
      await screen.findByRole('heading', { level: 1, name: 'No such folder' }),
    ).toBeVisible();
    expect(
      screen.getByRole('link', { name: 'Back to My files' }),
    ).toBeVisible();
  });

  it('says what to do with no files yet', async () => {
    setUp();
    server.use(http.get(api('/courses'), () => HttpResponse.json([])));
    renderApp('/files');

    expect(await screen.findByText('No files yet')).toBeVisible();
  });

  it('makes a folder in the folder open', async () => {
    const writes = setUp();
    renderApp(`/files?folder=${TOP}`);

    await userEvent.click(
      await screen.findByRole('button', { name: 'New folder' }),
    );
    const dialog = await screen.findByRole('dialog', {
      name: 'New folder in Notes',
    });
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Create folder' }),
    );
    expect(await within(dialog).findByText('Enter a name')).toBeVisible();
    await userEvent.type(within(dialog).getByLabelText('Name'), ' 2026 ');
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Create folder' }),
    );

    expect(await screen.findByText('Folder created.')).toBeVisible();
    expect(writes).toEqual([
      {
        method: 'POST',
        path: '/api/me/uploads/folders',
        body: { title: '2026', parent: TOP },
      },
    ]);
  });

  it('renames a file, and says why the hub refused a name', async () => {
    const writes = setUp();
    renderApp(`/files?folder=${TOP}`);

    await userEvent.click(
      await screen.findByRole('button', { name: 'Actions for plan.pdf' }),
    );
    await userEvent.click(
      await screen.findByRole('menuitem', { name: 'Rename' }),
    );
    const dialog = await screen.findByRole('dialog', {
      name: 'Rename “plan.pdf”',
    });
    const field = within(dialog).getByLabelText('Name');
    expect(field).toHaveValue('plan.pdf');

    server.use(
      http.patch(
        api('/me/uploads/items/:id'),
        () =>
          HttpResponse.json(
            { statusCode: 400, code: 'INVALID_UPLOAD', message: 'no' },
            { status: 400 },
          ),
        { once: true },
      ),
    );
    await userEvent.clear(field);
    await userEvent.type(field, 'a/b');
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Rename' }),
    );
    expect(
      await within(dialog).findByText(
        'Use a name of 1 to 255 characters, without / or \\.',
      ),
    ).toBeVisible();

    await userEvent.clear(field);
    await userEvent.type(field, 'plan-2026.pdf');
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Rename' }),
    );
    expect(await screen.findByText('Renamed.')).toBeVisible();
    expect(writes).toEqual([
      {
        method: 'PATCH',
        path: '/api/me/uploads/items/f1',
        body: { title: 'plan-2026.pdf' },
      },
    ]);
  });

  it('moves a folder by a picker that leaves out the folder itself', async () => {
    const writes = setUp();
    renderApp(`/files?folder=${TOP}`);

    await userEvent.click(
      await screen.findByRole('button', { name: 'Actions for Labs' }),
    );
    await userEvent.click(
      await screen.findByRole('menuitem', { name: 'Move' }),
    );
    const dialog = await screen.findByRole('dialog', { name: 'Move “Labs”' });
    await userEvent.click(
      within(dialog).getByRole('combobox', { name: 'Folder' }),
    );
    const options = await within(dialog).findAllByRole('option');
    expect(options.map((option) => option.textContent)).toEqual([
      'Top level',
      'OS notes',
    ]);
    await userEvent.click(
      within(dialog).getByRole('option', { name: 'OS notes' }),
    );
    await userEvent.click(within(dialog).getByRole('button', { name: 'Move' }));

    expect(await screen.findByText('Moved.')).toBeVisible();
    expect(writes).toEqual([
      {
        method: 'PATCH',
        path: `/api/me/uploads/items/${SUB}`,
        body: { parent: SHOWN },
      },
    ]);
  });

  it('deletes a folder once asked, and shows a top folder in a course', async () => {
    const writes = setUp();
    renderApp('/files');

    await userEvent.click(
      await screen.findByRole('button', { name: 'Actions for Notes' }),
    );
    await userEvent.click(
      await screen.findByRole('menuitem', { name: 'Delete' }),
    );
    const confirm = await screen.findByRole('dialog', {
      name: 'Delete “Notes” and all in it?',
    });
    await userEvent.click(
      within(confirm).getByRole('button', { name: 'Delete' }),
    );
    expect(await screen.findByText('Deleted.')).toBeVisible();

    await userEvent.click(
      screen.getByRole('button', { name: 'Actions for OS notes' }),
    );
    await userEvent.click(
      await screen.findByRole('menuitem', {
        name: 'Remove from Operating systems',
      }),
    );
    expect(
      await screen.findByText(
        'Removed from Operating systems. The folder stays in My files.',
      ),
    ).toBeVisible();

    await userEvent.click(
      screen.getByRole('button', { name: 'Actions for Notes' }),
    );
    await userEvent.click(
      await screen.findByRole('menuitem', { name: 'Show inside a course…' }),
    );
    const show = await screen.findByRole('dialog', {
      name: 'Show “Notes” inside a course',
    });
    const field = within(show).getByRole('combobox', { name: 'Course' });
    await waitFor(() => expect(field).toBeEnabled());
    await userEvent.click(field);
    await userEvent.click(
      await within(show).findByRole('option', { name: 'Operating systems' }),
    );
    await userEvent.click(
      within(show).getByRole('button', { name: 'Show in course' }),
    );
    expect(
      await screen.findByText('Shown inside Operating systems.'),
    ).toBeVisible();
    // back on the button that opened the menu
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Actions for Notes' }),
      ).toHaveFocus(),
    );

    expect(writes).toEqual([
      {
        method: 'DELETE',
        path: `/api/me/uploads/items/${TOP}`,
        body: undefined,
      },
      {
        method: 'DELETE',
        path: `/api/me/uploads/items/${SHOWN}/course`,
        body: undefined,
      },
      {
        method: 'PUT',
        path: `/api/me/placements/${TOP}`,
        body: { into: 'os', year: null },
      },
    ]);
  });

  it('uploads files into the folder open, an empty one too, each with its sha256', async () => {
    setUp();
    const begun = tus();
    renderApp(`/files?folder=${SUB}`);

    await screen.findByText('They go into Labs.');
    await userEvent.upload(dropzoneInput(), [
      new File(['abc'], 'abc.txt', { type: 'text/plain' }),
      new File([], 'empty.txt', { type: 'text/plain' }),
    ]);

    expect(await screen.findByText('2 files uploaded.')).toBeVisible();
    expect(begun).toEqual([
      {
        length: '3',
        meta: {
          // tus' own names for them, which Uppy sends too
          filename: 'abc.txt',
          filetype: 'text/plain',
          name: 'abc.txt',
          type: 'text/plain',
          parent: SUB,
          sha256:
            'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
        },
      },
      {
        length: '0',
        meta: {
          // tus' own names for them, which Uppy sends too
          filename: 'empty.txt',
          filetype: 'text/plain',
          name: 'empty.txt',
          type: 'text/plain',
          parent: SUB,
          sha256:
            'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
        },
      },
    ]);
    expect(screen.queryByRole('list', { name: 'Uploads' })).toBeNull();
  });

  it('says why the hub refused an upload, and tries it no more', async () => {
    setUp();
    const begun = tus(() =>
      HttpResponse.json(
        { statusCode: 400, code: 'QUOTA', message: 'over' },
        { status: 400 },
      ),
    );
    renderApp('/files');

    await screen.findByText('They go into the folder My files.');
    await userEvent.upload(dropzoneInput(), [new File(['abc'], 'big.bin')]);

    const list = await screen.findByRole('list', { name: 'Uploads' });
    expect(
      await within(list).findByText(
        'There is no room left for it. Delete some of your files, then try again.',
      ),
    ).toBeVisible();
    // once, into the default folder: no parent
    expect(begun.map(({ meta }) => Object.keys(meta).sort())).toEqual([
      ['filename', 'filetype', 'name', 'sha256', 'type'],
    ]);
    await userEvent.click(
      within(list).getByRole('button', { name: 'Dismiss big.bin' }),
    );
    await waitFor(() =>
      expect(screen.queryByRole('list', { name: 'Uploads' })).toBeNull(),
    );
  });
});

describe('uploads that go wrong before a byte goes', () => {
  it('fails a file past the quota left at once, and never hashes or sends it', async () => {
    setUp();
    const begun = tus();
    server.use(
      http.get(api('/me/uploads/usage'), () =>
        HttpResponse.json({
          bytes: 8,
          items: 1,
          maxBytes: 10,
          maxItems: 20_000,
        }),
      ),
    );
    renderApp(`/files?folder=${SUB}`);

    await screen.findByText(/8 B of 10 B/);
    await userEvent.upload(dropzoneInput(), [
      new File(['a'], 'fits.txt'),
      new File(['abc'], 'big.txt'),
    ]);

    const list = await screen.findByRole('list', { name: 'Uploads' });
    expect(
      await within(list).findByText(
        'There is no room left for it. Delete some of your files, then try again.',
      ),
    ).toBeVisible();
    expect(await screen.findByText('1 file uploaded.')).toBeVisible();
    expect(begun.map(({ meta }) => meta.name)).toEqual(['fits.txt']);
  });

  it("says a file that can't be read, and sends nothing of it", async () => {
    setUp();
    const begun = tus();
    renderApp(`/files?folder=${SUB}`);

    const gone = new File(['abc'], 'gone.txt');
    gone.slice = () =>
      ({
        arrayBuffer: () =>
          Promise.reject(new DOMException('gone', 'NotReadableError')),
      }) as unknown as Blob;
    await screen.findByText('They go into Labs.');
    await userEvent.upload(dropzoneInput(), gone);

    const list = await screen.findByRole('list', { name: 'Uploads' });
    expect(
      await within(list).findByText(
        "The file couldn't be read. It may have been moved or changed; choose it again.",
      ),
    ).toBeVisible();
    expect(begun).toEqual([]);
  });

  it('asks before leaving while files upload', async () => {
    setUp();
    tus();
    const ended: string[] = [];
    server.use(
      http.patch(api('/me/uploads/:id'), async () => {
        await delay('infinite');
        return new HttpResponse(null, { status: 204 });
      }),
      http.delete(api('/me/uploads/:id'), ({ params }) => {
        ended.push(String(params.id));
        return new HttpResponse(null, {
          status: 204,
          headers: { 'Tus-Resumable': '1.0.0' },
        });
      }),
    );
    const { router } = renderApp(`/files?folder=${SUB}`);

    await screen.findByText('They go into Labs.');
    await userEvent.upload(dropzoneInput(), new File(['abc'], 'slow.txt'));
    await screen.findByText(/Uploading/);

    await userEvent.click(screen.getByRole('link', { name: 'My courses' }));
    const ask = await screen.findByRole('dialog', {
      name: 'Leave while files upload?',
    });
    await userEvent.click(within(ask).getByRole('button', { name: 'Stay' }));
    expect(router.state.location.pathname).toBe('/files');

    await userEvent.click(screen.getByRole('link', { name: 'My courses' }));
    await userEvent.click(
      within(
        await screen.findByRole('dialog', {
          name: 'Leave while files upload?',
        }),
      ).getByRole('button', { name: 'Leave and cancel' }),
    );
    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
    // and the hub told to drop what it had of it
    await waitFor(() => expect(ended).toEqual(['up1']));
  });

  it('says when a course holds more of the files than are read', async () => {
    setUp();
    server.use(
      http.get(api('/courses/t~notes/files'), () =>
        HttpResponse.json(
          Array.from({ length: 200 }, (_, i) =>
            file(`p${i}`, `p${i}.pdf`, TOP),
          ),
        ),
      ),
    );
    renderApp('/files');

    expect(
      await screen.findByText(
        'Not all your files are shown: a course holds more than 2,000 of them.',
      ),
    ).toBeVisible();
  });
});

describe('uploads elsewhere', () => {
  it("leaves the user's folders out of My courses", async () => {
    setUp();
    renderApp('/');

    const list = await screen.findByRole('list', { name: 'Your courses' });
    expect(
      within(list)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual([expect.stringMatching(/^Operating systems/)]);
  });

  it("lists the user's folders in a course, takes one out, and uploads there", async () => {
    const writes = setUp();
    const begun = tus();
    renderApp('/courses/os');

    const mine = await screen.findByRole('list', {
      name: 'Your folders in this course',
    });
    expect(
      within(mine).getByRole('link', { name: 'OS notes' }),
    ).toHaveAttribute('href', `/files?folder=${SHOWN}`);

    await userEvent.upload(
      screen
        .getByRole('button', { name: 'Upload here' })
        .parentElement!.querySelector('input[type="file"]')!,
      new File(['abc'], 'abc.txt', { type: 'text/plain' }),
    );
    expect(await screen.findByText('1 file uploaded.')).toBeVisible();
    expect(begun.map(({ meta }) => meta.parent)).toEqual([SHOWN]);

    await userEvent.click(
      within(mine).getByRole('button', {
        name: 'Remove OS notes from this course',
      }),
    );
    expect(
      await screen.findByText(
        'Removed from Operating systems. The folder stays in My files.',
      ),
    ).toBeVisible();
    expect(writes).toEqual([
      {
        method: 'DELETE',
        path: `/api/me/uploads/items/${SHOWN}/course`,
        body: undefined,
      },
    ]);
  });

  it('makes a folder shown in the course for a first upload there', async () => {
    const writes = setUp();
    const begun = tus();
    server.use(
      http.get(api('/courses'), () =>
        HttpResponse.json([
          notes,
          { ...os, sources: ['canvas'], sourceCourses: [os.sourceCourses[0]] },
        ]),
      ),
    );
    renderApp('/courses/os');

    expect(
      await screen.findByText(
        'None yet. Upload here, or show a folder from My files.',
      ),
    ).toBeVisible();
    const input = screen
      .getByRole('button', { name: 'Upload here' })
      .parentElement!.querySelector<HTMLInputElement>('input[type="file"]')!;
    await userEvent.upload(input, new File(['abc'], 'abc.txt'));

    expect(await screen.findByText('1 file uploaded.')).toBeVisible();
    expect(writes).toEqual([
      {
        method: 'POST',
        path: '/api/me/uploads/folders',
        body: { title: 'Operating systems' },
      },
      {
        method: 'PUT',
        path: `/api/me/uploads/items/${SUB}/course`,
        body: { course: 'os' },
      },
    ]);
    expect(begun.map(({ meta }) => meta.parent)).toEqual([SUB]);
  });

  it("takes the folder away again when it can't be shown in the course", async () => {
    const writes = setUp();
    const begun = tus();
    server.use(
      http.get(api('/courses'), () =>
        HttpResponse.json([
          notes,
          { ...os, sources: ['canvas'], sourceCourses: [os.sourceCourses[0]] },
        ]),
      ),
      http.put(api('/me/uploads/items/:id/course'), () =>
        HttpResponse.json(
          { statusCode: 404, code: 'NOT_READABLE', message: 'no' },
          { status: 404 },
        ),
      ),
    );
    renderApp('/courses/os');

    const input = (
      await screen.findByRole('button', { name: 'Upload here' })
    ).parentElement!.querySelector<HTMLInputElement>('input[type="file"]')!;
    await userEvent.upload(input, new File(['abc'], 'abc.txt'));

    expect(
      await screen.findByText("You don't read that course."),
    ).toBeVisible();
    expect(writes).toEqual([
      {
        method: 'POST',
        path: '/api/me/uploads/folders',
        body: { title: 'Operating systems' },
      },
      {
        method: 'DELETE',
        path: `/api/me/uploads/items/${SUB}`,
        body: undefined,
      },
    ]);
    expect(begun).toEqual([]);
  });

  it("offers a file of one's own to rename, move and delete, and no other", async () => {
    const writes = setUp();
    server.use(
      http.get(api('/files/:id'), ({ params }) =>
        HttpResponse.json({
          ...(params.id === 'f4'
            ? file('f4', 'my-summary.pdf', SHOWN)
            : file('f3', 'lecture.pdf', CANVAS)),
          texts: [],
        }),
      ),
    );
    const { router } = renderApp('/courses/os/files/f3');

    expect(
      await screen.findByRole('heading', { level: 1, name: 'lecture.pdf' }),
    ).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Rename' })).toBeNull();

    await router.navigate({
      to: '/courses/$slug/files/$fileId',
      params: { slug: 'os', fileId: 'f4' },
    });
    await userEvent.click(
      await screen.findByRole('button', { name: 'Delete' }),
    );
    const confirm = await screen.findByRole('dialog', {
      name: 'Delete “my-summary.pdf”?',
    });
    await userEvent.click(
      within(confirm).getByRole('button', { name: 'Delete' }),
    );

    expect(await screen.findByText('Deleted.')).toBeVisible();
    await waitFor(() =>
      expect(router.state.location.pathname).toBe('/courses/os'),
    );
    expect(writes).toEqual([
      { method: 'DELETE', path: '/api/me/uploads/items/f4', body: undefined },
    ]);
  });
});
