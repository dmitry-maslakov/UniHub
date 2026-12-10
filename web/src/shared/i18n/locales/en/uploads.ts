export default {
  title: 'My files',
  description:
    'Files you upload yourself, in folders of your own. Only you read them, and your AI apps through you. Show a folder in a course to keep it beside that course.',
  capped:
    'Not all your files are shown: a course holds more than 2,000 of them.',
  loading: 'Loading your files',
  aria: {
    top: 'Your folders',
    contents: 'In {{name}}',
  },
  crumbs: {
    aria: 'Where you are',
    root: 'My files',
  },
  usage: {
    label: 'Space used',
    bytes: '{{used}} of {{max}}',
    items_one: '{{count}} of {{max}} files and folders',
    items_few: '{{count}} of {{max}} files and folders',
    items_other: '{{count}} of {{max}} files and folders',
  },
  empty: {
    title: 'No files yet',
    body: 'Drop files below and they go into a folder named My files, or make a folder of your own first.',
  },
  emptyFolder: {
    title: 'This folder is empty',
    body: 'Drop files below to upload them here, or make a folder in it.',
  },
  gone: {
    title: 'No such folder',
    description: 'It may have been moved or deleted.',
    back: 'Back to My files',
  },
  folder: {
    count_one: '{{count}} file',
    count_few: '{{count}} files',
    count_other: '{{count}} files',
    shownIn: 'Shown in {{course}}',
  },
  zone: {
    title: 'Drop files here, or choose them',
    intoDefault: 'They go into the folder My files.',
    into: 'They go into {{folder}}.',
  },
  upload: {
    aria: 'Uploads',
    hashing: 'Preparing · {{percent}}%',
    sending: 'Uploading · {{percent}}%',
    retry: 'Retry',
    retryAria: 'Retry uploading {{name}}',
    cancel: 'Cancel',
    cancelAria: 'Cancel uploading {{name}}',
    dismiss: 'Dismiss',
    dismissAria: 'Dismiss {{name}}',
    done_one: '{{count}} file uploaded.',
    done_few: '{{count}} files uploaded.',
    done_other: '{{count}} files uploaded.',
  },
  newFolder: {
    action: 'New folder',
    title: 'New folder',
    titleIn: 'New folder in {{folder}}',
    label: 'Name',
    save: 'Create folder',
    done: 'Folder created.',
  },
  name: {
    required: 'Enter a name',
  },
  actions: {
    aria: 'Actions for {{name}}',
    rename: 'Rename',
    move: 'Move',
    showIn: 'Show in a course',
    takeOut: 'Remove from {{course}}',
    delete: 'Delete',
  },
  rename: {
    title: 'Rename “{{name}}”',
    label: 'Name',
    save: 'Rename',
    done: 'Renamed.',
  },
  move: {
    title: 'Move “{{name}}”',
    label: 'Folder',
    placeholder: 'Choose a folder',
    top: 'Top level',
    save: 'Move',
    done: 'Moved.',
    none: 'There is no other folder to move it into. Make one first.',
  },
  show: {
    title: 'Show “{{name}}” in a course',
    description:
      "It shows in that course for you alone, beside the course's own material, and stays in My files.",
    label: 'Course',
    placeholder: 'Choose a course',
    save: 'Show in course',
    done: 'Shown in {{course}}.',
    none: 'None of your courses is one an admin made, so there is no course to show it in.',
  },
  takeOut: {
    done: 'Removed from {{course}}. The folder stays in My files.',
  },
  remove: {
    folderTitle: 'Delete “{{name}}” and all in it?',
    fileTitle: 'Delete “{{name}}”?',
    folderBody:
      "The files and folders in it are deleted too. This can't be undone.",
    fileBody: "This can't be undone.",
    action: 'Delete',
    done: 'Deleted.',
  },
  leave: {
    title: 'Leave while files upload?',
    body: 'Uploads still going are cancelled. Files that finished stay.',
    stay: 'Stay',
    go: 'Leave and cancel',
  },
  course: {
    title: 'My files in this course',
    description:
      'Folders of yours shown in this course, to you alone. Files you upload here go into one of them.',
    aria: 'Your folders in this course',
    upload: 'Upload here',
    takeOut: 'Remove from course',
    takeOutAria: 'Remove {{name}} from this course',
    empty: 'None yet. Upload here, or show a folder from My files.',
  },
  error: {
    tooLarge: 'The file is larger than UniHub takes.',
    quota:
      'There is no room left for it. Delete some of your files, then try again.',
    tooManyUnfinished:
      'Too many of your uploads are unfinished. Wait for some to end, then try again.',
    busy: 'Another change of yours is still being saved. Try again in a moment.',
    rateLimited:
      'Too many changes in a short time. Wait a minute, then try again.',
    noFolder: 'That folder is gone. Reload the page, then try again.',
    changed: 'The file changed while it was uploading. Upload it again.',
    invalidName: 'Use a name of 1 to 255 characters, without / or \\.',
    tooDeep: 'Folders go at most 32 deep.',
    intoItself: "A folder can't go into itself or a folder in it.",
    notAFolder: 'Only a folder can hold files.',
    notReadable: "You don't read that course.",
    unreadable:
      "The file couldn't be read. It may have been moved or changed; choose it again.",
    offline: 'You seem to be offline. Check your connection, then try again.',
    other: 'Something went wrong. Try again.',
  },
};
