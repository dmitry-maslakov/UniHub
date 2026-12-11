import type { ReactNode } from 'react';
import classes from './rows.module.css';

// A row's text with more under it (a status, a progress bar): one column
// beside the row's action, as RowText alone is
export function RowBody({ children }: { children: ReactNode }) {
  return <div className={classes.body}>{children}</div>;
}
