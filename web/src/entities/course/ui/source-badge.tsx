import { Badge } from '@mantine/core';
import { useConnectorLabel } from '../model/use-connector-label';

// Where a course comes from, small and quiet beside its name
export function SourceBadge({ connector }: { connector: string }) {
  const label = useConnectorLabel();
  return <Badge style={{ flexShrink: 0 }}>{label(connector)}</Badge>;
}
