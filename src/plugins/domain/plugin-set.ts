import type { PluginName } from '@app/kernel';
import { UsedTwiceError } from './errors.js';

// what the rules look at in each plugin found
interface Found {
  processors: readonly { spec: { name: PluginName } }[];
  unpackers: readonly {
    spec: { name: PluginName; takes: readonly string[] };
  }[];
  aggregators: readonly { spec: { name: PluginName } }[];
}

const unique = (what: string, values: readonly string[]) => {
  const twice = values.find((value, i) => values.indexOf(value) !== i);
  if (twice !== undefined) throw new UsedTwiceError(what, twice);
};

// The enabled plugins, as the hub can run them. A plugin's name is its key
// in job ids and stored results, so one per plugin; a format has one
// unpacker, or a container would have two trees.
export class PluginSet<F extends Found> {
  private constructor(readonly plugins: F) {}

  static of<F extends Found>(found: F) {
    unique(
      'plugin name',
      [...found.processors, ...found.unpackers, ...found.aggregators].map(
        (p) => p.spec.name,
      ),
    );
    // one unpacker may list a format twice ('.zip', '.ZIP')
    unique(
      'unpacked format',
      found.unpackers.flatMap((u) => [...new Set(u.spec.takes)]),
    );
    return new PluginSet(found);
  }
}
