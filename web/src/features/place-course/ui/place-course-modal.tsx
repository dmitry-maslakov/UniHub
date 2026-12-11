import {
  Alert,
  Button,
  Group,
  Loader,
  Modal,
  NumberInput,
  Select,
  Stack,
  Text,
} from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { courseQuery, coursesQuery, ownTopOf } from '@/entities/course';
import {
  courseHolding,
  type Destination,
  destinationsFor,
} from '../lib/destinations';
import { usePlaceCourse } from '../model/use-place-course';

const validYear = (year: number | string) =>
  typeof year === 'number' &&
  Number.isInteger(year) &&
  year >= 1901 &&
  year <= 2999;

// A course of the user's own (its top item, `topItemId`, named `name`)
// shown inside another course they read, for them alone: any course but
// the one it's in, found by name, for an academic year or every one. While
// it's a course of its own, the course sharing the most files with it
// (`suggestedInto`) comes first, with how many. One placed already moves.
// `first` is passed on (usePlaceCourse): a page may leave first
export function PlaceCourseModal({
  opened,
  onClose,
  topItemId,
  name,
  first,
}: {
  opened: boolean;
  onClose: () => void;
  topItemId: string;
  name: string;
  first?: (into: Destination) => unknown;
}) {
  const { t } = useTranslation(['courses', 'common']);
  const courses = useQuery(coursesQuery()).data ?? [];
  const home = courseHolding(courses, topItemId);
  const own = home && ownTopOf(home)?.id === topItemId ? home : undefined;
  const suggesting = useQuery({
    ...courseQuery(own?.slug ?? ''),
    enabled: opened && !!own,
    retry: false,
  });
  const suggestion = suggesting.data?.suggestedInto;
  // the list waits for the suggestion, so it isn't regrouped under the
  // user's hand; one that fails leaves it out
  const waiting = !!own && suggesting.isPending;
  const { suggested, others } = destinationsFor(
    courses,
    topItemId,
    own && suggestion,
  );
  const [slug, setSlug] = useState<string | null>(null);
  const [year, setYear] = useState<number | string>('');
  const [badYear, setBadYear] = useState(false);
  const yearField = useRef<HTMLInputElement>(null);
  const place = usePlaceCourse(topItemId, {
    first: async (into) => {
      onClose();
      await first?.(into);
    },
  });
  const options = (list: Destination[]) =>
    list.map(({ slug, name }) => ({ value: slug, label: name }));
  const data =
    suggested && suggestion
      ? [
          { group: t('place.suggested'), items: options([suggested]) },
          { group: t('place.all'), items: options(others) },
        ]
      : options(others);
  const chosen = [...(suggested ? [suggested] : []), ...others].find(
    (course) => course.slug === slug,
  );
  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title={t('place.title', { name })}
      keepMounted={false}
    >
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (!chosen) return;
          if (year !== '' && !validYear(year)) {
            setBadYear(true);
            yearField.current?.focus();
            return;
          }
          place.mutate({
            into: chosen,
            year: typeof year === 'number' ? year : null,
          });
        }}
      >
        <Stack gap="md">
          <Text size="sm" c="dimmed">
            {t('place.description')}
          </Text>
          {suggested || others.length ? (
            <>
              <Select
                label={t('place.label')}
                placeholder={t(waiting ? 'place.loading' : 'place.placeholder')}
                nothingFoundMessage={t('place.nothing')}
                data={waiting ? [] : data}
                disabled={waiting}
                rightSection={waiting ? <Loader size="xs" /> : undefined}
                value={slug}
                onChange={(value) => {
                  setSlug(value);
                  place.reset();
                }}
                renderOption={({ option }) =>
                  option.value === suggested?.slug && suggestion ? (
                    <div>
                      <Text size="sm">{option.label}</Text>
                      <Text size="xs" c="dimmed">
                        {t('place.shared', { count: suggestion.shared })}
                      </Text>
                    </div>
                  ) : (
                    option.label
                  )
                }
                searchable
                data-autofocus
                comboboxProps={{ withinPortal: false }}
              />
              <NumberInput
                ref={yearField}
                label={t('place.year.label')}
                description={t('place.year.description')}
                placeholder={t('place.year.placeholder')}
                clampBehavior="none"
                error={badYear ? t('place.year.invalid') : undefined}
                allowDecimal={false}
                allowNegative={false}
                hideControls
                value={year}
                onChange={(value) => {
                  setYear(value);
                  setBadYear(false);
                  place.reset();
                }}
              />
            </>
          ) : (
            <Text size="sm">{t('place.none')}</Text>
          )}
          {place.errorKey && (
            <Alert color="red" role="alert">
              {t(place.errorKey)}
            </Alert>
          )}
          <Group justify="flex-end" gap="sm">
            <Button variant="default" onClick={onClose}>
              {t('common:action.cancel')}
            </Button>
            <Button type="submit" disabled={!chosen} loading={place.isPending}>
              {t('place.save')}
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}
