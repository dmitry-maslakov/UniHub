import { canvasSettings } from './canvas.config.js';

describe('canvas settings', () => {
  it('name a user agent that names neither the hub nor its owner', () => {
    expect(canvasSettings.parse({})).toEqual({
      sites: null,
      userAgent: 'course-sync',
    });
    expect(
      canvasSettings.parse({ CANVAS_USER_AGENT: 'hub of A. Student' })
        .userAgent,
    ).toBe('hub of A. Student');
  });

  it('take the sites a connection may be made with as origins, in a list', () => {
    expect(
      canvasSettings.parse({
        CANVAS_SITES: 'https://Canvas.example.edu/, lms.example.org/login ,',
      }).sites,
    ).toEqual(['https://canvas.example.edu', 'https://lms.example.org']);
  });

  it('take any site when none is named', () => {
    for (const sites of [undefined, ''])
      expect(canvasSettings.parse({ CANVAS_SITES: sites }).sites).toBeNull();
  });

  it('refuse a site that is no https one, or a list of nothing', () => {
    for (const sites of [
      'ftp://canvas.example.edu',
      'http://canvas.example.edu',
      'https://canvas.example.edu:8443',
      'https://canvas.example.edu, nonsense',
      ' , ',
    ])
      expect(canvasSettings.safeParse({ CANVAS_SITES: sites }).success).toBe(
        false,
      );
  });
});
