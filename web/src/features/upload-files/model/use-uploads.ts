import { notifications } from '@mantine/notifications';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import {
  refreshUploads,
  uploadErrorKey,
  type UploadErrorKey,
} from '@/entities/upload';
import { refusalCode } from '../lib/refusal';
import { createUploader, metaFieldsOf } from './uploader';

// an upload as the list shows it, while it goes or once it failed; one
// that finished leaves the list and shows among the files
export interface Upload {
  id: string;
  name: string;
  size: number | null;
  stage: 'hashing' | 'sending' | 'failed';
  // 0 to 100, of the stage it's in
  percent: number;
  error?: UploadErrorKey;
}

// The user's uploads from this page: files added into a folder (none for
// the default one, My files), hashed and sent; the ones going or failed,
// to retry or cancel. A file that finished refreshes what lists it, and a
// note says how many did. Leaving the page cancels what's still going.
export function useUploads() {
  const { t } = useTranslation('uploads');
  const queryClient = useQueryClient();
  const [uppy] = useState(createUploader);
  const [errors, setErrors] = useState<Record<string, UploadErrorKey>>({});
  const state = useSyncExternalStore(
    useCallback((listener) => uppy.store.subscribe(listener), [uppy]),
    () => uppy.getState(),
  );

  useEffect(() => {
    const failed: Parameters<typeof uppy.on<'upload-error'>>[1] = (
      file,
      _error,
      response,
    ) => {
      if (!file) return;
      const xhr = response?.body?.xhr;
      const key = uploadErrorKey(
        response?.status,
        refusalCode(xhr?.responseText),
      );
      setErrors((all) => ({ ...all, [file.id]: key }));
    };
    const complete: Parameters<typeof uppy.on<'complete'>>[1] = (result) => {
      const done = result.successful ?? [];
      if (!done.length) return;
      for (const file of done) uppy.removeFile(file.id);
      void refreshUploads(queryClient);
      notifications.show({
        message: t('upload.done', { count: done.length }),
      });
    };
    uppy.on('upload-error', failed).on('complete', complete);
    return () => {
      uppy.off('upload-error', failed).off('complete', complete);
    };
  }, [uppy, queryClient, t]);

  // what's still going is cancelled with the page
  useEffect(() => () => uppy.cancelAll(), [uppy]);

  const add = useCallback(
    (files: readonly File[], parent?: string) => {
      for (const data of files)
        try {
          const id = uppy.addFile({
            name: data.name,
            type: data.type,
            data,
            meta: {
              ...(parent && { parent }),
              relativePath: `${parent ?? ''}/${data.name}`,
            },
          });
          uppy.setFileState(id, {
            tus: { allowedMetaFields: metaFieldsOf(parent) },
          });
        } catch {
          // the same file into the same folder, still going: once is enough
        }
    },
    [uppy],
  );

  const uploads: Upload[] = Object.values(state.files).map((file) => {
    const error = file.error ? (errors[file.id] ?? 'error.other') : undefined;
    const preprocess = file.progress.preprocess;
    const hashing = !file.progress.uploadStarted && !error;
    return {
      id: file.id,
      name: file.name ?? '',
      size: file.size,
      stage: error ? 'failed' : hashing ? 'hashing' : 'sending',
      percent: hashing
        ? Math.round(
            100 *
              (preprocess?.mode === 'determinate'
                ? (preprocess.value ?? 0)
                : 0),
          )
        : (file.progress.percentage ?? 0),
      error,
    };
  });

  return {
    add,
    uploads,
    retry: (id: string) => {
      setErrors((all) => {
        const rest = { ...all };
        delete rest[id];
        return rest;
      });
      void uppy.retryUpload(id);
    },
    cancel: (id: string) => uppy.removeFile(id),
  };
}
