import { Box, Group, Stack, Tabs } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { getRouteApi } from '@tanstack/react-router';
import { useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { ownTopOf, useCourse } from '@/entities/course';
import { canHoldUploads } from '@/entities/upload';
import { SelectionBar, useSelection } from '@/features/download-selection';
import { CourseModeMenu } from '@/features/course-mode';
import { PlaceCourseButton } from '@/features/place-course';
import {
  AnchorLink,
  ListSkeleton,
  NotFoundState,
  PageTitle,
  QueryState,
} from '@/shared/ui';
import { courseFilesQuery } from '@/entities/file';
import { defaultTab } from '../lib/default-tab';
import { targetOf } from '../lib/target-of';
import type { FilesView } from '../model/search';
import { CourseSearch } from './course-search';
import { FilesTree } from './files-tree';
import { PostsList } from './posts-list';
import { MyFoldersSection } from './my-folders-section';
import { ProcessingNote } from './processing-note';
import { SourcesStrip } from './sources-strip';

const route = getRouteApi('/_app/courses/$slug/');

// A course: where it comes from, where the user keeps it (its mode) and, a
// course of their own, inside which other course they show it, a search
// of it, and its files and posts in tabs. Its name and sources come from
// the list, or from the course itself when it isn't in it (a public
// site's the user didn't pick), which also says whether the user may read
// it at all.
export function CoursePage() {
  const { t } = useTranslation('courses');
  const { slug } = route.useParams();
  const search = route.useSearch();
  const navigate = route.useNavigate();
  const { query } = useCourse(slug);
  // where focus goes once the course is placed in another: that one's page
  const heading = useRef<HTMLHeadingElement>(null);
  // the same query the Files tab reads: one request
  const files = useQuery(courseFilesQuery(slug));
  const targets = useMemo(
    () => (files.data?.files ?? []).flatMap((file) => targetOf(file) ?? []),
    [files.data],
  );
  // what is ticked in the files tree, kept while the tab is away
  const selection = useSelection(targets);
  const tab = search.tab ?? defaultTab(files.data?.files.length);
  const view: FilesView = search.view ?? 'folders';

  const notFound = (
    <NotFoundState
      title={t('course.notFound.title')}
      description={t('course.notFound.description')}
      back={<AnchorLink to="/">{t('course.notFound.back')}</AnchorLink>}
    />
  );

  return (
    <QueryState
      query={query}
      loading={<ListSkeleton rows={3} label={t('list.loading')} />}
      notFound={notFound}
    >
      {(course) => {
        const own = ownTopOf(course);
        return (
          <>
            <PageTitle titleRef={heading}>{course.name}</PageTitle>
            <ProcessingNote slug={slug} />
            <Stack gap="lg">
              <SourcesStrip
                course={course.name}
                sourceCourses={course.sourceCourses}
              />
              {course.sourceCourses.length > 0 && (
                <Group gap="xs">
                  <CourseModeMenu course={course} />
                  {own && (
                    <PlaceCourseButton
                      topItemId={own.id}
                      name={course.name}
                      // its address is no course's once it's placed: to the
                      // course it's in now, focus on its heading
                      first={async (into) => {
                        await navigate({
                          to: '/courses/$slug',
                          params: { slug: into.slug },
                        });
                        setTimeout(() => heading.current?.focus());
                      }}
                    />
                  )}
                </Group>
              )}
              <CourseSearch slug={slug} />
              <Tabs
                value={tab}
                onChange={(value) =>
                  void navigate({
                    search: (prev) => ({
                      ...prev,
                      tab: value === 'posts' ? 'posts' : 'files',
                    }),
                    replace: true,
                  })
                }
                keepMounted={false}
              >
                <Tabs.List>
                  <Tabs.Tab value="files">
                    {files.data && !files.data.capped
                      ? t('course.tabs.filesCount', {
                          count: files.data.files.length,
                        })
                      : t('course.tabs.files')}
                  </Tabs.Tab>
                  <Tabs.Tab value="posts">{t('course.tabs.posts')}</Tabs.Tab>
                </Tabs.List>
                <Tabs.Panel value="files" pt="lg">
                  <Stack gap="md">
                    <FilesTree
                      slug={slug}
                      selection={selection}
                      view={view}
                      onViewChange={(next) =>
                        void navigate({
                          search: (prev) => ({
                            ...prev,
                            view: next === 'newest' ? 'newest' : undefined,
                          }),
                          replace: true,
                        })
                      }
                    />
                    <SelectionBar selection={selection} />
                  </Stack>
                </Tabs.Panel>
                <Tabs.Panel value="posts" pt="lg">
                  <PostsList slug={slug} />
                </Tabs.Panel>
              </Tabs>
              {canHoldUploads(course) && (
                <Box mt="xl">
                  <MyFoldersSection course={course} />
                </Box>
              )}
            </Stack>
          </>
        );
      }}
    </QueryState>
  );
}
