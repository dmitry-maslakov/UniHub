import { Group, Stack, Text } from '@mantine/core';
import { getRouteApi } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import {
  contentsOf,
  pathTo,
  UsageMeter,
  useMyFiles,
  type MyFiles,
} from '@/entities/upload';
import { NewFolderButton } from '@/features/manage-uploads';
import {
  UploadList,
  UploadsGuard,
  UploadZone,
  useUploads,
} from '@/features/upload-files';
import {
  AnchorLink,
  EmptyState,
  ListSkeleton,
  NotFoundState,
  PageTitle,
  QueryState,
} from '@/shared/ui';
import { Crumbs } from './crumbs';
import { FolderRows } from './folder-rows';

const route = getRouteApi('/_app/files');

// The user's own uploads (README, Uploads): their folders at the top, or
// one folder's folders and files with the way to it; a folder made there,
// files dropped there (at the top, into the default folder, My files),
// each row's menu to rename, move, show in a course or delete it, and how
// much of the quota they keep
export function MyFilesPage() {
  const { t } = useTranslation('uploads');
  const { folder: folderId } = route.useSearch();
  const { query, courses, capped } = useMyFiles();
  const uploads = useUploads();

  const body = (tree: MyFiles) => {
    const path = folderId ? pathTo(tree.folders, folderId) : [];
    const here = path.at(-1);
    if (folderId && !here)
      return (
        <NotFoundState
          title={t('gone.title')}
          description={t('gone.description')}
          back={
            <AnchorLink to="/files" search={{}}>
              {t('gone.back')}
            </AnchorLink>
          }
        />
      );
    const { folders, files } = contentsOf(tree, here?.id ?? null);
    const empty = !folders.length && !files.length;
    return (
      <>
        <PageTitle
          description={here ? <Crumbs path={path} /> : t('description')}
        >
          {here?.title ?? t('title')}
        </PageTitle>
        <Stack gap="xl">
          {capped && (
            <Text component="output" display="block" size="sm" c="dimmed">
              {t('capped')}
            </Text>
          )}
          <Group gap="sm">
            <NewFolderButton parent={here} />
          </Group>
          {empty ? (
            <EmptyState title={t(here ? 'emptyFolder.title' : 'empty.title')}>
              {t(here ? 'emptyFolder.body' : 'empty.body')}
            </EmptyState>
          ) : (
            <FolderRows
              label={
                here ? t('aria.contents', { name: here.title }) : t('aria.top')
              }
              tree={tree}
              folders={folders}
              files={files}
              courses={courses ?? []}
            />
          )}
          <Stack gap="sm">
            <UploadZone
              into={here?.title}
              onDrop={(dropped) => uploads.add(dropped, here?.id)}
            />
            <UploadList
              uploads={uploads.uploads}
              onRetry={uploads.retry}
              onCancel={uploads.cancel}
            />
          </Stack>
          <UsageMeter />
        </Stack>
      </>
    );
  };

  return (
    <>
      <UploadsGuard going={uploads.going} />
      <QueryState
        query={query}
        loading={
          <>
            <PageTitle description={t('description')}>{t('title')}</PageTitle>
            <ListSkeleton rows={4} label={t('loading')} />
          </>
        }
      >
        {body}
      </QueryState>
    </>
  );
}
