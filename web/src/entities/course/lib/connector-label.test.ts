import { describe, expect, it } from 'vitest';
import { connectorLabel } from './connector-label';

describe('connectorLabel', () => {
  it('names a connector by its title, or by its id when it has none', () => {
    const connectors = [
      { id: 'canvas', title: 'Canvas' },
      { id: 'acs', title: '' },
    ];
    expect(connectorLabel('canvas', connectors)).toBe('Canvas');
    expect(connectorLabel('acs', connectors)).toBe('acs');
    expect(connectorLabel('other', connectors)).toBe('other');
    expect(connectorLabel('canvas')).toBe('canvas');
  });
});
