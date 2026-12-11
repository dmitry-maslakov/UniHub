export default {
  title: 'Search',
  description:
    'Find a word in the posts and files of the courses on My courses and in search only, including the text inside slides, documents and archives.',
  field: {
    aria: 'Search your courses',
    placeholder: 'A word, a phrase or a function name',
    tooShort: 'Type at least 2 characters to search',
  },
  action: 'Search',
  searching: 'Searching',
  results: {
    aria: 'Results',
  },
  empty: {
    title: 'Nothing matches “{{q}}”',
    body: 'Try other words, or fewer.',
    bodyFiltered: 'Try other words, or remove the filters.',
  },
  error: {
    rateLimited:
      'Slow down: search allows 20 searches a minute. Wait a moment, then search again.',
    unavailable:
      'Search is unavailable right now. Try again in a little while.',
    other: "Couldn't search just now. Try again.",
  },
  result: {
    inArchive: 'In {{archive}}',
    nameMatch: 'Name matches',
  },
  type: {
    aria: 'What to search',
    all: 'All',
    files: 'Files',
    posts: 'Posts',
  },
  everything: {
    label: 'Search everywhere, including courses in the background',
    left_one: '{{count}} course in the background was left out.',
    left_few: '{{count}} courses in the background were left out.',
    left_other: '{{count}} courses in the background were left out.',
    action: 'Search everywhere',
  },
  scope: {
    course: 'In {{name}}',
    remove: 'Search all courses',
  },
};
