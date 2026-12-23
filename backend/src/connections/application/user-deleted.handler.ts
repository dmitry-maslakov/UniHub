import { EventsHandler, type IEventHandler } from '@nestjs/cqrs';
import { UserDeletedEvent } from '../../identity/contracts.js';
import { Connections } from './connections.js';
import { CoursePlacements } from './course-placements.js';
import { CourseSettings } from './course-settings.js';

// A deleted user's connections go with them, their personal connectors,
// course settings and placements too. The bus logs a failure; nothing
// reads a deleted user's connections meanwhile, no session being theirs.
@EventsHandler(UserDeletedEvent)
export class UserDeletedHandler implements IEventHandler<UserDeletedEvent> {
  constructor(
    private readonly connections: Connections,
    private readonly settings: CourseSettings,
    private readonly placements: CoursePlacements,
  ) {}

  async handle({ userId }: UserDeletedEvent) {
    await this.connections.removeAllOf(userId);
    await this.settings.removeAllOf(userId);
    await this.placements.removeAllOf(userId);
  }
}
