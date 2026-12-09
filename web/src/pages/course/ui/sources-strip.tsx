import { Anchor, Group, Text } from '@mantine/core';
import { useTranslation } from 'react-i18next';
import { SourceBadge } from '@/entities/course';
import type { Schemas } from '@/shared/api';
import { webAddress } from '@/shared/lib';
import classes from './course.module.css';

// Where a course's posts and files come from: each of its source courses,
// by its connector, how the user reads it, and a link to it at its source
export function SourcesStrip({
  sourceCourses,
}: {
  sourceCourses: Schemas['SourceCourseResponse'][];
}) {
  const { t } = useTranslation('courses');
  if (!sourceCourses.length) return null;
  return (
    // list-style: none makes WebKit drop the list role
    // oxlint-disable-next-line jsx-a11y/no-redundant-roles
    <ul className={classes.sources} role="list" aria-label={t('sources.aria')}>
      {sourceCourses.map((part) => {
        const address = webAddress(part.url);
        const name = part.year
          ? t('sources.withYear', { name: part.title, year: part.year })
          : part.title;
        return (
          <li key={`${part.space}~${part.key}`}>
            <Group gap="xs" wrap="nowrap" align="baseline" miw={0}>
              {part.connector && <SourceBadge connector={part.connector} />}
              <Text size="sm" className={classes.sourceName}>
                {address ? (
                  <Anchor
                    href={address}
                    target="_blank"
                    rel="noopener noreferrer"
                    inherit
                  >
                    {name}
                  </Anchor>
                ) : (
                  name
                )}
                <Text span size="sm" c="dimmed">
                  {' · '}
                  {t(`sources.via.${part.via}`)}
                </Text>
              </Text>
            </Group>
          </li>
        );
      })}
    </ul>
  );
}
