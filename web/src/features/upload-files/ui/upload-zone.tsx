import { Stack, Text } from '@mantine/core';
import { Dropzone } from '@mantine/dropzone';
import { useTranslation } from 'react-i18next';

// Where files are dropped, or chosen with a click or the keyboard; `into`
// names the folder they go into, none for the default one
export function UploadZone({
  onDrop,
  into,
}: {
  onDrop: (files: File[]) => void;
  into?: string;
}) {
  const { t } = useTranslation('uploads');
  return (
    <Dropzone onDrop={onDrop} multiple aria-label={t('zone.title')}>
      <Stack gap={4} align="center" py="md" style={{ pointerEvents: 'none' }}>
        <Text fw={500}>{t('zone.title')}</Text>
        <Text size="sm" c="dimmed" style={{ overflowWrap: 'anywhere' }}>
          {into ? t('zone.into', { folder: into }) : t('zone.intoDefault')}
        </Text>
      </Stack>
    </Dropzone>
  );
}
