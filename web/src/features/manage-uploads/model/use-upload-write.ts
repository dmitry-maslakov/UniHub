import { notifications } from '@mantine/notifications';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { refreshUploads, writeErrorKey } from '@/entities/upload';

// A write to the user's uploads: what it changed read again, and a note
// that says it's done (`done`, of what it was given); a failure is the
// caller's to show (`errorKey`), or with `notify` a red note
export function useUploadWrite<A, R = unknown>(
  write: (args: A) => Promise<R>,
  {
    done,
    notify = false,
    onDone,
  }: {
    done: (args: A) => string;
    notify?: boolean;
    onDone?: (result: R) => void;
  },
) {
  const { t } = useTranslation('uploads');
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: write,
    onSuccess: async (result, args) => {
      await refreshUploads(queryClient);
      notifications.show({ message: done(args) });
      onDone?.(result);
    },
    onError: (error) => {
      if (notify)
        notifications.show({ color: 'red', message: t(writeErrorKey(error)) });
    },
  });
  return {
    ...mutation,
    errorKey: mutation.isError ? writeErrorKey(mutation.error) : undefined,
  };
}
