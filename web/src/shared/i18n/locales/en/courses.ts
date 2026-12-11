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
  place: {
    action: 'Show inside a course…',
    title: 'Show “{{name}}” inside a course',
    description:
      "It shows inside that course for you alone, after the course's own sources, and you can remove it there again. Nobody else sees the change.",
    label: 'Course',
    placeholder: 'Find a course by name',
    loading: 'Finding your courses…',
    nothing: 'No course by that name',
    none: "There's no other course you read to show it in.",
    suggested: 'Suggested',
    all: 'Other courses',
    shared_one: '{{count}} shared file',
    shared_few: '{{count}} shared files',
    shared_other: '{{count}} shared files',
    year: {
      label: 'Academic year',
      description: 'Only for that year. Leave it empty for every year.',
      placeholder: '2026 for 2026/27',
      invalid: 'Enter a year from 1901 to 2999, like 2026 for 2026/27.',
    },
    save: 'Show in course',
    done: 'Shown inside {{course}}.',
    removed: {
      course: "Removed from {{course}}. It's a course of its own again.",
      folder: 'Removed from {{course}}. The folder stays in My files.',
      overridden:
        'Your placement is removed. It stays in {{course}}, where an admin put it.',
    },
    error: {
      notReadable:
        'That course is no longer one you read. Reload the page, then try again.',
      adminLinked:
        'An admin has put this course in one of their courses, and there it stays.',
      intoItself:
        "A course can't go inside itself, or inside a course that is inside it.",
      tooDeep:
        'Courses go at most 8 deep inside each other. Choose a course further up.',
      rateLimited:
        'Too many changes in a short time. Wait a minute, then try again.',
      offline: 'You seem to be offline. Check your connection, then try again.',
      other: 'Something went wrong. Try again.',
    },
  },
  sources: {
    aria: 'Sources',
    withYear: '{{name}} ({{year}})',
    placed: {
      byYou: 'Added by you',
      remove: 'Remove from this course',
      removeAria: 'Remove {{name}} from this course',
      forget: 'Remove my placement',
      forgetAria: 'Remove my placement of {{name}}',
      overridden: 'An admin placed this course here, not where you put it.',
    },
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
