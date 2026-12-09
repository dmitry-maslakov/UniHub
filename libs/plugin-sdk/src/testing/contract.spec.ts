import type { ConfigureInput, ManifestJson } from '../connector.js';
import { Connector } from '../decorators.js';
import {
  SourceAuthError,
  SourceDownError,
  SourceForbiddenError,
} from '../errors.js';
import type { RunContext } from '../run.js';
import { connectorContract, type SourceFixture } from './contract.js';
import { twoUsers } from './two-users.js';

// A made-up source of notes, two people on it with different access, and a
// connector of it: the kit runs on them, and catches a connector that leaks.

interface NoteFile {
  id: number;
  version: number;
  body: string;
  // whose token sees it listed but may not open it
  lockedFor: string[];
  attachments?: NoteFile[];
}

interface Course {
  id: number;
  name: string;
  members: string[];
  files: NoteFile[];
}

const initial = (): Course[] => [
  {
    id: 1,
    name: 'Algebra',
    members: ['tok-a', 'tok-b'],
    files: [
      { id: 11, version: 1, body: 'lecture 1', lockedFor: [] },
      { id: 12, version: 3, body: 'solutions', lockedFor: ['tok-b'] },
      {
        id: 13,
        version: 1,
        body: 'homework',
        lockedFor: [],
        attachments: [{ id: 131, version: 1, body: 'sheet', lockedFor: [] }],
      },
    ],
  },
  {
    id: 2,
    name: 'Physics',
    members: ['tok-a'],
    files: [{ id: 21, version: 2, body: 'optics', lockedFor: [] }],
  },
];

class NotesSource {
  courses = initial();
  broken = false;

  private check(token: string) {
    if (this.broken) throw new SourceDownError('notes.example is away');
    if (!token.startsWith('tok-')) throw new SourceAuthError('no such token');
  }

  async listCourses(token: string) {
    this.check(token);
    return this.courses.filter((c) => c.members.includes(token));
  }

  async listFiles(token: string, course: Course) {
    this.check(token);
    if (!course.members.includes(token))
      throw new SourceForbiddenError(`course ${course.id}`);
    return course.files;
  }

  async download(token: string, file: NoteFile) {
    this.check(token);
    if (file.lockedFor.includes(token))
      throw new SourceForbiddenError(`file ${file.id}`);
    return Buffer.from(file.body);
  }
}

const manifest: ManifestJson = {
  connector: 'notes',
  title: 'Notes',
  kinds: [
    {
      id: 'token',
      title: 'Notes with a token',
      fields: [
        { key: 'token', label: 'Token', type: 'FIELD_TYPE_TEXT', secret: true },
      ],
    },
  ],
  initiator: 'RUN_INITIATOR_HUB',
  delivery: 'DELIVERY_PULL',
  topType: 'course',
};

const SITE = 'notes.example';

@Connector({ manifest })
class NotesConnector {
  constructor(
    private readonly source: NotesSource,
    // names the content of a file it may not open: the mistake the kit is
    // for
    private readonly leaky = false,
  ) {}

  async configure(input: ConfigureInput) {
    const { token } = input.answers;
    if (typeof token !== 'string' || !token)
      return { error: 'a token, please' };
    return { done: { settings: {}, secrets: { token }, label: 'Notes' } };
  }

  async sync(run: RunContext) {
    const token = run.connection.secrets.token;
    await run.scope('', async () => {
      for (const course of await this.source.listCourses(token)) {
        const key = `${SITE}/course:${course.id}`;
        await run.upsert({ key, type: 'course', title: course.name });
        await run.scope(key, () => this.files(run, token, course, key));
      }
    });
  }

  private async files(
    run: RunContext,
    token: string,
    course: Course,
    parent: string,
    files?: NoteFile[],
  ) {
    for (const file of files ?? (await this.source.listFiles(token, course))) {
      const key = `${SITE}/file:${file.id}`;
      const open = this.leaky || !file.lockedFor.includes(token);
      await run.content(
        {
          key,
          parent,
          type: 'file',
          title: `file ${file.id}`,
          ...(open && { contentId: `${SITE}/file:${file.id}@${file.version}` }),
        },
        () => this.source.download(token, file),
      );
      if (file.attachments)
        await this.files(run, token, course, key, file.attachments);
    }
  }
}

const source = new NotesSource();
const fixture: SourceFixture = {
  a: { kind: 'token', secrets: { token: 'tok-a' } },
  b: { kind: 'token', secrets: { token: 'tok-b' } },
  onlyA: [`${SITE}/course:2`, `${SITE}/file:21`],
  break: () => (source.broken = true),
  restore: () => (source.broken = false),
  remove() {
    source.courses[0].files.splice(0, 1);
    return `${SITE}/file:11`;
  },
  reset: () => (source.courses = initial()),
};

connectorContract(
  'a connector of notes',
  () => new NotesConnector(source),
  fixture,
);

describe('twoUsers', () => {
  beforeEach(() => (source.courses = initial()));

  it('catches content named for a person who may not open it', async () => {
    await expect(
      twoUsers({
        connector: () => new NotesConnector(source, true),
        a: fixture.a,
        b: fixture.b!,
      }),
    ).rejects.toThrow(/b sees as alone/);
  });

  it('catches a key only one person should reach, seen by the other', async () => {
    await expect(
      twoUsers({
        connector: () => new NotesConnector(source),
        a: fixture.a,
        b: fixture.b!,
        onlyA: [`${SITE}/file:11`],
      }),
    ).rejects.toThrow(/b sees notes.example\/file:11, which is a's alone/);
  });
});
