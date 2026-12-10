import { Breadcrumbs, Text } from '@mantine/core';
import { useTranslation } from 'react-i18next';
import type { OwnFolder } from '@/entities/upload';
import { AnchorLink } from '@/shared/ui';

// The way to a folder from My files, each folder before it a link
export function Crumbs({ path }: { path: OwnFolder[] }) {
  const { t } = useTranslation('uploads');
  return (
    <nav aria-label={t('crumbs.aria')}>
      <Breadcrumbs separator="/" separatorMargin={6}>
        <AnchorLink to="/files" search={{}} size="sm">
          {t('crumbs.root')}
        </AnchorLink>
        {path.slice(0, -1).map((folder) => (
          <AnchorLink
            key={folder.id}
            to="/files"
            search={{ folder: folder.id }}
            size="sm"
          >
            {folder.title}
          </AnchorLink>
        ))}
        <Text size="sm" c="dimmed" aria-current="page">
          {path.at(-1)?.title}
        </Text>
      </Breadcrumbs>
    </nav>
  );
}
