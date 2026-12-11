import { Button, Menu, Text } from '@mantine/core';
import { IconChevronDown } from '@tabler/icons-react';
import { useTranslation } from 'react-i18next';
import type { Schemas } from '@/shared/api';
import type { CourseMode } from '../api/set-mode';
import { useSetMode } from '../model/use-set-mode';

const MODES: readonly CourseMode[] = ['main', 'search', 'background'];

type Course = Pick<
  Schemas['CourseResponse'],
  'slug' | 'name' | 'mode' | 'defaultMode' | 'modeSet'
>;

const isMode = (value: string): value is CourseMode =>
  (MODES as readonly string[]).includes(value);

// Where the user keeps a course, one of three, each saying what it means and
// the default marked, and back to the default once they set one. On a row
// (`row`) it's a quiet "Move"; on the course's page, the mode it's in. A
// course in any mode is read as before: nothing here takes it away
export function CourseModeMenu({
  course,
  row = false,
}: {
  course: Course;
  row?: boolean;
}) {
  const { t } = useTranslation('courses');
  const change = useSetMode(course.slug, course.name);
  return (
    <Menu position="bottom-end" withinPortal width={300}>
      <Menu.Target>
        <Button
          variant={row ? 'subtle' : 'default'}
          size={row ? 'compact-sm' : 'sm'}
          color={row ? 'gray' : undefined}
          rightSection={<IconChevronDown size={14} stroke={1.75} />}
          loading={change.isPending}
          aria-label={t('mode.aria', {
            name: course.name,
            mode: t(`mode.${course.mode}.label`),
          })}
        >
          {row ? t('mode.action') : t(`mode.${course.mode}.label`)}
        </Button>
      </Menu.Target>
      <Menu.Dropdown>
        <Menu.Label>{t('mode.title')}</Menu.Label>
        <Menu.RadioGroup
          value={course.mode}
          onChange={(value) => {
            if (isMode(value)) change.mutate(value);
          }}
        >
          {MODES.map((mode) => (
            <Menu.RadioItem
              key={mode}
              value={mode}
              closeMenuOnClick
              rightSection={
                mode === course.defaultMode ? (
                  <Text size="xs" c="dimmed">
                    {t('mode.default')}
                  </Text>
                ) : null
              }
            >
              <Text size="sm">{t(`mode.${mode}.label`)}</Text>
              <Text size="xs" c="dimmed">
                {t(`mode.${mode}.hint`)}
              </Text>
            </Menu.RadioItem>
          ))}
        </Menu.RadioGroup>
        {course.modeSet && (
          <>
            <Menu.Divider />
            <Menu.Item onClick={() => change.mutate(null)}>
              {t('mode.reset', {
                mode: t(`mode.${course.defaultMode}.label`),
              })}
            </Menu.Item>
          </>
        )}
      </Menu.Dropdown>
    </Menu>
  );
}
