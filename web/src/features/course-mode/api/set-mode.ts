import { fetchClient, type Schemas } from '@/shared/api';

export type CourseMode = Schemas['CourseResponse']['mode'];

// Where the user keeps a course: on My courses, in search only or in the
// background, or, with null, back to its default by how they read it. Read
// as before in every mode, by its address, by search and by their AI apps
export const setMode = (slug: string, mode: CourseMode | null) => {
  const path = { params: { path: { slug } } };
  return mode
    ? fetchClient.PUT('/api/courses/{slug}/mode', { ...path, body: { mode } })
    : fetchClient.DELETE('/api/courses/{slug}/mode', path);
};
