import { fetchClient, type Schemas } from '@/shared/api';
import type { Answers } from '../lib/answers';

// A connection's form, answered: what comes back is the connection settled
export type Submit = (
  answers: Answers,
) => Promise<Schemas['ConnectionResponse']>;

// a connection of the user's own
export const configureOwn =
  (connector: string, kind: string): Submit =>
  async (answers) => {
    const { data } = await fetchClient.POST('/api/me/connections/configure', {
      body: { connector, kind, answers },
    });
    return data!;
  };

// a connection of the user's own once more
export const configureAgain =
  (id: string): Submit =>
  async (answers) => {
    const { data } = await fetchClient.POST(
      '/api/me/connections/{id}/configure',
      { params: { path: { id } }, body: { answers } },
    );
    return data!;
  };
