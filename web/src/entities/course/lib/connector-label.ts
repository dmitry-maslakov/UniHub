// The name a connector is shown by, as the hub lists it; its id while the
// list loads or for one the user can't list (a group's, a retired one)
export const connectorLabel = (
  connector: string,
  connectors?: readonly { id: string; title: string }[],
) => connectors?.find((c) => c.id === connector)?.title || connector;
