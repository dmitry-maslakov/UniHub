import { ActionIcon, Menu } from '@mantine/core';
import { IconDots } from '@tabler/icons-react';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { OwnFolder } from '@/entities/upload';
import type { UploadTarget } from '../model/target';
import { useTargetActions } from '../model/use-target-actions';
import { type Dialog, TargetModals } from './target-modals';

// A row's one action: a menu of what may be done to the folder or file,
// renamed, moved, deleted, and a top folder shown inside a course (the
// page's dialog, `onShowIn`, told the menu's button to give focus back
// to) or taken out
export function ItemMenu({
  target,
  folders,
  onShowIn,
}: {
  target: UploadTarget;
  folders: readonly OwnFolder[];
  onShowIn?: (trigger: HTMLElement | null) => void;
}) {
  const { t } = useTranslation('uploads');
  const [dialog, setDialog] = useState<Dialog>(null);
  const actions = useTargetActions(target);
  const trigger = useRef<HTMLButtonElement>(null);
  const top = target.kind === 'folder' && target.parentId === null;
  const open = (next: Dialog) => {
    actions.rename.reset();
    setDialog(next);
  };
  return (
    <>
      <Menu position="bottom-end" withinPortal>
        <Menu.Target>
          <ActionIcon
            ref={trigger}
            variant="subtle"
            color="gray"
            size="lg"
            aria-label={t('actions.aria', { name: target.name })}
            loading={actions.remove.isPending || actions.takeOut.isPending}
          >
            <IconDots size={18} stroke={1.75} />
          </ActionIcon>
        </Menu.Target>
        <Menu.Dropdown>
          <Menu.Item onClick={() => open('rename')}>
            {t('actions.rename')}
          </Menu.Item>
          <Menu.Item onClick={() => open('move')}>
            {t('actions.move')}
          </Menu.Item>
          {top && onShowIn && (
            <Menu.Item onClick={() => onShowIn(trigger.current)}>
              {t('actions.showIn')}
            </Menu.Item>
          )}
          {top && target.shownIn && (
            <Menu.Item onClick={() => actions.takeOut.mutate(undefined)}>
              {t('actions.takeOut', { course: target.shownIn.name })}
            </Menu.Item>
          )}
          <Menu.Divider />
          <Menu.Item color="red" onClick={actions.confirmRemove}>
            {t('actions.delete')}
          </Menu.Item>
        </Menu.Dropdown>
      </Menu>
      <TargetModals
        dialog={dialog}
        onClose={() => setDialog(null)}
        target={target}
        actions={actions}
        folders={folders}
      />
    </>
  );
}
