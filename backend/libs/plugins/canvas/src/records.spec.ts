import type { Instance } from '@app/plugin-sdk';
import { assignmentItem, bodyText, Keys } from './records.js';

describe("a body as an item's text", () => {
  it.each([
    undefined,
    null,
    '',
    ' \n',
    '<p>&nbsp;</p>',
    '<div><br/>\u00a0</div>',
  ])('is none for %j, which says nothing', (body) => {
    expect(bodyText(body)).toBeUndefined();
  });

  it('is kept for a picture alone', () => {
    const html = '<p><img src="https://canvas.example.edu/map.png"></p>';
    expect(bodyText(html)).toBe(html);
  });

  it.each([
    ['?verifier=k3y', ''],
    ['?verifier=k3y&amp;wrap=1', '?wrap=1'],
    ['?verifier=k3y&wrap=1', '?wrap=1'],
    ['?wrap=1&amp;verifier=k3y&amp;b=2', '?wrap=1&amp;b=2'],
    ['?wrap=1&verifier=k3y&b=2', '?wrap=1&b=2'],
    ['?wrap=1&amp;verifier=k3y', '?wrap=1'],
  ])('has file links without their key: %s', (query, left) => {
    const link = (search: string) =>
      `<a href="https://canvas.example.edu/files/2/download${search}">notes</a>`;
    expect(bodyText(link(query))).toBe(link(left));
  });

  it('is cut to what the hub takes, no character split', () => {
    const most = 1024 * 1024;
    expect(bodyText('a'.repeat(most))).toHaveLength(most);
    expect(bodyText('a'.repeat(most - 1) + '😀')).toBe('a'.repeat(most - 1));
    expect(bodyText('a'.repeat(most - 2) + '😀b')).toBe(
      'a'.repeat(most - 2) + '😀',
    );
  });

  it('ends before a tag the cut left unfinished', () => {
    const words = 'a'.repeat(1024 * 1024 - 5);
    expect(bodyText(`${words}<a href="/files/2">notes</a>`)).toBe(words);
    // not cut: as Canvas gave it
    expect(bodyText('1 <2')).toBe('1 <2');
  });
});

it("keeps a graded discussion's message out of its assignment's meta", () => {
  const { meta } = assignmentItem(
    new Keys('https://canvas.example.edu' as Instance),
    101,
    {
      id: 903,
      name: 'Discuss',
      html_url: 'https://canvas.example.edu/courses/101/assignments/903',
      description: '<p>Say hi.</p>',
      discussion_topic: { id: 703, message: '<p>Say hi.</p>' },
    },
  );
  expect(meta).toMatchObject({ id: 903, discussion_topic: { id: 703 } });
  expect(meta).not.toHaveProperty('discussion_topic.message');
});
