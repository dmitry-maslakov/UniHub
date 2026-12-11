import { useTranslation } from 'react-i18next';
import type { OwnFolder } from '@/entities/upload';
import type { UploadTarget } from '../model/target';
import type { useTargetActions } from '../model/use-target-actions';
import { MoveModal } from './move-modal';
import { NameModal } from './name-modal';

export type Dialog = 'rename' | 'move' | null;

// the dialog a menu or a button opened for a folder or file
export function TargetModals({
  dialog,
  onClose,
  target,
  actions,
  folders,
}: {
  dialog: Dialog;
  onClose: () => void;
  target: UploadTarget;
  actions: ReturnType<typeof useTargetActions>;
  folders: readonly OwnFolder[];
}) {
  const { t } = useTranslation('uploads');
  const { rename } = actions;
  return (
    <>
      {dialog === 'rename' && (
        <NameModal
          opened
          onClose={onClose}
          title={t('rename.title', { name: target.name })}
          initial={target.name}
          save={t('rename.save')}
          pending={rename.isPending}
          errorKey={rename.errorKey}
          onSave={(title) => rename.mutate(title, { onSuccess: onClose })}
        />
      )}
      {dialog === 'move' && (
        <MoveModal opened onClose={onClose} target={target} folders={folders} />
      )}
    </>
  );
}
