import { wikiAddress } from './pmwiki.address.js';

const parse = (address: string) => wikiAddress.safeParse(address);

describe('wikiAddress', () => {
  it.each([
    ['https://faculty.example.edu/ana', 'https://faculty.example.edu/ana/'],
    ['https://faculty.example.edu/dept/', 'https://faculty.example.edu/dept/'],
    ['https://wiki.example.org', 'https://wiki.example.org/'],
    // the script that serves it, as it is
    [
      'https://faculty.example.edu/old/pmwiki.php',
      'https://faculty.example.edu/old/pmwiki.php',
    ],
  ])('takes %s as %s', (address, expected) => {
    expect(parse(address).data).toBe(expected);
  });

  it.each([
    'http://faculty.example.edu/ana/',
    'https://faculty.example.edu:8443/ana/',
    'https://user@faculty.example.edu/ana/',
    'https://faculty.example.edu/ana/?n=Main.Teaching',
    'https://faculty.example.edu/ana/#top',
    'https://10.0.0.7/ana/',
    'faculty.example.edu/ana/',
    '',
  ])('refuses %j', (address) => {
    expect(parse(address).success).toBe(false);
  });
});
