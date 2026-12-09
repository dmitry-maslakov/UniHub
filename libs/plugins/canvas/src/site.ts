import { z } from 'zod';

// The address of a school's Canvas, as the origin the connector keeps it:
// https, a registered domain name, no port, no userinfo, and never an IP
// literal. The address of any page of it gives it, its scheme left out too:
// 'Canvas.Example.edu/courses/1' is 'https://canvas.example.edu'. It stays
// one string, so a connection's settings can hold it as it is.
export const Site = z
  .string()
  .trim()
  .transform((value) =>
    /^[a-z][a-z\d+.-]*:/i.test(value) ? value : `https://${value}`,
  )
  .pipe(z.url({ protocol: /^https$/, hostname: z.regexes.domain }))
  .transform((value, ctx) => {
    const url = new URL(value);
    if (url.port || url.username || url.password) {
      ctx.addIssue({
        code: 'custom',
        message: 'an https address with no port and no user in it',
        input: value,
      });
      return z.NEVER;
    }
    return url.origin;
  })
  .brand<'CanvasSite'>();
export type Site = z.output<typeof Site>;

// what the keys of the connector's things begin with: the site's own name,
// so another site, a made-up one included, has keys of its own
export const hostOf = (site: Site) => new URL(site).host;
