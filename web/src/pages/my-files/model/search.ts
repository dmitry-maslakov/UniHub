import { z } from 'zod';

// the folder shown, kept in the address; none for the top
export const myFilesSearch = z.object({
  folder: z.string().optional().catch(undefined),
});
