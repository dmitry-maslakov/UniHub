export default {
  schoolEmailHint: {
    title: 'Studying at {{groups}}?',
    body: "Confirm your school email, an address ending in {{domains}}, to see your faculty's materials.",
    action: 'Add it on your account',
    dismiss: 'Hide this tip',
  },
  list: {
    title: 'My courses',
    description:
      'The courses you keep here, and under them those you keep in search only or in the background. Wherever you keep a course, you can open it, search everywhere finds it, and your AI apps read it.',
    descriptionEmpty:
      'Nothing to read yet. Connect a source, and its courses show up here.',
    aria: 'Your courses',
    noSource: 'No source yet',
    loading: 'Loading your courses',
    empty: {
      title: 'No courses yet',
      body: 'Connect a source under Sources, and its courses show up here. An admin can also give you a course.',
      action: 'Connect a source',
    },
    noneMain: {
      title: 'Nothing on My courses yet',
      background_one:
        "{{count}} course you read is in the background, as your groups' courses are at first. Move the ones you follow here.",
      background_few:
        "{{count}} courses you read are in the background, as your groups' courses are at first. Move the ones you follow here.",
      background_other:
        "{{count}} courses you read are in the background, as your groups' courses are at first. Move the ones you follow here.",
      search_one:
        '{{count}} course you read is in search only. Move the ones you follow here.',
      search_few:
        '{{count}} courses you read are in search only. Move the ones you follow here.',
      search_other:
        '{{count}} courses you read are in search only. Move the ones you follow here.',
      show: {
        background: 'Show the courses in the background',
        search: 'Show the courses in search only',
      },
    },
    runs: {
      title: 'Your sources',
    },
    firstRun: {
      title: 'Reading your {{label}} for the first time',
      body: 'Your courses show up here in a few minutes. You can leave this page open.',
    },
  },
  sections: {
    search: {
      title: 'In search only ({{n}})',
      description:
        'Not listed above, but a search covers them as it does the courses on My courses.',
      aria: 'Courses in search only',
    },
    background: {
      title: 'In the background ({{n}})',
      description:
        'Out of the way: a search covers them only when you search everywhere. You can still open them, and your AI apps read them.',
      aria: 'Courses in the background',
    },
  },
  mode: {
    title: 'Where to keep this course',
    action: 'Move',
    rowAria: 'Move {{name}} (now: {{mode}})',
    pageAria: '{{mode}}: where to keep {{name}}',
    default: 'Default',
    reset: 'Back to the default: {{mode}}',
    failed: "Couldn't move the course. Try again.",
    main: {
      label: 'On My courses',
      hint: 'Listed on My courses, and searched',
    },
    search: {
      label: 'In search only',
      hint: 'Not listed, but searched',
    },
    background: {
      label: 'In the background',
      hint: 'Searched only when you search everywhere',
    },
    moved: {
      main: 'Now on My courses',
      search: 'Now in search only',
      background: 'Now in the background',
      reset: 'Back to its default',
    },
  },
  course: {
    head: 'Course',
    notFound: {
      title: 'Course not found',
      description: "It may have been removed, or it isn't one of yours.",
      back: 'Back to My courses',
    },
    processing: {
      text_one: 'Still reading this course: {{done}} of {{count}} file ready',
      text_few: 'Still reading this course: {{done}} of {{count}} files ready',
      text_other:
        'Still reading this course: {{done}} of {{count}} files ready',
      pictures_one:
        'Text is ready; pictures are read in the background: {{done}} of {{count}} file done',
      pictures_few:
        'Text is ready; pictures are read in the background: {{done}} of {{count}} files done',
      pictures_other:
        'Text is ready; pictures are read in the background: {{done}} of {{count}} files done',
    },
    tabs: {
      files: 'Files',
      filesCount: 'Files ({{count}})',
      posts: 'Posts',
    },
    search: {
      label: 'Search in this course',
      placeholder: 'Search its files and posts',
    },
  },
  sources: {
    aria: 'Sources',
    withYear: '{{name}} ({{year}})',
    via: {
      own: 'through your connection',
      group: 'through one of your groups',
      granted: 'given to you by an admin',
      admin: 'as an admin',
    },
  },
  posts: {
    aria: 'Posts',
    loading: 'Loading posts',
    empty: {
      title: 'No posts yet',
      body: "Posts from this course's portals show up here once UniHub reads them.",
    },
    more: 'Show more posts',
  },
  files: {
    aria: 'Files by folder',
    count_one: '{{count}} file',
    count_few: '{{count}} files',
    count_other: '{{count}} files',
    capped: 'Showing the first 2,000. Search finds the rest.',
    folderCount_one: '{{count}} file',
    folderCount_few: '{{count}} files',
    folderCount_other: '{{count}} files',
    loading: 'Loading files',
    empty: {
      title: 'No files yet',
      body: "Files from this course's portals show up here once UniHub reads them.",
    },
    view: {
      label: 'Show files',
      folders: 'By folder',
      newest: 'Newest first',
    },
    newest: {
      aria: 'Files, newest first',
    },
  },
};
