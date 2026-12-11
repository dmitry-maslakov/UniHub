import '@testing-library/jest-dom/vitest';
import { notifications } from '@mantine/notifications';
import { cleanup, configure } from '@testing-library/react';
import { afterAll, afterEach } from 'vitest';
import { i18n } from '@/shared/i18n';
import { server } from './server';

// a findBy waits longer than Testing Library's 1s: with every file's jsdom
// at once on a busy machine, a page of many rows may take more to render
configure({ asyncUtilTimeout: 3000 });

// what jsdom lacks and Mantine reads (Mantine's Vitest guide)
const { getComputedStyle } = window;
window.getComputedStyle = (element) => getComputedStyle(element);
window.HTMLElement.prototype.scrollIntoView = () => {};
Object.defineProperty(window, 'matchMedia', {
  writable: true,
  value: (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  }),
});
window.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

// every request the app makes is one a test answers. Listening before the
// specs import the app: its clients keep the fetch they find at creation
server.listen({ onUnhandledFrame: 'error' });
afterEach(async () => {
  server.resetHandlers();
  cleanup();
  // the tests speak English, and what a test chose is not kept
  localStorage.clear();
  await i18n.changeLanguage('en');
  // its store outlives a rendered app
  notifications.clean();
});
afterAll(() => server.close());
