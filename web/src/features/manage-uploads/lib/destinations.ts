import { pathTo, withinOf, type OwnFolder } from '@/entities/upload';
import type { UploadTarget } from '../model/target';

// what Select takes for the top: a folder alone goes there
export const TOP = 'top';

const byLabel = new Intl.Collator('und', { numeric: true });

// Where a folder or file may move: every folder of the user's by its path
// ("Notes / 2026"), but the one it is in and, for a folder, itself and
// those in it; and the top for a folder that isn't there already
export function destinationsOf(
  target: UploadTarget,
  folders: readonly OwnFolder[],
  topLabel: string,
) {
  const blocked =
    target.kind === 'folder' ? withinOf(folders, target.id) : new Set<string>();
  const options = folders
    .filter(({ id }) => !blocked.has(id) && id !== target.parentId)
    .map(({ id }) => ({
      value: id,
      label: pathTo(folders, id)
        .map(({ title }) => title)
        .join(' / '),
    }))
    .sort((a, b) => byLabel.compare(a.label, b.label));
  return target.kind === 'folder' && target.parentId !== null
    ? [{ value: TOP, label: topLabel }, ...options]
    : options;
}
