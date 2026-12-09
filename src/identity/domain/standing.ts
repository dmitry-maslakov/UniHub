// Where a reader stands for access (connectors-v3.md, §3): an admin reads
// everything, a banned user nothing, through any route or key. Anyone else
// reads what their connections and their groups' give them (AccessScope,
// access's), and the courses granted them by hand, by catalog's course ids.
export type Standing =
  | { readonly kind: 'admin' }
  | { readonly kind: 'banned' }
  | { readonly kind: 'reader'; readonly courses: readonly string[] };
