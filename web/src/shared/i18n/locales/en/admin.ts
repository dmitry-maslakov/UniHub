export default {
  title: 'Admin',
  description: 'The users and the courses of this hub.',
  tabs: {
    users: 'Users',
    courses: 'Courses',
    groups: 'Groups',
    connections: 'Connections',
  },
  users: {
    search: {
      aria: 'Search users',
      placeholder: 'Search by email, or by name as written',
    },
    count_one: '{{count}} user',
    count_few: '{{count}} users',
    count_other: '{{count}} users',
    aria: 'Users',
    empty: {
      title: 'No user matches “{{q}}”',
      body: 'Try the email, or the name as the user wrote it.',
      page: {
        title: 'No users on this page',
        action: 'Back to the first page',
      },
    },
    badge: {
      admin: 'Admin',
      banned: 'Banned',
      you: 'You',
    },
    unconfirmed: 'Email not confirmed',
    bannedUntil: 'Banned until {{date}}',
    joined: 'Joined {{date}}',
    actions: {
      aria: 'Actions for {{name}}',
      makeAdmin: 'Make admin',
      removeAdmin: 'Remove admin',
      ban: 'Ban…',
      unban: 'Unban',
    },
    makeAdmin: {
      confirm: {
        title: 'Make {{name}} an admin?',
        body: 'Admins read every shared course and manage users and courses.',
        action: 'Make admin',
      },
    },
    removeAdmin: {
      confirm: {
        title: 'Remove {{name}} as admin?',
        body: 'They keep their account and read only the courses granted to them.',
        action: 'Remove admin',
      },
    },
    ban: {
      title: 'Ban {{name}}?',
      body: 'A banned user is signed out and reads nothing, by any key or app, until unbanned.',
      duration: {
        label: 'For how long',
        day: 'One day',
        week: 'One week',
        month: '30 days',
        forever: 'Until unbanned',
      },
      reason: {
        label: 'Reason',
        help: 'Only admins see it.',
      },
      action: 'Ban',
    },
    notify: {
      madeAdmin: '{{name}} is an admin now.',
      removedAdmin: '{{name}} is no longer an admin.',
      banned: '{{name}} is banned.',
      unbanned: '{{name}} is unbanned.',
    },
    failed: "That didn't go through. Try again.",
  },
  processing: {
    title: 'Processing',
    description:
      'What the background readers have to do: texts, pictures (the models) and the search index.',
    aria: 'Background queues',
    queue: 'Queue',
    waiting: 'Waiting',
    active: 'Active',
    failed: 'Failed',
  },
  courses: {
    new: {
      title: 'New course',
      description:
        'A course gathers portal courses under one name and address.',
      name: {
        label: 'Name',
        required: 'Name the course',
      },
      slug: {
        label: 'Address',
        help: 'Lower-case letters, digits and dashes.',
        invalid: 'Use lower-case letters, digits and single dashes',
        taken: 'Another course has this address',
      },
      action: 'Create course',
    },
    list: {
      title: 'Courses',
      aria: 'Courses',
      links_one: '{{count}} portal course',
      links_few: '{{count}} portal courses',
      links_other: '{{count}} portal courses',
      readers_one: '{{count}} reader',
      readers_few: '{{count}} readers',
      readers_other: '{{count}} readers',
      empty: {
        title: 'No courses yet',
        body: 'Create one above, then link portal courses to it.',
      },
    },
  },
  course: {
    back: 'All courses',
    notFound: {
      title: 'Course not found',
      description: 'No course has this id.',
    },
    links: {
      title: 'Source courses',
      description:
        "What this course gathers: the courses and wikis of the groups' connections, read here by everyone who reads the course.",
      aria: 'Linked source courses',
      year: '{{from}}/{{to}}',
      anyYear: 'Every year',
      empty: {
        title: 'Nothing linked yet',
        body: 'Link a source course below.',
      },
      unlink: {
        action: 'Unlink',
        aria: 'Unlink {{name}}',
        confirm: {
          title: 'Unlink {{name}}?',
          body: 'It stops showing in this course. Nothing is deleted.',
          action: 'Unlink',
        },
      },
      form: {
        label: 'Source course',
        placeholder: 'Search by title',
        option: {
          plain: '{{name}} · {{source}}',
          elsewhere: '{{name}} · {{source}} (in {{course}})',
        },
        nothing: 'No source course by that title',
        year: {
          label: 'Academic year',
          placeholder: '2026 for 2026/27',
          invalid: 'Enter a year from 1901 to 2999, like 2026 for 2026/27.',
        },
        action: 'Link',
        moves: 'A source course linked to another course moves here.',
      },
    },
    readers: {
      title: 'Readers',
      description: 'Users who read this course besides admins.',
      empty: {
        title: 'No one yet',
        body: 'Give a user access below.',
      },
      remove: {
        action: 'Remove',
        aria: 'Remove access for {{name}}',
        confirm: {
          title: "Remove {{name}}'s access?",
          body: 'They stop reading this course, unless their own accounts see it.',
          action: 'Remove access',
        },
      },
      form: {
        label: 'User',
        placeholder: 'Search by email or name',
        nothing: 'No user with that email or name',
        action: 'Give access',
      },
    },
    notify: {
      linked: 'Linked.',
      unlinked: 'Unlinked.',
      granted: '{{name}} can read this course now.',
      revoked: "{{name}}'s access is removed.",
    },
    failed: "That didn't go through. Try again.",
  },
  groups: {
    back: 'All groups',
    failed: "Couldn't do that. Try again.",
    notFound: {
      title: 'No such group',
      description: 'No group has this id.',
    },
    new: {
      title: 'New group',
      description:
        'A group reads the connections made for it. Its members are put there by hand, or taken by the email domains below.',
      action: 'Create group',
    },
    form: {
      name: { label: 'Name', required: 'Give the group a name.' },
      slug: {
        label: 'Address',
        help: 'Lower case words joined by dashes. It cannot be changed.',
        invalid: 'Use lower case words joined by dashes, like ftn-staff.',
        taken: 'Another group has this address.',
      },
      domains: {
        label: 'Email domains',
        help: 'A verified email on one of these domains, exactly, makes a user a member. Separate them with commas.',
      },
      save: 'Save',
    },
    list: {
      title: 'Groups',
      aria: 'Groups',
      noDomains: 'No email domains',
      empty: {
        title: 'No groups yet',
        body: 'Make one above.',
      },
    },
    edit: { title: 'Name and domains' },
    notify: {
      saved: 'Saved',
      added: '{{name}} is in the group',
      removed: '{{name}} is out of the group',
      deleted: 'The group is gone',
    },
    members: {
      title: 'Members',
      description:
        'Those put here by hand, and those the email domains take; the second are not removed here.',
      byRule: 'By email domain',
      empty: {
        title: 'No members',
        body: 'Add a user below, or set an email domain.',
      },
      remove: {
        action: 'Remove',
        aria: 'Remove {{name}} from the group',
        confirm: {
          title: 'Remove {{name}} from the group?',
          body: 'They stop reading what the group reads, unless an email domain takes them.',
          action: 'Remove',
        },
      },
      form: {
        label: 'User',
        placeholder: 'Search by email or name',
        nothing: 'No user with that email or name',
        action: 'Add',
      },
    },
    delete: {
      title: 'Delete the group',
      description:
        'The group and its members are gone; its connections stay, read by no one.',
      action: 'Delete group',
      confirm: {
        title: 'Delete {{name}}?',
        body: 'Its members stop reading what only the group gave them. This cannot be undone.',
        action: 'Delete',
      },
    },
  },
  connections: {
    freshSession:
      'Sign in again to connect a source: this needs a recent sign-in.',
    failed: "Couldn't do that. Try again.",
    list: {
      title: "Groups' connections",
      description:
        'What admins connect for a group: its members read it; its courses start in the background for each member until they move them to My courses or to search.',
      aria: "Groups' connections",
      forGroup: 'For {{group}}',
      empty: {
        title: 'No connections for groups yet',
        body: 'Connect a source for a group below.',
      },
    },
    add: {
      title: 'Connect for a group',
      description:
        'Choose the group, the source and the kind; the form comes from the source.',
      group: 'Group',
      connector: 'Source',
      kind: 'Kind',
      noGroups: 'No groups yet',
      noConnectors: 'No source connects for a group',
      action: 'Connect…',
      dialog: 'Connect {{connector}}: {{kind}} for {{group}}',
    },
    connectors: {
      title: 'Connectors',
      description:
        'The sources the hub reads through. A connector run by an operator opens the hub with a key.',
      aria: 'Connectors',
      notDescribed: 'Not described yet',
      empty: {
        title: 'No connectors',
        body: 'Register one below.',
      },
      transport: {
        builtin: 'Built in',
        grpc: 'gRPC',
        http: 'HTTP',
      },
      trust: {
        trusted: "Trusted: its items are the hub's",
        personal: "Someone else's code: its items are its own",
      },
    },
    keys: {
      title: 'Keys of {{connector}}',
      description:
        'A key is shown once, as it is issued; the hub keeps only its hash.',
      aria: 'Keys of {{connector}}',
      empty: 'No keys yet.',
      issuedOn: 'Issued {{date}}',
      revokedOn: 'Revoked {{date}}',
      active: 'Opens the hub',
      issue: 'Issue a key for {{connector}}',
      freshSession:
        'Sign in again to issue a key: this needs a recent sign-in.',
      created: {
        title: 'Copy the key now',
        body: 'It is shown only this once. Put it in the connector, then close this.',
        label: 'Key',
      },
      notify: { revoked: 'Revoked' },
      revoke: {
        action: 'Revoke',
        aria: 'Revoke a key of {{connector}}',
        confirm: {
          title: 'Revoke this key?',
          body: 'It opens nothing any more; the connector using it stops until given another.',
          action: 'Revoke',
        },
      },
    },
    register: {
      title: 'Register a connector',
      id: {
        label: 'Name',
        help: 'The name the connector describes itself by.',
        invalid: 'Lower case letters, digits, - and _, starting with a letter.',
        taken: 'A connector of that name is there.',
      },
      transport: 'Reached over',
      url: {
        label: 'Address',
        help: 'Where the hub calls it; none for one that only pulls.',
        invalid: 'Enter an address starting with http:// or https://',
      },
      action: 'Register',
      notify: 'Registered',
    },
  },
};
