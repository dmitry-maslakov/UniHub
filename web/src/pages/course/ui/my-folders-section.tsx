import { Button, FileButton, Group, Stack, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  ownFoldersOf,
  refreshUploads,
  uploadsApi,
  writeErrorKey,
} from '@/entities/upload';
import { useUploadWrite } from '@/features/manage-uploads';
import { UploadList, UploadsGuard, useUploads } from '@/features/upload-files';
import type { Schemas } from '@/shared/api';
import {
  Row,
  RowAction,
  RowLink,
  RowList,
  RowText,
  Section,
} from '@/shared/ui';

type Course = Schemas['CourseResponse'];

// one of the user's folders shown in the course: a link to it in My files,
// and the button that takes it out of the course
function FolderRow({
  folder,
  course,
}: {
  folder: Course['sourceCourses'][number];
  course: string;
}) {
  const { t } = useTranslation('uploads');
  const takeOut = useUploadWrite(() => uploadsApi.takeOut(folder.id), {
    done: () => t('takeOut.done', { course }),
    notify: true,
  });
  return (
    <Row>
      <RowLink to="/files" search={{ folder: folder.id }}>
        <RowText title={folder.title} />
      </RowLink>
      <RowAction>
        <Button
          variant="subtle"
          size="compact-sm"
          color="gray"
          loading={takeOut.isPending}
          onClick={() => takeOut.mutate(undefined)}
          aria-label={t('course.takeOutAria', { name: folder.title })}
        >
          {t('course.takeOut')}
        </Button>
      </RowAction>
    </Row>
  );
}

// The user's own folders shown in a course an admin made, to them alone,
// each taken out from here; and Upload here, into the first of them, or
// into a folder made for it, named for the course and shown in it
export function MyFoldersSection({ course }: { course: Course }) {
  const { t } = useTranslation('uploads');
  const folders = ownFoldersOf(course);
  const uploads = useUploads();
  const queryClient = useQueryClient();
  const upload = useMutation({
    mutationFn: async (files: File[]) => {
      let folder = folders[0]?.id;
      if (!folder) {
        const made = await uploadsApi.createFolder(course.name);
        // not shown in the course: no folder of it left behind either
        await uploadsApi.showIn(made, course.slug).catch(async (error) => {
          await uploadsApi.remove(made).catch(() => undefined);
          throw error;
        });
        folder = made;
        await refreshUploads(queryClient);
      }
      uploads.add(files, folder);
    },
    onError: (error) =>
      notifications.show({ color: 'red', message: t(writeErrorKey(error)) }),
  });
  return (
    <Section title={t('course.title')} description={t('course.description')}>
      <UploadsGuard going={uploads.going} />
      <Stack gap="sm">
        {folders.length > 0 ? (
          <RowList label={t('course.aria')}>
            {folders.map((folder) => (
              <FolderRow key={folder.id} folder={folder} course={course.name} />
            ))}
          </RowList>
        ) : (
          <Text size="sm" c="dimmed">
            {t('course.empty')}
          </Text>
        )}
        <Group>
          <FileButton
            multiple
            onChange={(files) => files.length && upload.mutate(files)}
          >
            {(props) => (
              <Button variant="default" loading={upload.isPending} {...props}>
                {t('course.upload')}
              </Button>
            )}
          </FileButton>
        </Group>
        <UploadList
          uploads={uploads.uploads}
          onRetry={uploads.retry}
          onCancel={uploads.cancel}
        />
      </Stack>
    </Section>
  );
}
