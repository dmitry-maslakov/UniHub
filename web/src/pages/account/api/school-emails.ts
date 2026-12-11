import { api, fetchClient } from '@/shared/api';

// the user's school emails, waiting for their code and verified
export const schoolEmailsQuery = () =>
  api.queryOptions('get', '/api/me/emails');

// what a school email's change may change: the list, and the groups the
// user is in (My courses' hint)
export const SCHOOL_EMAILS_CHANGED = ['/api/me/emails', '/api/me/groups'];

// a code mailed to the address, new or again
export const addSchoolEmail = (email: string) =>
  fetchClient.POST('/api/me/emails', { body: { email } });

export const verifySchoolEmail = (email: string, code: string) =>
  fetchClient.POST('/api/me/emails/verify', { body: { email, code } });

export const removeSchoolEmail = (email: string) =>
  fetchClient.DELETE('/api/me/emails/{email}', {
    params: { path: { email } },
  });
