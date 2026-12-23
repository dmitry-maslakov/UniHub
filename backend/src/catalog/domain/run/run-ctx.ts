// Who a run writes as (connectors-v3.md, §2, §5): its connection, and the
// space the hub puts its keys, content ids and sets in. The runs module
// makes one from the run's token (or for a builtin connector, in process);
// what a run writes touches only its connection's links.
export interface RunCtx {
  runId: string;
  connectionId: string;
  // the connector's name for a trusted connector, 'p:' and the connection's
  // id for a personal one
  space: string;
  // trusted: builtin or the operator's; personal: someone else's code, kept
  // to its own space, with quotas, never told what the hub has
  trusted: boolean;
  // the manifest's top item type (a course): a link's root is the nearest
  // item of it at or above the link
  topType: string;
}
