import { createFileRoute } from '@tanstack/react-router';
import { MyFilesPage, myFilesSearch } from '@/pages/my-files';
import { i18n, pageHead } from '@/shared/i18n';

export const Route = createFileRoute('/_app/files')({
  validateSearch: myFilesSearch,
  head: pageHead(() => i18n.t('uploads:title')),
  component: MyFilesPage,
});
