// what the navigation holds, in order; `label` is a key of the shell
// namespace and a `to` must name a route
export type NavLabelKey =
  | 'nav.myCourses'
  | 'nav.myFiles'
  | 'nav.search'
  | 'nav.connections'
  | 'nav.connect';

export interface NavItem {
  to: '/' | '/files' | '/search' | '/connections' | '/connect';
  label: NavLabelKey;
}

export const navItems: NavItem[] = [
  { to: '/', label: 'nav.myCourses' },
  { to: '/files', label: 'nav.myFiles' },
  { to: '/search', label: 'nav.search' },
  { to: '/connections', label: 'nav.connections' },
  { to: '/connect', label: 'nav.connect' },
];
