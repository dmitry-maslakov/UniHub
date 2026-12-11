import { Collapse, Stack, Text, Title, UnstyledButton } from '@mantine/core';
import { IconChevronRight } from '@tabler/icons-react';
import { type ReactNode, useId } from 'react';
import classes from './mode-section.module.css';

// A section under My courses' list that opens on a click: its heading is the
// button (the disclosure pattern), with how many it holds; what it is and
// its list show only while it's open. `mode` marks the toggle, for focus to
// find when a course moves here
export function ModeSection({
  mode,
  title,
  description,
  open,
  onToggle,
  children,
}: {
  mode: string;
  title: ReactNode;
  description: ReactNode;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section aria-labelledby={`${id}-heading`}>
      <Title order={2} id={`${id}-heading`}>
        <UnstyledButton
          className={classes.toggle}
          aria-expanded={open}
          aria-controls={`${id}-panel`}
          data-mode-toggle={mode}
          onClick={onToggle}
        >
          <IconChevronRight
            size={20}
            stroke={1.75}
            className={classes.chevron}
            data-open={open || undefined}
            aria-hidden
          />
          {title}
        </UnstyledButton>
      </Title>
      <Collapse expanded={open} id={`${id}-panel`}>
        <Stack gap="sm" pt="sm">
          <Text size="sm" c="dimmed" maw="60ch">
            {description}
          </Text>
          {children}
        </Stack>
      </Collapse>
    </section>
  );
}
