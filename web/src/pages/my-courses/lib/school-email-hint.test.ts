import { beforeEach, describe, expect, it } from 'vitest';
import { hintGroups, readDismissed, writeDismissed } from './school-email-hint';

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

describe('the dismissal', () => {
  beforeEach(() => localStorage.clear());

  it('is remembered on this browser', () => {
    expect(readDismissed()).toBe(false);
    writeDismissed();
    expect(readDismissed()).toBe(true);
  });
});
