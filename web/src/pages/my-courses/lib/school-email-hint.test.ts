import { beforeEach, describe, expect, it } from 'vitest';
import {
  hintDomains,
  hintGroups,
  readDismissed,
  writeDismissed,
} from './school-email-hint';

const ftn = {
  id: 'ftn',
  name: 'FTN',
  emailDomains: ['uns.ac.rs', 'ftn.uns.ac.rs'],
  member: false,
};
const lab = { id: 'lab', name: 'Lab', emailDomains: [], member: false };

describe('hintGroups', () => {
  it('names the groups by email for someone in none', () => {
    expect(hintGroups([ftn, lab])).toEqual([ftn]);
  });

  it('names none for a member of any group, by email or by hand', () => {
    expect(hintGroups([{ ...ftn, member: true }])).toEqual([]);
    expect(hintGroups([ftn, { ...lab, member: true }])).toEqual([]);
  });

  it('names none when no group takes members by email', () => {
    expect(hintGroups([])).toEqual([]);
  });
});

describe('hintDomains', () => {
  it('names each domain once', () => {
    const pmf = {
      ...ftn,
      id: 'pmf',
      emailDomains: ['uns.ac.rs', 'pmf.uns.ac.rs'],
    };
    expect(hintDomains([ftn, pmf])).toEqual([
      '@uns.ac.rs',
      '@ftn.uns.ac.rs',
      '@pmf.uns.ac.rs',
    ]);
  });
});

describe('the dismissal', () => {
  beforeEach(() => localStorage.clear());

  it('is remembered on this browser, for the user who dismissed it', () => {
    expect(readDismissed('bo')).toBe(false);
    writeDismissed('bo');
    expect(readDismissed('bo')).toBe(true);
    expect(readDismissed('ana')).toBe(false);
  });
});
