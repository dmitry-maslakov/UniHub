import {
  Alert,
  Button,
  Group,
  Modal,
  Select,
  Stack,
  Text,
} from '@mantine/core';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { canHoldUploads, uploadsApi } from '@/entities/upload';
import type { Schemas } from '@/shared/api';
import type { UploadTarget } from '../model/target';
import { useUploadWrite } from '../model/use-upload-write';

const byName = new Intl.Collator('und', { numeric: true });

// A top folder shown in a course an admin made that the user reads, to
// them alone; one shown elsewhere moves
export function ShowInCourseModal({
  opened,
  onClose,
  target,
  courses,
}: {
  opened: boolean;
  onClose: () => void;
  target: UploadTarget;
  courses: readonly Schemas['CourseResponse'][];
}) {
  const { t } = useTranslation(['uploads', 'common']);
  const [slug, setSlug] = useState<string | null>(null);
  const options = courses
    .filter(canHoldUploads)
    .filter((course) => course.slug !== target.shownIn?.slug)
    .map(({ slug, name }) => ({ value: slug, label: name }))
    .sort((a, b) => byName.compare(a.label, b.label));
  const show = useUploadWrite(
    (course: string) => uploadsApi.showIn(target.id, course),
    {
      done: (course) =>
        t('uploads:show.done', {
          course: options.find(({ value }) => value === course)?.label,
        }),
      onDone: onClose,
    },
  );
  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title={t('uploads:show.title', { name: target.name })}
      keepMounted={false}
    >
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (slug) show.mutate(slug);
        }}
      >
        <Stack gap="md">
          <Text size="sm" c="dimmed">
            {t('uploads:show.description')}
          </Text>
          {options.length ? (
            <Select
              label={t('uploads:show.label')}
              placeholder={t('uploads:show.placeholder')}
              data={options}
              value={slug}
              onChange={setSlug}
              searchable
              data-autofocus
              comboboxProps={{ withinPortal: false }}
            />
          ) : (
            <Text size="sm">{t('uploads:show.none')}</Text>
          )}
          {show.errorKey && (
            <Alert color="red" role="alert">
              {t(`uploads:${show.errorKey}`)}
            </Alert>
          )}
          <Group justify="flex-end" gap="sm">
            <Button variant="default" onClick={onClose}>
              {t('common:action.cancel')}
            </Button>
            <Button type="submit" disabled={!slug} loading={show.isPending}>
              {t('uploads:show.save')}
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}
