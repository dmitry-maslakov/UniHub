import type { LookupAddress } from 'node:dns';
import { lookup as dnsLookup } from 'node:dns/promises';
import { isIP, type LookupFunction } from 'node:net';
import type { CreateAxiosDefaults } from 'axios';
import ipaddr from 'ipaddr.js';
import { Agent, buildConnector } from 'undici';
import {
  RequestFilteringHttpAgent,
  RequestFilteringHttpsAgent,
  type RequestFilteringAgentOptions,
} from 'request-filtering-agent';

// The most a portal's answer may be, a file's content aside: the hub caps
// that as it stores it (STORAGE_MAX_FILE_MB), and stops reading there.
export const MAX_ANSWER_BYTES = 64 * 1024 * 1024;
// a chain of redirects longer than this is no portal's
const MAX_REDIRECTS = 5;

// What every request a portal plugin makes goes through, at every hop:
// agents that check the address each connection goes to once its name is
// looked up, and refuse one that isn't public (private, loopback,
// link-local, a cluster's), so neither an address a user typed, nor a
// redirect, nor a name that looks up elsewhere the second time (DNS
// rebinding) reaches the hub's own network; no proxy from the environment,
// which would make the connections in their place; and caps on redirects
// and on an answer's size. Axios's options, as plugins make requests with
// it. `filter` is for this file's spec, which needs one address let in.
export const guarded = (filter: RequestFilteringAgentOptions = {}) =>
  ({
    httpAgent: new RequestFilteringHttpAgent({ keepAlive: true, ...filter }),
    httpsAgent: new RequestFilteringHttpsAgent({ keepAlive: true, ...filter }),
    proxy: false,
    maxRedirects: MAX_REDIRECTS,
    maxContentLength: MAX_ANSWER_BYTES,
  }) satisfies CreateAxiosDefaults;

// Where Node's own clients don't go (undici, which fetch() is): a dispatcher
// with the agents' rule, that an address a connection goes to is a public
// unicast one, at every hop and after every lookup. `allow` lets the listed
// addresses in, for specs. Pass it to undici's own request() or fetch() as
// their `dispatcher` (Node's global fetch carries an undici of its own).
export function guardedDispatcher(
  options: {
    allow?: string[];
    // in place of DNS, for specs
    resolve?: (hostname: string) => Promise<LookupAddress[]>;
  } = {},
) {
  const allowed = (address: string) =>
    options.allow?.includes(address) || isPublicAddress(address);
  const resolve =
    options.resolve ?? ((hostname) => dnsLookup(hostname, { all: true }));
  const lookup: LookupFunction = (hostname, lookupOptions, callback) => {
    resolve(hostname).then(
      (all) => {
        const bad = all.find((a) => !allowed(a.address));
        if (bad) return callback(refusal(hostname, bad.address), '', 0);
        if (!lookupOptions.all)
          return callback(null, all[0].address, all[0].family);
        (callback as unknown as (e: null, a: LookupAddress[]) => void)(
          null,
          all,
        );
      },
      (error: NodeJS.ErrnoException) => callback(error, '', 0),
    );
  };
  const connect = buildConnector({ lookup });
  return new Agent({
    connect: (to, callback) => {
      // an address typed in is never looked up
      const host = to.hostname.replace(/^\[|\]$/g, '');
      if (isIP(host) && !allowed(host))
        return callback(refusal(host, host), null);
      connect(to, callback);
    },
  });
}

// An address on the public internet: not private, loopback, link-local,
// a cluster's or a meta one (0.0.0.0), an IPv4 inside an IPv6 alike
export function isPublicAddress(address: string) {
  try {
    return ipaddr.process(address).range() === 'unicast';
  } catch {
    return false;
  }
}

// in the agents' words, so refusedByGuard() knows it
const refusal = (host: string, address: string) =>
  new Error(
    `DNS lookup ${address}(host:${host}) is not allowed. Because, It is not a public IP address.`,
  );

// the same agents for every portal request, whoever gave its address: a
// user or the plugin's settings
export const portalRequests = guarded();

// how the agents say they refused an address
const REFUSED = /^DNS lookup .+ is not allowed\b/;

// Whether a request failed as the guard refused where it went, its error
// or what caused it: no answer came, and none would on a retry.
export function refusedByGuard(error: unknown) {
  for (let at = error; at instanceof Error; at = at.cause)
    if (REFUSED.test(at.message)) return true;
  return false;
}

// seconds in a Retry-After header, its delay or its date; undefined when it
// says neither
export function retryAfterOf(
  value: unknown,
  now = Date.now(),
): number | undefined {
  if (typeof value !== 'string' || !value.trim()) return undefined;
  const text = value.trim();
  if (/^\d+$/.test(text)) return Number(text);
  const at = Date.parse(text);
  if (Number.isNaN(at)) return undefined;
  return Math.max(0, Math.ceil((at - now) / 1000));
}
