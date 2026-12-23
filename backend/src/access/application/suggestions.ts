import type { SharedContentDto } from '../../catalog/contracts.js';

// How many contents a course and a course on My courses share at least for
// the one to be suggested for the other: one alone is too often a syllabus
// template or a school-wide notice
export const MIN_SHARED = 2;

export interface SuggestedHost {
  slug: string;
  name: string;
  // contents both hold
  shared: number;
}

// The course on My courses a course of the user's own may be placed in
// (README, Course placement): of the candidates, each by its top items'
// ids, the one sharing the most contents with it, at least MIN_SHARED,
// each content counted once however many of its top items hold it; of two
// alike, the first by slug. Only what the user reads counts on either side
// (catalog's CourseReads.shared()), so what they don't read can't tip it.
export function suggestedHost(
  shared: readonly SharedContentDto[],
  candidates: ReadonlyMap<string, { slug: string; name: string }>,
): SuggestedHost | null {
  const ofCourse = new Map<string, { name: string; hashes: Set<string> }>();
  for (const { candidateRootId, hash } of shared) {
    const course = candidates.get(candidateRootId);
    if (!course) continue;
    const held = ofCourse.get(course.slug) ?? {
      name: course.name,
      hashes: new Set<string>(),
    };
    ofCourse.set(course.slug, { ...held, hashes: held.hashes.add(hash) });
  }
  return [...ofCourse]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([slug, { name, hashes }]) => ({ slug, name, shared: hashes.size }))
    .reduce<SuggestedHost | null>(
      (best, next) =>
        next.shared > (best?.shared ?? MIN_SHARED - 1) ? next : best,
      null,
    );
}
