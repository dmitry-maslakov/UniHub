import { Button, Menu, Text } from '@mantine/core';
import { IconChevronDown } from '@tabler/icons-react';
import { useId, useRef } from 'react';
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
// the default marked, and back to the default while it's set elsewhere. On a
// row (`row`) it's a quiet "Move"; on the course's page, the mode it's in.
// `onMove`, as a move starts, is told where to and from which button, and
// may answer what to do once the course has moved (where focus goes, when
// the button leaves with its row). A course in any mode is read as before:
// nothing here takes it away
export function CourseModeMenu({
  course,
  row = false,
  onMove,
}: {
  course: Course;
  row?: boolean;
  onMove?: (to: CourseMode, trigger: HTMLElement | null) => (() => void) | void;
}) {
  const { t } = useTranslation('courses');
  const change = useSetMode(course.slug, course.name);
  const trigger = useRef<HTMLButtonElement>(null);
  const labelId = useId();
  const current = t(`mode.${course.mode}.label`);
  const move = (mode: CourseMode | null) => {
    const after = onMove?.(mode ?? course.defaultMode, trigger.current);
    change.mutate(mode, {
      onSuccess: () => {
        if (after) setTimeout(after);
      },
    });
  };
  return (
    <Menu position="bottom-end" withinPortal width={300}>
      <Menu.Target>
        <Button
          ref={trigger}
          variant={row ? 'subtle' : 'default'}
          size={row ? 'compact-sm' : 'sm'}
          color={row ? 'gray' : undefined}
          rightSection={<IconChevronDown size={14} stroke={1.75} />}
          loading={change.isPending}
          // the name starts with the words on the button (WCAG 2.5.3)
          aria-label={t(row ? 'mode.rowAria' : 'mode.pageAria', {
            name: course.name,
            mode: current,
          })}
        >
          {row ? t('mode.action') : current}
        </Button>
      </Menu.Target>
      <Menu.Dropdown>
        <Menu.Label id={labelId}>{t('mode.title')}</Menu.Label>
        {/* a menu's group of radio items (ARIA's menu pattern): a fieldset
            is a form's, not a menu's */}
        {/* oxlint-disable-next-line jsx-a11y/prefer-tag-over-role */}
        <div role="group" aria-labelledby={labelId}>
          <Menu.RadioGroup
            value={course.mode}
            onChange={(value) => {
              if (isMode(value)) move(value);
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
        </div>
        {course.modeSet && course.mode !== course.defaultMode && (
          <>
            <Menu.Divider />
            <Menu.Item onClick={() => move(null)}>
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
