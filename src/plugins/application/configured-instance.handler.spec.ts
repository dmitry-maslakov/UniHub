import { Instance, NO_INSTANCE, PortalId } from '@app/kernel';
import { catalogOf, poll } from '../../../test/discovered-plugins.js';
import { ConfiguredInstanceQuery } from '../../catalog/contracts.js';
import { ConfiguredInstanceHandler } from './configured-instance.handler.js';

const SITE = Instance.parse('https://canvas.example.edu');

describe('ConfiguredInstanceHandler', () => {
  it("names the site a portal of sites' settings say, and none for another portal", async () => {
    const handler = new ConfiguredInstanceHandler(
      catalogOf({
        polls: [
          poll(
            'canvas',
            {
              poll: async () => {},
              identify: async () => ({ id: '1', expiresAt: null }),
              configuredInstance: () => SITE,
            } as never,
            ['token'],
            true,
          ),
          poll('moodle'),
        ],
      }),
    );
    const site = (portal: string) =>
      handler.execute(new ConfiguredInstanceQuery(PortalId.parse(portal)));

    expect(await site('moodle')).toBe(NO_INSTANCE);
    expect(await site('canvas')).toBe(SITE);
  });
});
