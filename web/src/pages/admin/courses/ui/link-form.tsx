import { Button, Group, NumberInput, Stack, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { fetchClient, type Schemas } from '@/shared/api';
import { type Option, RemoteSelect } from '@/shared/ui';
import { invalidateHubCourses } from '../api/hub-courses';
import { linkableQuery } from '../api/linkable';

type Linkable = Schemas['LinkableTopItemResponse'];
type Choice = Option & Pick<Linkable, 'space' | 'key'>;

const validYear = (year: number | string) =>
  typeof year === 'number' &&
  Number.isInteger(year) &&
  year >= 1901 &&
  year <= 2999;

// Links a top item (a course or a wiki) of a group's connection, found by
// title, to the course, for an academic year or for every one. One linked to
// another course moves.
export function LinkForm({ course }: { course: { slug: string; id: string } }) {
  const { t } = useTranslation('admin');
  const queryClient = useQueryClient();
  const [q, setQ] = useState('');
  const [chosen, setChosen] = useState<Choice | null>(null);
  const [year, setYear] = useState<number | string>('');
  const [badYear, setBadYear] = useState(false);
  // a new select once something is linked
  const [round, setRound] = useState(0);
  const found = useQuery(linkableQuery(q));
  const items = useMemo<Choice[]>(
    () =>
      (found.data?.topItems ?? []).map((item) => ({
        value: JSON.stringify([item.space, item.key]),
        space: item.space,
        key: item.key,
        label:
          item.course && item.course.id !== course.id
            ? t('course.links.form.option.elsewhere', {
                name: item.title,
                source: item.connectorId ?? item.space,
                course: item.course.name,
              })
            : t('course.links.form.option.plain', {
                name: item.title,
                source: item.connectorId ?? item.space,
              }),
      })),
    [found.data, course.id, t],
  );
  const link = useMutation({
    mutationFn: ({ space, key }: Choice) =>
      fetchClient.PUT('/api/course-links', {
        body: {
          space,
          key,
          course: course.slug,
          year: typeof year === 'number' ? year : null,
        },
      }),
    onSuccess: async () => {
      notifications.show({ message: t('course.notify.linked') });
      setChosen(null);
      setYear('');
      setBadYear(false);
      setRound((n) => n + 1);
      await Promise.all([
        invalidateHubCourses(queryClient),
        queryClient.invalidateQueries({
          queryKey: ['get', '/api/admin/top-items'],
        }),
      ]);
    },
    onError: () =>
      notifications.show({ color: 'red', message: t('course.failed') }),
  });

  return (
    <Stack gap="xs">
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (!chosen) return;
          if (year !== '' && !validYear(year)) return setBadYear(true);
          link.mutate(chosen);
        }}
      >
        <Group align="flex-end" wrap="wrap" gap="sm">
          <RemoteSelect
            key={round}
            label={t('course.links.form.label')}
            placeholder={t('course.links.form.placeholder')}
            nothing={t('course.links.form.nothing')}
            items={items}
            fetching={found.isFetching}
            failed={found.isError}
            chosen={chosen}
            onChoose={setChosen}
            onQuery={setQ}
          />
          <NumberInput
            label={t('course.links.form.year.label')}
            placeholder={t('course.links.form.year.placeholder')}
            clampBehavior="none"
            error={badYear ? t('course.links.form.year.invalid') : undefined}
            allowDecimal={false}
            allowNegative={false}
            hideControls
            w={140}
            value={year}
            onChange={(value) => {
              setYear(value);
              setBadYear(false);
            }}
          />
          <Button
            variant="default"
            type="submit"
            disabled={!chosen}
            loading={link.isPending}
          >
            {t('course.links.form.action')}
          </Button>
        </Group>
      </form>
      <Text size="sm" c="dimmed" maw="60ch">
        {t('course.links.form.moves')}
      </Text>
    </Stack>
  );
}
