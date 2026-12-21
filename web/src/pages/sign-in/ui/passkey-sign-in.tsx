import { Alert, Button, Stack } from '@mantine/core';
import { IconKey } from '@tabler/icons-react';
import { useMutation } from '@tanstack/react-query';
import { useRouter } from '@tanstack/react-router';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useSessionActions } from '@/entities/session';
import { authClient, authError, passkeyResult } from '@/shared/api';
import { authMessage } from '@/shared/lib';

// "Sign in with a passkey", and the browser's own offer of the passkeys it
// has for the hub when the email field is focused (conditional UI, on the
// field whose autocomplete names webauthn), where the browser has it. Either
// way, once signed in, on to `next`; an AI app's sign-in goes on to the app,
// which Better Auth's client does itself.
export function PasskeySignIn({ next }: { next: string }) {
  const { t } = useTranslation('auth');
  const router = useRouter();
  const { refresh } = useSessionActions();
  const signIn = useMutation({
    mutationFn: (autoFill: boolean) =>
      passkeyResult(authClient.signIn.passkey({ autoFill })),
    onSuccess: async (data) => {
      // the person ended it, or an OAuth client's sign-in goes on by itself
      if (!data || (data as { redirect?: boolean }).redirect) return;
      await refresh();
      await router.navigate({ href: next });
    },
  });

  // Started once on the page; a click on the button takes its place (one
  // ceremony at a time), and it is left waiting when the page goes
  const { mutate } = signIn;
  useEffect(() => {
    let gone = false;
    void window.PublicKeyCredential?.isConditionalMediationAvailable?.().then(
      (available) => {
        if (available && !gone) mutate(true);
      },
    );
    return () => {
      gone = true;
    };
  }, [mutate]);

  // a browser without WebAuthn has no passkey to offer
  if (typeof window.PublicKeyCredential !== 'function') return null;
  const clicked = signIn.variables === false;
  return (
    <Stack gap="sm">
      {signIn.isError && (
        <Alert color="red" role="alert">
          {authMessage(authError(signIn.error), t('passkey.failed'))}
        </Alert>
      )}
      <Button
        variant="default"
        fullWidth
        leftSection={<IconKey size={18} stroke={1.75} />}
        loading={
          (signIn.isPending && clicked) || (signIn.isSuccess && !!signIn.data)
        }
        onClick={() => signIn.mutate(false)}
      >
        {t('passkey.action')}
      </Button>
    </Stack>
  );
}
