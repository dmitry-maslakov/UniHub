import type { ModuleItem } from './canvas.types.js';

// what the modules link to of one type, each once
export const linked = <K extends 'page_url' | 'content_id'>(
  items: ModuleItem[],
  type: string,
  key: K,
) =>
  new Set(
    items
      .filter((item) => item.type === type)
      .map((item) => item[key] as NonNullable<ModuleItem[K]>),
  );
