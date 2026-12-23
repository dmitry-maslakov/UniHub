import { RouterProvider } from '@tanstack/react-router';
import { followUser } from '@/entities/session';
import { Providers } from './providers';
import { createQueryClient } from './query-client';
import { createAppRouter, followLanguage } from '../router/router';

const queryClient = createQueryClient();
const router = createAppRouter(queryClient);

followLanguage(router);
followUser(queryClient);

export function App() {
  return (
    <Providers queryClient={queryClient}>
      <RouterProvider router={router} />
    </Providers>
  );
}
