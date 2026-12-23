import { MAX_PART } from '@app/plugin-sdk';
import { toParts } from './parts.js';

describe('toParts', () => {
  it('ends lines with LF and composes letters', () => {
    const decomposed = Buffer.from('čvor\r\nmreža\rkraj');
    expect(toParts(decomposed, 'lines', MAX_PART)).toEqual([
      'čvor\nmreža\nkraj',
    ]);
  });

  it('reads a notebook that is not one as the text it is', () => {
    const broken = Buffer.from('{ "cells": [\n# A\n# B\n');
    expect(toParts(broken, 'notebook', MAX_PART)).toEqual([
      '{ "cells": [\n# A\n# B\n',
    ]);
  });
});
