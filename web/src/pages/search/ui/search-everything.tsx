import { Button, Checkbox, Group, Text } from '@mantine/core';
import { getRouteApi } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';

const route = getRouteApi('/_app/search');

// the same search, everywhere or by default, kept in the address
function useSearchEverywhere() {
  const navigate = route.useNavigate();
  return (everywhere: boolean) =>
    void navigate({
      search: (s) => ({ ...s, all: everywhere ? ('1' as const) : undefined }),
      replace: true,
    });
}

// Whether a search of all courses looks past the ones on My courses and in
// search only: into the ones in the background too
export function SearchEverything({ all }: { all?: '1' }) {
  const { t } = useTranslation('search');
  const searchEverywhere = useSearchEverywhere();
  return (
    <Checkbox
      size="sm"
      label={t('everything.label')}
      checked={all === '1'}
      onChange={(event) => searchEverywhere(event.currentTarget.checked)}
    />
  );
}

// Under a search by default that found fewer than it asked for: how many
// courses in the background it left out, and the same search everywhere
export function SearchEverywhereOffer({ count }: { count: number }) {
  const { t } = useTranslation('search');
  const searchEverywhere = useSearchEverywhere();
  return (
    <Group mt="lg" gap="sm" align="center">
      <Text size="sm" c="dimmed">
        {t('everything.left', { count })}
      </Text>
      <Button
        variant="default"
        size="xs"
        onClick={() => searchEverywhere(true)}
      >
        {t('everything.action')}
      </Button>
    </Group>
  );
}
