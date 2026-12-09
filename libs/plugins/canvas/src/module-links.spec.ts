import { linked } from './module-links.js';

describe('module links', () => {
  it('name what the modules link to of one type once', () => {
    const items = [
      { type: 'Page', page_url: 'syllabus' },
      { type: 'File', content_id: 1 },
      { type: 'Page', page_url: 'syllabus' },
      { type: 'Page', page_url: 'lab-1' },
    ];
    expect([...linked(items, 'Page', 'page_url')]).toEqual([
      'syllabus',
      'lab-1',
    ]);
  });
});
