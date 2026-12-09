// Who a connection belongs to (connectors-v3.md, §2): a user who connected
// it, or a group an operator connected it for. Identity's ids, which the
// hub's other modules name without a foreign key.
export type OwnerType = 'user' | 'group';

export interface Owner {
  type: OwnerType;
  id: string;
}

export const userOwner = (id: string): Owner => ({ type: 'user', id });
export const groupOwner = (id: string): Owner => ({ type: 'group', id });

export const sameOwner = (a: Owner, b: Owner) =>
  a.type === b.type && a.id === b.id;
