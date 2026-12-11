import { Box } from '@mantine/core';
import type { ReactNode } from 'react';
import classes from './rows.module.css';

// A row's one action, kept its own size beside the text
export function RowAction({ children }: { children: ReactNode }) {
  return <Box className={classes.action}>{children}</Box>;
}
