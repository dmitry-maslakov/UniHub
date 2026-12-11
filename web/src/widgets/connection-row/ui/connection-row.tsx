import { Button, Group, Text } from '@mantine/core';
import { modals } from '@mantine/modals';
import { type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ConnectionBadge } from '@/entities/connection';
import { configureAgain, ConfigureModal } from '@/features/add-connection';
import { SignInAgain } from '@/features/sign-in-again';
import type { Schemas } from '@/shared/api';
import { useFormat } from '@/shared/i18n';
import { Row, RowAction, RowBody, RowText } from '@/shared/ui';
import { useConnectionActions } from '../api/connection-actions';

// One of the user's connections: what it is and where it stands, and what
// they may do with it. A rejected one is connected again with the form of
// its kind, which `kinds` holds.
export function ConnectionRow({
  connection,
  kinds,
  note,
  status,
}: {
  connection: Schemas['ConnectionResponse'];
  // the connectors with the kinds a connection of theirs is made as
  kinds: readonly {
    id: string;
    title: string;
    kinds: readonly Schemas['KindResponse'][];
  }[];
  // what to say besides, such as whose it is
  note?: string;
  // where it stands as its runs say, under its words (the page gives it)
  status?: ReactNode;
}) {
  const { t } = useTranslation('connections');
  const { t: common } = useTranslation('common');
  const { date } = useFormat();
  const { remove, sync } = useConnectionActions();
  const [again, setAgain] = useState(false);
  const connector = kinds.find((c) => c.id === connection.connector);
  const kind = connector?.kinds.find((k) => k.id === connection.kind);
  const { label } = connection;

  const confirmRemove = () =>
    modals.openConfirmModal({
      title: t('remove.confirm.title', { label }),
      children: <Text size="sm">{t('remove.confirm.body')}</Text>,
      labels: {
        confirm: t('remove.confirm.action'),
        cancel: common('action.keep'),
      },
      confirmProps: { color: 'red' },
      onConfirm: () => remove.mutate(connection.id),
    });

  return (
    <Row>
      <RowBody>
        <RowText
          title={label}
          badges={<ConnectionBadge status={connection.status} />}
          meta={[
            // the kind only where it tells something: the connector has
            // more than one, or no title but its id (an admin's list).
            // Else the line says the same twice ("Canvas, Canvas account")
            connector &&
            kind &&
            (connector.kinds.length > 1 || connector.title === connector.id)
              ? t('kindOf', { connector: connector.title, kind: kind.title })
              : (connector?.title ?? connection.connector),
            note,
            connection.expiresAt &&
              t('expires', { date: date(connection.expiresAt) }),
          ]}
        />
        {status}
      </RowBody>
      <RowAction>
        <Group gap="xs" wrap="wrap">
          {kind && (
            <Button
              variant={connection.status === 'rejected' ? 'filled' : 'default'}
              size="sm"
              aria-label={t('action.reconnectAria', { label })}
              onClick={() => setAgain(true)}
            >
              {t('action.reconnect')}
            </Button>
          )}
          {connection.status === 'active' && (
            <Button
              variant="default"
              size="sm"
              aria-label={t('action.syncAria', { label })}
              loading={sync.isPending}
              onClick={() => sync.mutate(connection.id)}
            >
              {t('action.sync')}
            </Button>
          )}
          <Button
            variant="subtle"
            color="red"
            size="sm"
            aria-label={t('action.removeAria', { label })}
            onClick={confirmRemove}
          >
            {t('action.remove')}
          </Button>
        </Group>
      </RowAction>
      {kind && (
        <ConfigureModal
          title={t('reconnect.dialog', { label })}
          kind={kind}
          submit={configureAgain(connection.id)}
          freshSession={<SignInAgain message={t('freshSession')} />}
          opened={again}
          onClose={() => setAgain(false)}
        />
      )}
    </Row>
  );
}
