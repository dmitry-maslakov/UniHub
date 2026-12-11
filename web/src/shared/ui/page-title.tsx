import { Stack, Text, Title } from '@mantine/core';
import type { ReactNode, Ref } from 'react';

// A page's one heading, and what the page is for under it. With
// `titleRef`, the heading takes focus when the page moves it there (after
// what had focus is gone)
export function PageTitle({
  children,
  description,
  titleRef,
}: {
  children: ReactNode;
  description?: ReactNode;
  titleRef?: Ref<HTMLHeadingElement>;
}) {
  return (
    <Stack gap="xs" mb="xl">
      <Title
        order={1}
        ref={titleRef}
        tabIndex={titleRef ? -1 : undefined}
        style={{ overflowWrap: 'anywhere' }}
      >
        {children}
      </Title>
      {description && (
        <Text c="dimmed" maw="60ch" style={{ overflowWrap: 'anywhere' }}>
          {description}
        </Text>
      )}
    </Stack>
  );
}
