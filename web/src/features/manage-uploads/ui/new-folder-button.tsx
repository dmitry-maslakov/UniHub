import { Button } from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import { useTranslation } from 'react-i18next';
import { uploadsApi, type OwnFolder } from '@/entities/upload';
import { useUploadWrite } from '../model/use-upload-write';
import { NameModal } from './name-modal';

// A folder made in `parent`, or at the top for none
export function NewFolderButton({ parent }: { parent?: OwnFolder }) {
  const { t } = useTranslation('uploads');
  const [opened, { open, close }] = useDisclosure(false);
  const create = useUploadWrite(
    (title: string) => uploadsApi.createFolder(title, parent?.id),
    { done: () => t('newFolder.done'), onDone: close },
  );
  return (
    <>
      <Button
        variant="default"
        onClick={() => {
          create.reset();
          open();
        }}
      >
        {t('newFolder.action')}
      </Button>
      {opened && (
        <NameModal
          opened
          onClose={close}
          title={
            parent
              ? t('newFolder.titleIn', { folder: parent.title })
              : t('newFolder.title')
          }
          save={t('newFolder.save')}
          pending={create.isPending}
          errorKey={create.errorKey}
          onSave={(title) => create.mutate(title)}
        />
      )}
    </>
  );
}
