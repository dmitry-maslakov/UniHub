import { noCoursesNote } from './no-courses.js';

const url = 'https://hub.example/sources';

describe('noCoursesNote', () => {
  it('says where to connect a source when the user reads through none', () => {
    for (const connections of [[], [{ readable: false }]])
      expect(noCoursesNote(connections, url)).toBe(
        `No courses: the user hasn't connected a source yet. They can at ${url}.`,
      );
  });

  it('guesses at nothing once a connection is read through', () => {
    expect(
      noCoursesNote([{ readable: false }, { readable: true }], url),
    ).toBeNull();
  });
});
