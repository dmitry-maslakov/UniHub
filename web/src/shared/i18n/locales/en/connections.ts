export default {
  title: 'Connections',
  description:
    'Where UniHub reads your courses from. Connect your own account of a source and UniHub reads what you see there; shared sources your school set up are under Subscriptions.',
  list: { aria: 'Your connections' },
  loading: 'Loading your connections',
  empty: {
    title: 'No connections yet',
    body: 'Connect an account below, and your courses show up in a few minutes.',
  },
  status: {
    rejected: 'Needs connecting again',
    disabled: 'Turned off',
  },
  expires: 'Credential works until {{date}}',
  kindOf: '{{connector}}, {{kind}}',
  add: {
    title: 'Connect a source',
    description: 'Pick what to connect. The form comes from the source itself.',
    aria: 'Sources you can connect',
    loading: 'Loading the sources you can connect',
    empty: {
      title: 'Nothing to connect',
      body: 'This UniHub has no source you may connect an account of.',
    },
    action: 'Connect {{kind}}',
    actionAria: 'Connect {{kind}} of {{connector}}',
    personal:
      'Run by someone else: what it reads is its own and goes to nobody else.',
    haveOne: 'You have this one connected already.',
    dialog: 'Connect {{connector}}: {{kind}}',
  },
  action: {
    connect: 'Connect',
    continue: 'Continue',
    reconnect: 'Connect again',
    reconnectAria: 'Connect {{label}} again',
    sync: 'Read now',
    syncAria: 'Read {{label}} now',
    remove: 'Remove',
    removeAria: 'Remove {{label}}',
  },
  reconnect: {
    dialog: 'Connect {{label}} again',
    gone: 'This source is not available any more, so it cannot be connected again.',
  },
  remove: {
    confirm: {
      title: 'Remove {{label}}?',
      body: 'Its credential is forgotten, and what UniHub read through it is gone from your courses.',
      action: 'Remove',
    },
  },
  field: {
    required: 'This is needed',
    number: 'Enter a number',
  },
  freshSession:
    'Sign in again to connect an account: this needs a recent sign-in.',
  notify: {
    connected: 'Connected',
    removed: 'Removed',
    syncAsked: 'Reading it soon',
    failed: "Couldn't do that. Try again.",
  },
  error: {
    bad: 'UniHub could not take those answers. Check them and try again.',
    gone: 'This source is not available. It may have been taken away.',
    accountConnected: 'This account is connected already, as another kind.',
    onePerOwner:
      'You have one of these connected already; connect that one again instead.',
    refused: 'The source refused those answers.',
    tooMany: 'Too many tries in a short time. Wait a minute, then try again.',
    unavailable:
      'The source could not be reached. Try again in a little while.',
    other: 'Something went wrong. Try again.',
  },
  subscriptions: {
    title: 'Subscriptions',
    description:
      'Sources your school keeps for everyone in your groups. You read them whether you subscribe or not; subscribing makes a search cover them by default.',
    aria: 'Sources of your groups',
    loading: 'Loading the sources of your groups',
    empty: {
      title: 'Nothing to subscribe to',
      body: 'None of your groups has a source yet.',
    },
    switchAria: 'Search {{label}} by default',
    subscribed: 'In your searches',
    notSubscribed: 'Not in your searches by default',
    failed: "Couldn't change that. Try again.",
  },
};
