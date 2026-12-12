import { z } from 'zod';
import { Instance } from '@app/plugin-sdk';

// The address of a school's Canvas, as the origin the connector keeps it
// (the kernel's Instance: https, a registered domain name, no port or
// userinfo, never an IP literal), branded so no other Instance passes for it
export const Site = Instance.brand<'CanvasSite'>();
export type Site = z.output<typeof Site>;

// what the keys of the connector's things begin with: the site's own name,
// so another site, a made-up one included, has keys of its own
export const hostOf = (site: Site) => new URL(site).host;
