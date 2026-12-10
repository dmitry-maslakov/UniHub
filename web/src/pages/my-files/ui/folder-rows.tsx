import { useTranslation } from 'react-i18next';
import {
  countIn,
  type MyFiles,
  type OwnFile,
  type OwnFolder,
} from '@/entities/upload';
import { ItemMenu } from '@/features/manage-uploads';
import type { Schemas } from '@/shared/api';
import { useFormat } from '@/shared/i18n';
import { Row, RowAction, RowLink, RowList, RowText } from '@/shared/ui';

// What a folder holds, or the top: its folders first, each opening it,
// then its files, each opening the file's page; each row's menu of what
// may be done to it
export function FolderRows({
  label,
  tree,
  folders,
  files,
  courses,
}: {
  label: string;
  tree: MyFiles;
  folders: OwnFolder[];
  files: OwnFile[];
  courses: readonly Schemas['CourseResponse'][];
}) {
  const { t } = useTranslation('uploads');
  const { size, shortDate } = useFormat();
  return (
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
              courses={courses}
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
              target={{ id: file.id, name: file.name, kind: 'file', parentId }}
              folders={tree.folders}
              courses={courses}
            />
          </RowAction>
        </Row>
      ))}
    </RowList>
  );
}
