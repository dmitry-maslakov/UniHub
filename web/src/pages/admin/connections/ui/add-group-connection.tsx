import { Button, Group, Select } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { configureForGroup, ConfigureModal } from '@/features/add-connection';
import { SignInAgain } from '@/features/sign-in-again';
import { Section } from '@/shared/ui';
import { adminConnectorsQuery, groupsQuery } from '../api/admin-connections';

// Connects a source for a group: the group, the connector and the kind of
// connection to make, then the kind's own form
export function AddGroupConnection() {
  const { t } = useTranslation('admin');
  const groups = useQuery(groupsQuery());
  const connectors = useQuery(adminConnectorsQuery());
  const [groupId, setGroupId] = useState<string | null>(null);
  const [connectorId, setConnectorId] = useState<string | null>(null);
  const [kindId, setKindId] = useState<string | null>(null);
  const [open, setOpen] = useState(false);

  const offered = (connectors.data ?? []).filter(
    (connector) => connector.described && connector.groupKinds.length,
  );
  const connector = offered.find((c) => c.id === connectorId);
  const kind = connector?.groupKinds.find((k) => k.id === kindId);
  const group = groups.data?.find((g) => g.id === groupId);

  return (
    <Section
      title={t('connections.add.title')}
      description={t('connections.add.description')}
    >
      <Group align="flex-end" wrap="wrap" gap="sm">
        <Select
          label={t('connections.add.group')}
          data={(groups.data ?? []).map((g) => ({
            value: g.id,
            label: g.name,
          }))}
          value={groupId}
          onChange={setGroupId}
          nothingFoundMessage={t('connections.add.noGroups')}
        />
        <Select
          label={t('connections.add.connector')}
          data={offered.map((c) => c.id)}
          value={connectorId}
          onChange={(value) => {
            setConnectorId(value);
            setKindId(null);
          }}
          nothingFoundMessage={t('connections.add.noConnectors')}
        />
        <Select
          label={t('connections.add.kind')}
          data={(connector?.groupKinds ?? []).map((k) => ({
            value: k.id,
            label: k.title,
          }))}
          value={kindId}
          onChange={setKindId}
          disabled={!connector}
        />
        <Button
          variant="default"
          disabled={!group || !connector || !kind}
          onClick={() => setOpen(true)}
        >
          {t('connections.add.action')}
        </Button>
      </Group>
      {group && connector && kind && (
        <ConfigureModal
          title={t('connections.add.dialog', {
            connector: connector.id,
            kind: kind.title,
            group: group.name,
          })}
          kind={kind}
          submit={configureForGroup(group.id, connector.id, kind.id)}
          freshSession={<SignInAgain message={t('connections.freshSession')} />}
          opened={open}
          onClose={() => setOpen(false)}
        />
      )}
    </Section>
  );
}
