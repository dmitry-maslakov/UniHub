import { useQuery } from '@tanstack/react-query';
import { connectorsQuery } from '../api/connectors-query';
import { connectorLabel } from '../lib/connector-label';

// connector id -> the name it is shown by
export function useConnectorLabel() {
  const connectors = useQuery(connectorsQuery()).data;
  return (connector: string) => connectorLabel(connector, connectors);
}
