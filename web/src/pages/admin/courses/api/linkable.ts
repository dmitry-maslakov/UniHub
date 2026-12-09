import { keepPreviousData } from '@tanstack/react-query';
import { api } from '@/shared/api';

export const LINKABLE_PAGE = 50;

// the top items (a course, a wiki) of groups' connections whose titles have
// the words, by title: what a course can link
export const linkableQuery = (q: string) =>
  api.queryOptions(
    'get',
    '/api/admin/top-items',
    { params: { query: { limit: LINKABLE_PAGE, ...(q && { q }) } } },
    { placeholderData: keepPreviousData },
  );
