import { Stack } from '@mantine/core';
import { useTranslation } from 'react-i18next';
import { Section } from '@/shared/ui';
import { AdminHeader } from '@/widgets/admin-header';
import { AddGroupConnection } from './add-group-connection';
import { ConnectorsSection } from './connectors-section';
import { GroupConnectionsSection } from './group-connections-section';
import { RegisterConnectorForm } from './register-connector-form';

// The groups' connections and the connectors they come from
export function AdminConnectionsPage() {
  const { t } = useTranslation('admin');
  return (
    <>
      <AdminHeader current="connections" />
      <Stack gap="xxl">
        <GroupConnectionsSection />
        <AddGroupConnection />
        <ConnectorsSection />
        <Section title={t('connections.register.title')}>
          <RegisterConnectorForm />
        </Section>
      </Stack>
    </>
  );
}
