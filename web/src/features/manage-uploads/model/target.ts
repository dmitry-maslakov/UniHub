// A folder or a file of the user's uploads, as an action names it:
// `parentId` null for a top folder, which `shownIn` a course or not
export interface UploadTarget {
  id: string;
  name: string;
  kind: 'folder' | 'file';
  parentId: string | null;
  shownIn?: { slug: string; name: string } | null;
}
