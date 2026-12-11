import { Anchor, Badge, Button, Group, Stack, Text } from '@mantine/core';
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { SourceBadge } from '@/entities/course';
import { useRemovePlacement } from '@/features/place-course';
import type { Schemas } from '@/shared/api';
import { webAddress } from '@/shared/lib';
import classes from './course.module.css';

type Source = Schemas['SourceCourseResponse'];

// one source course: its connector, its name linking to it at its source,
// how the user reads it; one the user placed here says so, with the
// button that takes it out, and one an admin put here though the user
// placed it elsewhere says that, with the button that drops their placement
function SourceRow({
  part,
  remove,
}: {
  part: Source;
  remove: ReturnType<typeof useRemovePlacement>;
}) {
  const { t } = useTranslation('courses');
  const address = webAddress(part.url);
  const name = part.year
    ? t('sources.withYear', { name: part.title, year: part.year })
    : part.title;
  const placed = part.placedBy === 'you';
  return (
    <li>
      <Group gap="xs" wrap="wrap" align="baseline" miw={0}>
        <Group gap="xs" wrap="nowrap" align="baseline" miw={0}>
          {part.connector && <SourceBadge connector={part.connector} />}
          <Stack gap={2} miw={0}>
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
            {part.overridden && (
              <Text size="xs" c="dimmed">
                {t('sources.placed.overridden')}
              </Text>
            )}
          </Stack>
          {placed && (
            <Badge color="gray" style={{ flexShrink: 0 }}>
              {t('sources.placed.byYou')}
            </Badge>
          )}
        </Group>
        {(placed || part.overridden) && (
          <Button
            variant="subtle"
            size="compact-sm"
            color="gray"
            loading={remove.isPending && remove.variables?.id === part.id}
            onClick={() => remove.mutate(part)}
            aria-label={t(
              placed
                ? 'sources.placed.removeAria'
                : 'sources.placed.forgetAria',
              { name: part.title },
            )}
          >
            {t(placed ? 'sources.placed.remove' : 'sources.placed.forget')}
          </Button>
        )}
      </Group>
    </li>
  );
}

// Where a course's posts and files come from: each of its source courses,
// by its connector, how the user reads it, and a link to it at its source.
// The course (`course`, by name) loses one the user takes out of it; focus
// then goes to the list, its row gone
export function SourcesStrip({
  course,
  sourceCourses,
}: {
  course: string;
  sourceCourses: Source[];
}) {
  const { t } = useTranslation('courses');
  const list = useRef<HTMLUListElement>(null);
  const remove = useRemovePlacement(course, {
    onDone: () => list.current?.focus(),
  });
  if (!sourceCourses.length) return null;
  return (
    <ul
      ref={list}
      className={classes.sources}
      // list-style: none makes WebKit drop the list role
      // oxlint-disable-next-line jsx-a11y/no-redundant-roles
      role="list"
      aria-label={t('sources.aria')}
      tabIndex={-1}
    >
      {sourceCourses.map((part) => (
        <SourceRow
          key={`${part.space}~${part.key}`}
          part={part}
          remove={remove}
        />
      ))}
    </ul>
  );
}
