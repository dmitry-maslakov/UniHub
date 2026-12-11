import { Stack, Switch, Text } from '@mantine/core';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { SourceBadge } from '@/entities/course';
import { RunStatus } from '@/widgets/run-status';
import { HideCourseButton } from '@/features/hide-course';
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
import { extraCount, hiddenOf, shownOf, yearsOf } from '../lib/course-scope';
import { useMyCourses } from '../model/use-my-courses';
import { FirstRunState } from './first-run-state';
import { SchoolEmailHint } from './school-email-hint';

// one course of a list: a link to it, and the button that hides it or
// shows it again; none for a course with nothing in it yet, which has
// nothing to hide
function CourseRow({ course }: { course: Schemas['CourseResponse'] }) {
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
          <HideCourseButton
            slug={course.slug}
            name={course.name}
            hidden={course.hidden}
          />
        </RowAction>
      )}
    </Row>
  );
}

// The courses the user reads, one list by name whatever they come from,
// each with its sources: their own (their connections', the groups' they
// subscribed to, those an admin gave them), or with the switch everything
// they may read; the ones they hide in a list of their own under it, to
// show again. With none while a connection is read for the first time, that
// it is, in their place; with some, a note above them.
export function MyCoursesPage() {
  const { t } = useTranslation('courses');
  const { courses, syncing, attention, connectionsPending } = useMyCourses();
  const [everything, setEverything] = useState(false);
  // no course yet, and the connections not answered: not known what is empty
  const undecided = connectionsPending && courses.data?.length === 0;
  const extra = extraCount(courses.data ?? []);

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
        {(extra > 0 || everything) && (
          <Switch
            checked={everything}
            onChange={(event) => setEverything(event.currentTarget.checked)}
            label={t('list.everything.label')}
            description={t('list.everything.description', { count: extra })}
          />
        )}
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
          {(data) => (
            <>
              {syncing && (
                <Text component="output" display="block" size="sm" c="dimmed">
                  {t('list.firstRun.title', { label: syncing.label })}
                </Text>
              )}
              {shownOf(data, everything).length > 0 ? (
                <RowList label={t('list.aria')}>
                  {shownOf(data, everything).map((course) => (
                    <CourseRow key={course.slug} course={course} />
                  ))}
                </RowList>
              ) : (
                <Text size="sm" c="dimmed">
                  {hiddenOf(data).length > 0
                    ? t('list.allHidden')
                    : t('list.noneOwn', { count: extra })}
                </Text>
              )}
            </>
          )}
        </QueryState>
        {hiddenOf(courses.data ?? []).length > 0 && (
          <Section
            title={t('hidden.title')}
            description={t('hidden.description')}
          >
            <RowList label={t('hidden.aria')}>
              {hiddenOf(courses.data ?? []).map((course) => (
                <CourseRow key={course.slug} course={course} />
              ))}
            </RowList>
          </Section>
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
