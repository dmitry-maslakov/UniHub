import {
  Alert,
  Badge,
  Button,
  Group,
  PinInput,
  Stack,
  Text,
  TextInput,
} from '@mantine/core';
import { modals } from '@mantine/modals';
import { notifications } from '@mantine/notifications';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Schemas } from '@/shared/api';
import {
  ListSkeleton,
  QueryState,
  Row,
  RowAction,
  RowList,
  RowText,
  Section,
} from '@/shared/ui';
import {
  addSchoolEmail,
  removeSchoolEmail,
  SCHOOL_EMAILS_CHANGED,
  schoolEmailsQuery,
  verifySchoolEmail,
} from '../api/school-emails';
import {
  schoolEmailError,
  schoolEmailMessage,
} from '../lib/school-email-error';

type SchoolEmail = Schemas['EmailResponse'];

const waiting = (email: SchoolEmail) =>
  !email.verifiedAt &&
  email.codeExpiresAt !== null &&
  new Date(email.codeExpiresAt) > new Date();

// The code mailed to the address, entered: six digits, sent as the last is
// typed. A new code once a minute; the address stays where it is.
function CodeStep({
  email,
  sentRecently = false,
  onDone,
}: {
  email: string;
  // asked for again within the minute: the code sent before is the one
  sentRecently?: boolean;
  onDone: () => void;
}) {
  const { t } = useTranslation('account');
  const queryClient = useQueryClient();
  const [code, setCode] = useState('');
  const changed = () =>
    Promise.all(
      SCHOOL_EMAILS_CHANGED.map((path) =>
        queryClient.invalidateQueries({ queryKey: ['get', path] }),
      ),
    );
  const verify = useMutation({
    mutationFn: async (value: string) => {
      await verifySchoolEmail(email, value);
    },
    onSuccess: async () => {
      notifications.show({
        message: t('schoolEmail.notify.verified', { email }),
      });
      onDone();
      await changed();
    },
    onError: () => setCode(''),
  });
  const resend = useMutation({
    mutationFn: async () => {
      await addSchoolEmail(email);
    },
    onSuccess: async () => {
      verify.reset();
      notifications.show({ message: t('schoolEmail.notify.sent', { email }) });
      await changed();
    },
  });
  const failure = verify.error ?? resend.error;
  const message = failure && schoolEmailMessage(failure);

  return (
    <Stack gap="sm" align="flex-start">
      <Text size="sm" id="school-email-code">
        {t('schoolEmail.code.label', { email })}
      </Text>
      <PinInput
        length={6}
        type="number"
        oneTimeCode
        // the step the user just asked for: the code is what's next
        // oxlint-disable-next-line jsx-a11y/no-autofocus
        autoFocus
        value={code}
        // sent as the last digit comes, each time (Mantine's onComplete
        // fires once, not again after a wrong code is cleared)
        onChange={(value) => {
          setCode(value);
          if (/^\d{6}$/.test(value)) verify.mutate(value);
        }}
        disabled={verify.isPending}
        error={verify.isError}
        aria-labelledby="school-email-code"
      />
      {message ? (
        <Alert color="red" role="alert">
          {t(`schoolEmail.error.${message.key}`, { count: message.count })}
        </Alert>
      ) : (
        sentRecently && (
          <Text size="sm" c="dimmed" component="output">
            {t('schoolEmail.code.sentRecently')}
          </Text>
        )
      )}
      <Group gap="sm">
        <Button
          variant="default"
          size="sm"
          loading={resend.isPending}
          onClick={() => resend.mutate()}
        >
          {t('schoolEmail.code.resend')}
        </Button>
        <Button variant="subtle" size="sm" onClick={onDone}>
          {t('schoolEmail.code.cancel')}
        </Button>
      </Group>
    </Stack>
  );
}

