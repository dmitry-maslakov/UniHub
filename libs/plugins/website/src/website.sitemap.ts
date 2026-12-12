import { load } from 'cheerio';
import type { Section } from './website.config.js';

export interface Listed {
  // the page's pathname, its id
  path: string;
  url: URL;
  lastmod: string | null;
}

// a lastmod with a control character in it is none
const CONTROL = /\p{Cc}/u;
const dateOf = (text: string) => {
  const date = text.trim();
  return date && !CONTROL.test(date) ? date : null;
};

// The pages a sitemap lists for a section: those on the site whose pathname
// the section takes, each pathname once (the first listing's lastmod).
export function listed(xml: string, origin: string, section: Section) {
  const $ = load(xml, { xml: true });
  const pages = new Map<string, Listed>();
  for (const entry of $('url')) {
    const url = parse($(entry).children('loc').text().trim(), origin);
    if (url?.origin !== origin) continue;
    const { pathname } = url;
    if (section.include && !section.include.test(pathname)) continue;
    if (section.exclude?.test(pathname)) continue;
    if (!pages.has(pathname))
      pages.set(pathname, {
        path: pathname,
        url,
        lastmod: dateOf($(entry).children('lastmod').text()),
      });
  }
  return [...pages.values()];
}

function parse(href: string, base: string) {
  if (!href) return null;
  try {
    const url = new URL(href, base);
    url.hash = '';
    return url;
  } catch {
    return null;
  }
}
