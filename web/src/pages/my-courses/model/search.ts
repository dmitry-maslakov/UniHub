import { z } from 'zod';

// the section of My courses open under the list, kept in the address so the
// back button and a shared link open it again; none when all are closed
export const myCoursesSearch = z.object({
  show: z.enum(['search', 'background']).optional().catch(undefined),
});
