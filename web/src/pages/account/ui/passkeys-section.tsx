import { Button, Text } from '@mantine/core';
import { modals } from '@mantine/modals';
import { notifications } from '@mantine/notifications';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { authClient, authError, passkeyResult } from '@/shared/api';
import { useFormat } from '@/shared/i18n';
import { authMessage } from '@/shared/lib';
import {
  ListSkeleton,
  QueryState,
  Row,
  RowAction,
  RowList,
  RowText,
  Section,
} from '@/shared/ui';
import { passkeysQuery } from '../api/passkeys';
import { deviceName } from '../lib/device-name';

// The passkeys the user signs in with: one added for this device, named
// after it, and any removed
export function PasskeysSection() {
  const { t } = useTranslation('account');
  const { t: common } = useTranslation('common');
  const { date } = useFormat();
  const queryClient = useQueryClient();
  const passkeys = useQuery(passkeysQuery());
  const refetch = () => queryClient.invalidateQueries(passkeysQuery());

  const thisDevice = () => {
    const { browser, os } = deviceName(navigator.userAgent);
    return browser && os
      ? t('sessions.device', { browser, os })
      : (browser ?? os ?? t('passkeys.unnamed'));
  };

  const add = useMutation({
    mutationFn: () =>
      passkeyResult(authClient.passkey.addPasskey({ name: thisDevice() })),
    onSuccess: async (added) => {
      // the person ended the browser's dialog: nothing to say
      if (!added) return;
      notifications.show({ message: t('passkeys.notify.added') });
      await refetch();
    },
    onError: (error) =>
      notifications.show({
        color: 'red',
        message: authMessage(authError(error), t('passkeys.addFailed')),
      }),
  });
  const remove = useMutation({
    mutationFn: (id: string) => authClient.passkey.deletePasskey({ id }),
    onSuccess: refetch,
    onError: () =>
      notifications.show({ color: 'red', message: t('passkeys.failed') }),
  });

  const confirmRemove = (id: string, name: string) =>
    modals.openConfirmModal({
      title: t('passkeys.remove.confirm.title', { name }),
      children: <Text size="sm">{t('passkeys.remove.confirm.body')}</Text>,
      labels: {
        confirm: t('passkeys.remove.confirm.action'),
        cancel: common('action.keep'),
      },
      confirmProps: { color: 'red' },
      onConfirm: () => remove.mutate(id),
    });

  return (
    <Section
      title={t('passkeys.title')}
      description={t('passkeys.description')}
    >
      <QueryState
        query={passkeys}
        loading={<ListSkeleton rows={1} label={common('state.loading')} />}
      >
        {(data) => (
          <>
            {data.length === 0 ? (
              <Text size="sm">{t('passkeys.none')}</Text>
            ) : (
              <RowList label={t('passkeys.aria')}>
                {data.map((p) => {
                  const name = p.name || t('passkeys.unnamed');
                  return (
                    <Row key={p.id}>
                      <RowText
                        title={name}
                        meta={[
                          p.createdAt &&
                            t('passkeys.added', { date: date(p.createdAt) }),
                        ]}
                      />
                      <RowAction>
                        <Button
                          variant="subtle"
                          size="sm"
                          aria-label={t('passkeys.remove.aria', { name })}
                          loading={
                            remove.isPending && remove.variables === p.id
                          }
                          onClick={() => confirmRemove(p.id, name)}
                        >
                          {t('passkeys.remove.action')}
                        </Button>
                      </RowAction>
                    </Row>
                  );
                })}
              </RowList>
            )}
            <Button
              variant="default"
              mt="sm"
              w="fit-content"
              loading={add.isPending}
              onClick={() => add.mutate()}
            >
              {t('passkeys.add')}
            </Button>
          </>
        )}
      </QueryState>
    </Section>
  );
}
