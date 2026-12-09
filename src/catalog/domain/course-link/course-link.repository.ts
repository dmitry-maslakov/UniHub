import type { TopItemKey } from '../values.js';
import type { CourseLink } from './course-link.js';

export abstract class CourseLinkRepository {
  // replaces the top item's link, if it had one
  abstract save(link: CourseLink): Promise<void>;
  // false if the top item wasn't linked
  abstract remove(top: TopItemKey): Promise<boolean>;
}
