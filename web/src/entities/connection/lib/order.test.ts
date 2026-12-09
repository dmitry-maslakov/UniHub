import { describe, expect, it } from 'vitest';
import type { Schemas } from '@/shared/api';
import { orderConnections } from './order';

const connection = (
  label: string,
  status: Schemas['ConnectionResponse']['status'],
  connector = 'canvas',
) => ({ label, status, connector });

describe('orderConnections', () => {
  it('puts the rejected first, then the disabled, then the rest by connector and name', () => {
    const list = [
      connection('Beta', 'active'),
      connection('Wiki', 'active', 'pmwiki'),
      connection('Old', 'disabled'),
      connection('Alpha 10', 'active'),
      connection('Alpha 2', 'active'),
      connection('Gone', 'rejected', 'pmwiki'),
    ];
    expect(orderConnections(list).map((c) => c.label)).toEqual([
      'Gone',
      'Old',
      'Alpha 2',
      'Alpha 10',
      'Beta',
      'Wiki',
    ]);
    expect(list[0]!.label).toBe('Beta');
  });
});
