import { Stack, Text } from '@mantine/core';
import { getRouteApi } from '@tanstack/react-router';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { SourceBadge } from '@/entities/course';
import { RunStatus } from '@/widgets/run-status';
import { CourseModeMenu } from '@/features/course-mode';
import type { Schemas } from '@/shared/api';
import {
  AnchorLink,
  EmptyState,
  ListSkeleton,
  PageTitle,
  QueryState,
  RowAction,
  RowLink,
  RowList,
  Row,
  RowText,
  Section,
} from '@/shared/ui';
import { byMode, sectionToShow, yearsOf } from '../lib/course-scope';
import { useMyCourses } from '../model/use-my-courses';
import { FirstRunState } from './first-run-state';
import { ModeSection } from './mode-section';
import { SchoolEmailHint } from './school-email-hint';

const route = getRouteApi('/_app/');

type Course = Schemas['CourseResponse'];
type Mode = Course['mode'];

// Where focus goes once a course has moved out of the list its row was in,
// its button gone with it: the next row's link, else the one before, else
// the list it went to (a section's toggle, or its row on My courses)
const focusAfterMove =
  (slug: string, from: Mode) => (to: Mode, trigger: HTMLElement | null) => {
    if (to === from) return;
    const row = trigger?.closest('li');
    const neighbour = (
      row?.nextElementSibling ?? row?.previousElementSibling
    )?.querySelector('a');
    return () => {
      const target =
        neighbour?.isConnected === true
          ? neighbour
          : document.querySelector<HTMLElement>(
              to === 'main'
                ? `a[href="/courses/${encodeURIComponent(slug)}"]`
                : `[data-mode-toggle="${to}"]`,
            );
      target?.focus();
    };
  };

// one course of a list: a link to it, and the menu that moves it to another
// mode; none for a course with nothing in it yet, which has nothing to move
function CourseRow({ course }: { course: Course }) {
  const { t } = useTranslation('courses');
  return (
    <Row>
      <RowLink to="/courses/$slug" params={{ slug: course.slug }}>
        <RowText
          title={course.name}
          badges={course.sources.map((connector) => (
            <SourceBadge key={connector} connector={connector} />
          ))}
          meta={[
            yearsOf(course.sourceCourses) || null,
            !course.sources.length && t('list.noSource'),
          ]}
        />
      </RowLink>
      {course.sourceCourses.length > 0 && (
        <RowAction>
          <CourseModeMenu
            course={course}
            row
            onMove={focusAfterMove(course.slug, course.mode)}
          />
        </RowAction>
      )}
    </Row>
  );
}

function CourseList({
  courses,
  label,
}: {
  courses: readonly Course[];
  label: string;
}) {
  return (
    <RowList label={label}>
      {courses.map((course) => (
        <CourseRow key={course.slug} course={course} />
      ))}
    </RowList>
  );
}

// The courses the user keeps on My courses, one list by name whatever they
// come from, each with its sources; under it, the ones kept in search only
// and in the background, each section opened by a click (kept in the
// address). Nothing is ever off: every course they read is in one of the
// three. With none while a connection is read for the first time, that it
// is, in their place; with some, a note above them.
export function MyCoursesPage() {
  const { t } = useTranslation('courses');
  const { show } = route.useSearch();
  const navigate = route.useNavigate();
  const { courses, syncing, attention, connectionsPending } = useMyCourses();
  // no course yet, and the connections not answered: not known what is empty
  const undecided = connectionsPending && courses.data?.length === 0;
  const modes = byMode(courses.data ?? []);
  const toggle = (section: 'search' | 'background') =>
    void navigate({
      search: (prev) => ({
        ...prev,
        show: prev.show === section ? undefined : section,
      }),
      replace: true,
      resetScroll: false,
    });
  const pointTo = sectionToShow(modes);
  // a section asked for that holds nothing (its last course moved away, or
  // an old link) leaves the address
  const loaded = courses.data !== undefined;
  const emptyShown = show !== undefined && loaded && !modes[show].length;
  useEffect(() => {
    if (emptyShown)
      void navigate({
        search: (prev) => ({ ...prev, show: undefined }),
        replace: true,
        resetScroll: false,
      });
  }, [emptyShown, navigate]);

  return (
    <>
      <PageTitle
        description={
          courses.data?.length === 0 && !syncing && !undecided
            ? t('list.descriptionEmpty')
            : t('list.description')
        }
      >
        {t('list.title')}
      </PageTitle>
      <Stack gap="xxl">
        <SchoolEmailHint />
        <QueryState
          query={courses}
          loading={<ListSkeleton rows={4} label={t('list.loading')} />}
          isEmpty={(data) => !data.length}
          empty={
            undecided ? (
              <ListSkeleton rows={4} label={t('list.loading')} />
            ) : syncing ? (
              <FirstRunState label={syncing.label} />
            ) : (
              <EmptyState
                title={t('list.empty.title')}
                action={
                  <AnchorLink to="/sources">
                    {t('list.empty.action')}
                  </AnchorLink>
                }
              >
                {t('list.empty.body')}
              </EmptyState>
            )
          }
        >
          {() => (
            <>
              {syncing && (
                <Text component="output" display="block" size="sm" c="dimmed">
                  {t('list.firstRun.title', { label: syncing.label })}
                </Text>
              )}
              {modes.main.length > 0 ? (
                <CourseList courses={modes.main} label={t('list.aria')} />
              ) : (
                pointTo && (
                  <EmptyState
                    title={t('list.noneMain.title')}
                    action={
                      show !== pointTo && (
                        <AnchorLink
                          to="/"
                          search={{ show: pointTo }}
                          replace
                          resetScroll={false}
                        >
                          {t(`list.noneMain.show.${pointTo}`)}
                        </AnchorLink>
                      )
                    }
                  >
                    {t(`list.noneMain.${pointTo}`, {
                      count: modes[pointTo].length,
                    })}
                  </EmptyState>
                )
              )}
            </>
          )}
        </QueryState>
        {(['search', 'background'] as const).map(
          (mode) =>
            modes[mode].length > 0 && (
              <ModeSection
                key={mode}
                mode={mode}
                title={t(`sections.${mode}.title`, { n: modes[mode].length })}
                description={t(`sections.${mode}.description`)}
                open={show === mode}
                onToggle={() => toggle(mode)}
              >
                <CourseList
                  courses={modes[mode]}
                  label={t(`sections.${mode}.aria`)}
                />
              </ModeSection>
            ),
        )}
        {attention.length > 0 && (
          <Section title={t('list.runs.title')}>
            <Stack gap="md">
              {attention.map(({ id, label }) => (
                <div key={id}>
                  <Text size="sm" fw={500}>
                    {label}
                  </Text>
                  <RunStatus connectionId={id} />
                </div>
              ))}
            </Stack>
          </Section>
        )}
      </Stack>
    </>
  );
}
