import { PluginName } from '@app/kernel';
import { UsedTwiceError } from './errors.js';
import { PluginSet } from './plugin-set.js';

const named = (name: string) => ({ spec: { name: PluginName.parse(name) } });
const none = {
  processors: [],
  unpackers: [],
  aggregators: [],
};
const unpacking = (name: string, ...takes: string[]) => ({
  spec: { name: PluginName.parse(name), takes },
});

describe('PluginSet', () => {
  it('takes plugins that keep the rules', () => {
    const found = {
      processors: [named('office-text')],
      unpackers: [unpacking('archives', '.zip', '.tar')],
      aggregators: [named('feed')],
    };
    expect(PluginSet.of(found).plugins).toBe(found);
  });

  it('refuses two plugins with one name, whatever their kinds', () => {
    const found = {
      ...none,
      processors: [named('text')],
      aggregators: [named('text')],
    };
    expect(() => PluginSet.of(found)).toThrow(
      new UsedTwiceError('plugin name', 'text'),
    );
  });

  it('refuses an unpacker named as a plugin of another kind', () => {
    const found = {
      ...none,
      processors: [named('text')],
      unpackers: [unpacking('text', '.zip')],
    };
    expect(() => PluginSet.of(found)).toThrow(
      new UsedTwiceError('plugin name', 'text'),
    );
  });

  it('refuses two unpackers that take one format', () => {
    const found = {
      ...none,
      unpackers: [
        unpacking('archives', '.zip', '.tar'),
        unpacking('zips', '.zip'),
      ],
    };
    expect(() => PluginSet.of(found)).toThrow(
      new UsedTwiceError('unpacked format', '.zip'),
    );
  });

  it('takes an unpacker that lists a format twice', () => {
    const found = {
      ...none,
      unpackers: [unpacking('archives', '.zip', '.zip')],
    };
    expect(() => PluginSet.of(found)).not.toThrow();
  });
});
