import { Button, Progress, Stack, Text } from '@mantine/core';
import { useTranslation } from 'react-i18next';
import { useFormat } from '@/shared/i18n';
import { Row, RowAction, RowList, RowText } from '@/shared/ui';
import type { Upload } from '../model/use-uploads';

// a refusal another try may get past
const RETRYABLE = new Set([
  'error.busy',
  'error.rateLimited',
  'error.tooManyUnfinished',
  'error.offline',
  'error.other',
]);

// The uploads going, each with its progress and Cancel, and the ones that
// failed, with why and Retry (or Dismiss, for one a retry wouldn't help)
export function UploadList({
  uploads,
  onRetry,
  onCancel,
}: {
  uploads: Upload[];
  onRetry: (id: string) => void;
  onCancel: (id: string) => void;
}) {
  const { t } = useTranslation('uploads');
  const { size } = useFormat();
  if (!uploads.length) return null;
  return (
    <RowList label={t('upload.aria')}>
      {uploads.map((upload) => {
        const retryable = upload.error && RETRYABLE.has(upload.error);
        return (
          <Row key={upload.id}>
            <Stack gap={6} miw={0} style={{ flex: '1 1 14rem' }}>
              <RowText
                title={upload.name}
                meta={[
                  size(upload.size),
                  upload.stage !== 'failed' &&
                    t(`upload.${upload.stage}`, { percent: upload.percent }),
                ]}
              />
              {upload.error ? (
                <Text size="sm" c="red" role="alert">
                  {t(upload.error)}
                </Text>
              ) : (
                <Progress
                  value={upload.percent}
                  size="sm"
                  aria-label={upload.name}
                  animated={upload.stage === 'hashing'}
                />
              )}
            </Stack>
            <RowAction>
              {retryable ? (
                <Button
                  variant="subtle"
                  size="compact-sm"
                  onClick={() => onRetry(upload.id)}
                  aria-label={t('upload.retryAria', { name: upload.name })}
                >
                  {t('upload.retry')}
                </Button>
              ) : (
                <Button
                  variant="subtle"
                  size="compact-sm"
                  color="gray"
                  onClick={() => onCancel(upload.id)}
                  aria-label={t(
                    upload.error ? 'upload.dismissAria' : 'upload.cancelAria',
                    { name: upload.name },
                  )}
                >
                  {t(upload.error ? 'upload.dismiss' : 'upload.cancel')}
                </Button>
              )}
            </RowAction>
          </Row>
        );
      })}
    </RowList>
  );
}
