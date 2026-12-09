import { hostOf, Site } from './site.js';

describe('Site', () => {
  it("is a site's https origin, from the address of any page of it", () => {
    for (const address of [
      'https://canvas.example.edu',
      'HTTPS://Canvas.Example.EDU/',
      'https://canvas.example.edu:443/courses/1?x=1#y',
      ' canvas.example.edu/login ',
    ])
      expect(Site.parse(address)).toBe('https://canvas.example.edu');
  });

  it('refuses another scheme, a port, a user, an IP or a name that is no domain', () => {
    for (const bad of [
      '',
      'http://canvas.example.edu',
      'ftp://canvas.example.edu',
      'https://canvas.example.edu:8443',
      'canvas.example.edu:8443',
      'https://me:secret@canvas.example.edu',
      'https://me@canvas.example.edu',
      'https://10.0.0.1',
      'https://0x7f000001',
      'https://[::1]',
      'https://localhost',
      'https://opensearch',
      'https://canvas.example.edu.',
      'not an address',
    ])
      expect(Site.safeParse(bad).success, bad).toBe(false);
  });

  it('names its keys by the host', () => {
    expect(hostOf(Site.parse('https://canvas.example.edu'))).toBe(
      'canvas.example.edu',
    );
  });
});
