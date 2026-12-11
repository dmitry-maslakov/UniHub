import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  countIn,
  type MyFiles,
  type OwnFile,
  type OwnFolder,
} from '@/entities/upload';
import { ItemMenu } from '@/features/manage-uploads';
import { PlaceCourseModal } from '@/features/place-course';
import { useFormat } from '@/shared/i18n';
import { Row, RowAction, RowLink, RowList, RowText } from '@/shared/ui';

// What a folder holds, or the top: its folders first, each opening it,
// then its files, each opening the file's page; each row's menu of what
// may be done to it, and the dialog that shows a top folder inside a course
export function FolderRows({
  label,
  tree,
  folders,
  files,
}: {
  label: string;
  tree: MyFiles;
  folders: OwnFolder[];
  files: OwnFile[];
}) {
  const { t } = useTranslation('uploads');
  const { size, shortDate } = useFormat();
  // the folder shown inside a course, and the button focus goes back to
  const [placing, setPlacing] = useState<{
    folder: OwnFolder;
    trigger: HTMLElement | null;
  } | null>(null);
  return (
    <>
      <RowList label={label}>
        {folders.map((folder) => (
          <Row key={folder.id}>
            <RowLink to="/files" search={{ folder: folder.id }}>
              <RowText
                title={folder.title}
                meta={[
                  t('folder.count', { count: countIn(tree, folder.id) }),
                  folder.shownIn &&
                    t('folder.shownIn', { course: folder.shownIn.name }),
                ]}
              />
            </RowLink>
            <RowAction>
              <ItemMenu
                target={{
                  id: folder.id,
                  name: folder.title,
                  kind: 'folder',
                  parentId: folder.parentId,
                  shownIn: folder.shownIn,
                }}
                folders={tree.folders}
                onShowIn={(trigger) => setPlacing({ folder, trigger })}
              />
            </RowAction>
          </Row>
        ))}
        {files.map(({ file, parentId, slug }) => (
          <Row key={file.id}>
            <RowLink
              to="/courses/$slug/files/$fileId"
              params={{ slug, fileId: file.id }}
            >
              <RowText
                title={file.name}
                meta={[size(file.size), shortDate(file.changedAt)]}
              />
            </RowLink>
            <RowAction>
              <ItemMenu
                target={{
                  id: file.id,
                  name: file.name,
                  kind: 'file',
                  parentId,
                }}
                folders={tree.folders}
              />
            </RowAction>
          </Row>
        ))}
      </RowList>
      {placing && (
        <PlaceCourseModal
          opened
          onClose={() => {
            setPlacing(null);
            // the dialog leaves at once, with no focus to give back
            setTimeout(() => placing.trigger?.focus());
          }}
          topItemId={placing.folder.id}
          name={placing.folder.title}
        />
      )}
    </>
  );
}
