import { z } from 'zod';

// A wiki's address, as its pages' addresses start: https, a DNS name, no
// port, user, query or fragment, ending in a slash
// (https://faculty.example.edu/wiki/), or in the script that serves it,
// left as it is (https://faculty.example.edu/wiki/pmwiki.php, its pages
// ?n=Group.Name of it).
export const wikiAddress = z
  .url({ protocol: /^https$/, hostname: z.regexes.domain })
  .transform((value, ctx) => {
    const url = new URL(value);
    if (url.port || url.username || url.password || url.search || url.hash) {
      ctx.issues.push({
        code: 'custom',
        message: 'an https address with no port, user, query or fragment',
        input: value,
      });
      return z.NEVER;
    }
    if (!/(?:\/|\.php)$/.test(url.pathname)) url.pathname += '/';
    return url.href;
  });