// School emails: an address besides the one the user signs in with, proven
// theirs by a code, whose domain puts them in the groups that take members
// by email (their faculty's). Added, verified by the code, removed.
export function SchoolEmailSection() {
  const { t } = useTranslation('account');
  const { t: common } = useTranslation('common');
  const queryClient = useQueryClient();
  const emails = useQuery(schoolEmailsQuery());
  // the address whose code is being entered, and whether it was asked for
  // again within the minute (the code sent before is the one)
  const [entering, setEntering] = useState<string | null>(null);
  const [sentRecently, setSentRecently] = useState(false);
  const enter = (email: string | null, recently = false) => {
    setEntering(email);
    setSentRecently(recently);
  };
  const [address, setAddress] = useState('');
  const changed = () =>
    Promise.all(
      SCHOOL_EMAILS_CHANGED.map((path) =>
        queryClient.invalidateQueries({ queryKey: ['get', path] }),
      ),
    );

  const add = useMutation({
    mutationFn: async (email: string) => {
      const { data } = await addSchoolEmail(email);
      return data!;
    },
    onSuccess: async (added) => {
      setAddress('');
      enter(added.email);
      await changed();
    },
    // a code went to one of theirs within the minute: it's the one to enter
    onError: (error, email) => {
      const normalized = email.trim().toLowerCase();
      if (
        schoolEmailError(error) === 'CODE_SENT_RECENTLY' &&
        emails.data?.some((e) => e.email === normalized && !e.verifiedAt)
      ) {
        setAddress('');
        enter(normalized, true);
      }
    },
  });
  const remove = useMutation({
    mutationFn: async (email: string) => {
      await removeSchoolEmail(email);
    },
    onSuccess: async (_, email) => {
      if (entering === email) enter(null);
      notifications.show({
        message: t('schoolEmail.notify.removed', { email }),
      });
      await changed();
    },
    onError: () =>
      notifications.show({
        color: 'red',
        message: t('schoolEmail.removeFailed'),
      }),
  });

  // a verified one takes the user out of its groups, and back only by a new
  // code: asked first
  const confirmRemove = (email: string) =>
    modals.openConfirmModal({
      title: t('schoolEmail.confirm.title', { email }),
      children: <Text size="sm">{t('schoolEmail.confirm.body')}</Text>,
      labels: {
        confirm: t('schoolEmail.confirm.action'),
        cancel: common('action.keep'),
      },
      confirmProps: { color: 'red' },
      onConfirm: () => remove.mutate(email),
    });

  return (
    <Section
      id="school-email"
      title={t('schoolEmail.title')}
      description={t('schoolEmail.description')}
    >
      <QueryState
        query={emails}
        loading={<ListSkeleton rows={1} label={common('state.loading')} />}
      >
        {(data) =>
          data.length > 0 && (
            <RowList label={t('schoolEmail.aria')}>
              {data.map((email) => (
                <Row key={email.email}>
                  <RowText
                    title={email.email}
                    badges={
                      email.verifiedAt ? (
                        <Badge variant="light">
                          {t('schoolEmail.verified')}
                        </Badge>
                      ) : (
                        <Badge variant="light" color="gray">
                          {t('schoolEmail.unverified')}
                        </Badge>
                      )
                    }
                  />
                  <RowAction>
                    <Group gap="xs" wrap="nowrap">
                      {!email.verifiedAt && entering !== email.email && (
                        <Button
                          variant="subtle"
                          size="compact-sm"
                          onClick={() =>
                            waiting(email)
                              ? enter(email.email)
                              : add.mutate(email.email)
                          }
                        >
                          {t(
                            waiting(email)
                              ? 'schoolEmail.enterCode'
                              : 'schoolEmail.sendAgain',
                          )}
                        </Button>
                      )}
                      <Button
                        variant="subtle"
                        size="compact-sm"
                        color="red"
                        loading={
                          remove.isPending && remove.variables === email.email
                        }
                        onClick={() =>
                          email.verifiedAt
                            ? confirmRemove(email.email)
                            : remove.mutate(email.email)
                        }
                        aria-label={t('schoolEmail.removeAria', {
                          email: email.email,
                        })}
                      >
                        {t('schoolEmail.remove')}
                      </Button>
                    </Group>
                  </RowAction>
                </Row>
              ))}
            </RowList>
          )
        }
      </QueryState>
      {entering ? (
        <CodeStep
          key={entering}
          email={entering}
          sentRecently={sentRecently}
          onDone={() => enter(null)}
        />
      ) : (
        <form
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            if (address.trim()) add.mutate(address.trim());
          }}
        >
          <Stack gap="sm">
            <Group align="flex-end" gap="sm" wrap="wrap">
              <TextInput
                label={t('schoolEmail.add.label')}
                description={t('schoolEmail.add.help')}
                type="email"
                autoComplete="email"
                placeholder={t('schoolEmail.add.placeholder')}
                value={address}
                onChange={(event) => setAddress(event.currentTarget.value)}
                style={{ flex: '1 1 16rem' }}
              />
              <Button variant="default" type="submit" loading={add.isPending}>
                {t('schoolEmail.add.action')}
              </Button>
            </Group>
            {add.isError && (
              <Alert color="red" role="alert">
                {t(`schoolEmail.error.${schoolEmailMessage(add.error).key}`)}
              </Alert>
            )}
          </Stack>
        </form>
      )}
    </Section>
  );
}
