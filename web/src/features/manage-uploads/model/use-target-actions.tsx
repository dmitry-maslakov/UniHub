import { Text } from '@mantine/core';
import { modals } from '@mantine/modals';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { uploadsApi } from '@/entities/upload';
import type { UploadTarget } from './target';
import { useUploadWrite } from './use-upload-write';

// What is done to a folder or a file at once, from a menu or a button:
// renamed (`rename`, for the dialog's form), deleted once confirmed, and a
// top folder taken out of the course it's shown in. A failed delete or
// take-out is a red note; `onRemoved` comes first after a delete
export function useTargetActions(
  target: UploadTarget,
  { onRemoved }: { onRemoved?: () => void } = {},
) {
  const { t } = useTranslation(['uploads', 'common']);
  const rename = useUploadWrite(
    (title: string) => uploadsApi.rename(target.id, title),
    { done: () => t('uploads:rename.done') },
  );
  const queryClient = useQueryClient();
  const remove = useUploadWrite(() => uploadsApi.remove(target.id), {
    done: () => t('uploads:remove.done'),
    notify: true,
    // away from it, and what was read of it forgotten, before the reads
    // again: its page never says it's not found
    first: () => {
      onRemoved?.();
      queryClient.removeQueries({
        predicate: ({ queryKey: [, path, init] }) =>
          path === '/api/files/{id}' &&
          (init as { params?: { path?: { id?: string } } } | undefined)?.params
            ?.path?.id === target.id,
      });
    },
  });
  const takeOut = useUploadWrite(() => uploadsApi.takeOut(target.id), {
    done: () => t('uploads:takeOut.done', { course: target.shownIn?.name }),
    notify: true,
  });
  const folder = target.kind === 'folder';
  const confirmRemove = () =>
    modals.openConfirmModal({
      title: t(
        folder ? 'uploads:remove.folderTitle' : 'uploads:remove.fileTitle',
        {
          name: target.name,
        },
      ),
      children: (
        <Text size="sm">
          {t(folder ? 'uploads:remove.folderBody' : 'uploads:remove.fileBody')}
        </Text>
      ),
      labels: {
        confirm: t('uploads:remove.action'),
        cancel: t('common:action.keep'),
      },
      confirmProps: { color: 'red' },
      onConfirm: () => remove.mutate(undefined),
    });
  return { rename, remove, takeOut, confirmRemove };
}
