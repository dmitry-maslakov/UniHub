// what the navigation holds, in order; `label` is a key of the shell
// namespace and a `to` must name a route
export type NavLabelKey =
  | 'nav.myCourses'
  | 'nav.search'
  | 'nav.connections'
  | 'nav.subscriptions'
  | 'nav.connect'
  | 'nav.admin';

export interface NavItem {
  to:
    '/' | '/search' | '/connections' | '/subscriptions' | '/connect' | '/admin';
  label: NavLabelKey;
  adminOnly?: true;
}

export const navItems: NavItem[] = [
  { to: '/', label: 'nav.myCourses' },
  { to: '/search', label: 'nav.search' },
  { to: '/connections', label: 'nav.connections' },
  { to: '/subscriptions', label: 'nav.subscriptions' },
  { to: '/connect', label: 'nav.connect' },
  { to: '/admin', label: 'nav.admin', adminOnly: true },
];
