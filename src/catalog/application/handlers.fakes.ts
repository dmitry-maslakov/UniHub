import { CommandBus, CqrsModule } from '@nestjs/cqrs';
import { Test } from '@nestjs/testing';
import type { CourseLink } from '../domain/course-link/course-link.js';
import { CourseLinkRepository } from '../domain/course-link/course-link.repository.js';
import type { Course } from '../domain/course/course.js';
import { CourseRepository } from '../domain/course/course.repository.js';
import type { TopItemKey } from '../domain/values.js';
import {
  CreateCourseHandler,
  LinkTopItemHandler,
  UnlinkTopItemHandler,
} from './course.handlers.js';

// In-memory ports for the course handlers' unit tests

export const keyOf = ({ space, key }: TopItemKey) =>
  JSON.stringify([space, key]);

export class InMemoryCourses implements CourseRepository {
  readonly bySlug = new Map<string, Course>();

  async add(course: Course) {
    if (this.bySlug.has(course.slug)) return false;
    this.bySlug.set(course.slug, course);
    return true;
  }

  async findBySlug(slug: string) {
    return this.bySlug.get(slug) ?? null;
  }
}

export class InMemoryLinks implements CourseLinkRepository {
  readonly byTop = new Map<string, CourseLink>();
  // the spaces of users' own personal connections
  readonly ownSpaces = new Set<string>();

  async isOwnSpace(space: string) {
    return this.ownSpaces.has(space);
  }

  async save(link: CourseLink) {
    this.byTop.set(keyOf(link.top), link);
  }

  async remove(top: TopItemKey) {
    return this.byTop.delete(keyOf(top));
  }
}

// catalog's command handlers on the fakes, behind a real CommandBus
export async function onFakes() {
  const fakes = {
    courses: new InMemoryCourses(),
    links: new InMemoryLinks(),
  };
  const module = await Test.createTestingModule({
    imports: [CqrsModule.forRoot()],
    providers: [
      CreateCourseHandler,
      LinkTopItemHandler,
      UnlinkTopItemHandler,
      { provide: CourseRepository, useValue: fakes.courses },
      { provide: CourseLinkRepository, useValue: fakes.links },
    ],
  }).compile();
  await module.init();
  return { commands: module.get(CommandBus), ...fakes };
}
