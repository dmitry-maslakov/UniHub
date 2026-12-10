import { notifications } from '@mantine/notifications';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { refreshUploads, writeErrorKey } from '@/entities/upload';

// A write to the user's uploads: `first` once it's done (leaving a page
// about what's gone, before that page reads it again), what it changed
// read again, and a note that says it's done (`done`, of what it was
// given); a failure is the caller's to show (`errorKey`), or with `notify`
// a red note
export function useUploadWrite<A, R = unknown>(
  write: (args: A) => Promise<R>,
  {
    done,
    notify = false,
    first,
    onDone,
  }: {
    done: (args: A) => string;
    notify?: boolean;
    first?: () => void;
    onDone?: (result: R) => void;
  },
) {
  const { t } = useTranslation('uploads');
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: write,
    onSuccess: async (result, args) => {
      first?.();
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
