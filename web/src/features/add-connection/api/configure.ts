import { fetchClient, type Schemas } from '@/shared/api';
import type { Answers } from '../lib/answers';

// One step of a form, answered: all the answers so far, the earlier steps'
// too. What comes back is the next form, or the connection once settled.
export type Submit = (
  step: string | undefined,
  answers: Answers,
) => Promise<Schemas['ConfigureResponse']>;

// a connection of the user's own
export const configureOwn =
  (connector: string, kind: string): Submit =>
  async (step, answers) => {
    const { data } = await fetchClient.POST('/api/me/connections/configure', {
      body: { connector, kind, step, answers },
    });
    return data!;
  };

// a connection of the user's own, or a group's an admin keeps, once more
export const configureAgain =
  (id: string): Submit =>
  async (step, answers) => {
    const { data } = await fetchClient.POST(
      '/api/me/connections/{id}/configure',
      { params: { path: { id } }, body: { step, answers } },
    );
    return data!;
  };

// a connection for a group, by an admin
export const configureForGroup =
  (group: string, connector: string, kind: string): Submit =>
  async (step, answers) => {
    const { data } = await fetchClient.POST(
      '/api/admin/connections/configure',
      { body: { group, connector, kind, step, answers } },
    );
    return data!;
  };
