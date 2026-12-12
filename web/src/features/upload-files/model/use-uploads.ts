import { notifications } from '@mantine/notifications';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { useTranslation } from 'react-i18next';
import {
  refreshUploads,
  uploadErrorKey,
  usageQuery,
  type UploadErrorKey,
} from '@/entities/upload';
import { hashFile } from '../lib/hash-file';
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

// a file not yet handed to Uppy: waiting for its hash, hashed, or refused
// before any byte went
interface Pending {
  id: string;
  file: File;
  parent?: string;
  read: number;
  error?: UploadErrorKey;
  controller: AbortController;
}

// The user's uploads from this page: files added into a folder (none for
// the default one, My files), each checked against the quota left (one
// that doesn't fit fails at once), hashed one after another off the page's
// thread, and sent as soon as its hash is ready; the ones going or failed,
// to retry or cancel. A file that finished refreshes what lists it, and a
// note says how many did. `going` while any is hashed or sent; leaving the
// page cancels them (UploadsGuard asks first).
export function useUploads() {
  const { t } = useTranslation('uploads');
  const queryClient = useQueryClient();
  const usage = useQuery(usageQuery());
  const [uppy, setUppy] = useState(createUploader);
  // closed by the last unmount: StrictMode mounts again, which needs a new one
  const closed = useRef(false);
  const [errors, setErrors] = useState<Record<string, UploadErrorKey>>({});
  const [pending, setPending] = useState<Pending[]>([]);
  const hashing = useRef<string | null>(null);
  // the files not yet with Uppy, for its events; how many finished since
  // the last note
  const live = useRef<Pending[]>([]);
  const finished = useRef(0);
  const state = useSyncExternalStore(
    useCallback((listener) => uppy.store.subscribe(listener), [uppy]),
    () => uppy.getState(),
  );

  const change = useCallback(
    (id: string, to: Partial<Pending> | null) =>
      setPending((all) =>
        to === null
          ? all.filter((p) => p.id !== id)
          : all.map((p) => (p.id === id ? { ...p, ...to } : p)),
      ),
    [],
  );

  useEffect(() => {
    live.current = pending;
  }, [pending]);

  // the next file to hash, once none is: one at a time
  useEffect(() => {
    if (hashing.current) return;
    const next = pending.find(({ error }) => !error);
    if (!next) return;
    hashing.current = next.id;
    const { id, file, parent, controller } = next;
    hashFile(file, (read) => change(id, { read }), controller.signal)
      .then((sha256) => {
        change(id, null);
        try {
          const added = uppy.addFile({
            name: file.name,
            type: file.type,
            data: file,
            meta: {
              ...(parent && { parent }),
              sha256,
              relativePath: `${parent ?? ''}/${file.name}`,
            },
          });
          uppy.setFileState(added, {
            tus: { allowedMetaFields: metaFieldsOf(parent) },
          });
        } catch {
          // the same file into the same folder, still going: once is enough
        }
      })
      .catch(() => {
        if (!controller.signal.aborted)
          change(id, { error: 'error.unreadable' });
      })
      .finally(() => {
        hashing.current = null;
        // the next one, now this one is out of the way
        setPending((all) => [...all]);
      });
  }, [pending, uppy, change]);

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
      // one note once all that was added is in, not one per file
      finished.current += done.length;
      const waiting = live.current.some(({ error }) => !error);
      const sending = Object.values(uppy.getState().files).some(
        ({ error }) => !error,
      );
      if (waiting || sending) return;
      notifications.show({
        message: t('upload.done', { count: finished.current }),
      });
      finished.current = 0;
    };
    uppy.on('upload-error', failed).on('complete', complete);
    return () => {
      uppy.off('upload-error', failed).off('complete', complete);
    };
  }, [uppy, queryClient, t]);

  // what's still going is cancelled with the page, and Uppy closed: its
  // online check's timer outlives it otherwise (Uppy's destroy)
  useEffect(() => {
    if (closed.current) {
      closed.current = false;
      setUppy(createUploader());
      return;
    }
    return () => {
      for (const { controller } of live.current) controller.abort();
      uppy.destroy();
      closed.current = true;
    };
  }, [uppy]);

  const add = useCallback(
    (files: readonly File[], parent?: string) => {
      // the quota left, less what's on its way already
      const sent = Object.values(uppy.getState().files).reduce(
        (sum, { size }) => sum + (size ?? 0),
        0,
      );
      let left = usage.data
        ? usage.data.maxBytes - usage.data.bytes - sent
        : Infinity;
      setPending((all) => {
        for (const { file, error } of all) if (!error) left -= file.size;
        return [
          ...all,
          ...files.map((file): Pending => {
            const fits = file.size <= left;
            if (fits) left -= file.size;
            return {
              id: crypto.randomUUID(),
              file,
              parent,
              read: 0,
              controller: new AbortController(),
              ...(!fits && { error: 'error.quota' as const }),
            };
          }),
        ];
      });
    },
    [uppy, usage.data],
  );

  const uploads: Upload[] = [
    ...pending.map(({ id, file, read, error }): Upload => ({
      id,
      name: file.name,
      size: file.size,
      stage: error ? 'failed' : 'hashing',
      percent: file.size ? Math.round((100 * read) / file.size) : 0,
      error,
    })),
    ...Object.values(state.files).map((file): Upload => {
      const error = file.error ? (errors[file.id] ?? 'error.other') : undefined;
      return {
        id: file.id,
        name: file.name ?? '',
        size: file.size,
        stage: error ? 'failed' : 'sending',
        percent: file.progress.percentage ?? 0,
        error,
      };
    }),
  ];

  return {
    add,
    uploads,
    going: uploads.some(({ stage }) => stage !== 'failed'),
    retry: (id: string) => {
      setErrors((all) => {
        const rest = { ...all };
        delete rest[id];
        return rest;
      });
      void uppy.retryUpload(id);
    },
    cancel: (id: string) => {
      const waiting = pending.find((p) => p.id === id);
      if (waiting) {
        waiting.controller.abort();
        change(id, null);
      } else uppy.removeFile(id);
    },
  };
}
