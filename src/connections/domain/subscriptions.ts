// A user's subscriptions to groups' connections (connectors-v3.md, §3):
// what a search covers by default besides the user's own. They give no
// access.
export abstract class SubscriptionRepository {
  abstract add(userId: string, connectionId: string): Promise<void>;
  abstract remove(userId: string, connectionId: string): Promise<void>;
  abstract ofUser(userId: string): Promise<ReadonlySet<string>>;
  abstract removeAllOf(userId: string): Promise<void>;
}
