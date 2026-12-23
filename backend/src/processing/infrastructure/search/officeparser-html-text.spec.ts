import { MAX_CHARS, OfficeParserHtmlText } from './officeparser-html-text.js';

describe('OfficeParserHtmlText', () => {
  const html = new OfficeParserHtmlText();

  it('reads each string as office-text reads a page: tags, scripts and styles left out, entities decoded, plain text as it is', async () => {
    expect(
      await html.textsOf([
        '<p>The exam is on <b>Monday</b> &amp; Tuesday.</p><script>track()</script><style>p{}</style><ul><li>room 1</li></ul>',
        'Bring a pen, a < b',
      ]),
    ).toEqual([
      'The exam is on Monday & Tuesday.\n- room 1',
      'Bring a pen, a < b',
    ]);
  });

  it('reads one it refuses as nothing, the others as they are', async () => {
    const deep = `${'<div>'.repeat(300)}deep${'</div>'.repeat(300)}`;

    expect(await html.textsOf(['kept', deep])).toEqual(['kept', '']);
  });

  it('reads a page to be read by a person: its paragraphs apart, a list a line per item', async () => {
    expect(
      await html.readable(
        '<h2>Exam</h2><p>On <b>Monday</b> &amp; in room 3.<br>Bring:</p><ul><li>a pen</li><li>an ID</li></ul><p>&nbsp;</p><div>Good luck</div><script>track()</script>',
      ),
    ).toBe(
      'Exam\n\nOn Monday & in room 3.\nBring:\n\n- a pen\n- an ID\n\nGood luck',
    );
  });

  it('gives a link its address after its text, once, and none that leads nowhere', async () => {
    const links = [
      '<a href="https://x.test/a?b=1&amp;c=2">the <b>materials</b> </a>here',
      '<a href="https://x.test/call"></a>',
      '<a href="https://x.test/a/">https://x.test/a</a>',
      '<a href="https://x.test/">x.test</a>',
      '<a href="mailto:ana@x.test?subject=Exam">Ana</a>',
      '<a href="mailto:ana@x.test">ana@x.test</a>',
      '<a href="#top">up</a>',
      '<a href="javascript:go()">go</a>',
      '<a href="data:text/plain,x">data</a>',
      '<a href="../files/2">notes</a>',
      '<a href="https://x.test/map"><img src="m.png" alt="Map"></a>',
      '<a href="https://x.test/d"><div>a block</div></a>',
    ];
    const page = links.map((link) => `<p>${link}</p>`).join('');

    expect(
      (await html.readable(page, 'https://wiki.test/os/labs/1')).split('\n\n'),
    ).toEqual([
      'the materials (https://x.test/a?b=1&c=2) here',
      'https://x.test/call',
      'https://x.test/a',
      'x.test',
      'Ana (ana@x.test)',
      'ana@x.test',
      'up',
      'go',
      'data',
      'notes (https://wiki.test/os/files/2)',
      '[Image: Map] (https://x.test/map)',
      'a block\n(https://x.test/d)',
    ]);
    // an address relative to nothing known
    expect(await html.readable('<a href="../files/2">notes</a>')).toBe('notes');
  });

  it('gives a video or a page shown inside the post its title and address', async () => {
    const parts = [
      'Watch <iframe src="https://yt.test/v" title="Lecture 1"></iframe> first',
      '<iframe src="/embed/2"></iframe>',
      '<video controls><source src="https://x.test/a.mp4">No video here</video>',
      '<object data="https://x.test/b.pdf"><embed src="https://x.test/b.pdf"></object>',
      '<audio>No sound here</audio>',
      '<iframe src="javascript:go()"></iframe>end',
    ];
    const page = parts.map((part) => `<p>${part}</p>`).join('');

    expect(
      (await html.readable(page, 'https://x.test/1')).split('\n\n'),
    ).toEqual([
      'Watch Lecture 1 (https://yt.test/v) first',
      'https://x.test/embed/2',
      'https://x.test/a.mp4',
      'https://x.test/b.pdf',
      'No sound here',
      'end',
    ]);
  });

  it('refuses a page of too much markup before it takes the memory, as long as the hub keeps', async () => {
    const most = 1024 * 1024;
    const page = (part: string) => part.repeat(most / part.length);

    await expect(html.readable(page('<p><font>'))).rejects.toThrow('nested');
    await expect(html.readable(page('<li>a'))).rejects.toThrow('too many');
    // indented by every list it is in
    await expect(
      html.readable('<ul><li>'.repeat(45) + '<br>a'.repeat(20_000)),
    ).rejects.toThrow('too many');
  });

  it('reads tables, code, formulas and lists in lists line by line', async () => {
    expect(
      await html.readable(
        '<table><tr><th>Day</th><th>Room</th></tr><tr><td><p>Mon</p></td><td>3</td></tr></table><pre>if (a &lt; b)\n  return;</pre><p>Here <img alt="LaTeX: \\frac{a}{b}"> is</p><ol start="3"><li>one<ul><li>deep</li></ul></li><li><p>two</p></li></ol>',
      ),
    ).toBe(
      [
        'Day | Room\nMon | 3',
        'if (a < b)\n  return;',
        'Here [Image: LaTeX: \\frac{a}{b}] is',
        ' 3. one\n    - deep\n 4. two',
      ].join('\n\n'),
    );
  });

  it('reads none of strings past its limit, nor starts a thread for none', async () => {
    await expect(html.textsOf(['x'.repeat(MAX_CHARS + 1)])).rejects.toThrow(
      `past ${MAX_CHARS}`,
    );
    await expect(html.readable('x'.repeat(MAX_CHARS + 1))).rejects.toThrow(
      `past ${MAX_CHARS}`,
    );
    expect(await html.textsOf([])).toEqual([]);
  });
});
