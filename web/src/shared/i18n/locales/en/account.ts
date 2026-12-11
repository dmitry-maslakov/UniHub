export default {
  title: 'Account',
  profile: {
    title: 'Profile',
    name: {
      label: 'Name',
      required: 'Enter your name',
      tooLong: 'Use at most 100 characters',
    },
    save: 'Save name',
    email: "Your email is {{email}}. It can't be changed here.",
    notify: {
      saved: 'Name saved.',
    },
    failed: "Couldn't save your name. Try again.",
  },
  password: {
    title: 'Password',
    description:
      'Changing it signs out your other devices, revokes your API keys and disconnects your AI apps.',
    none: "You sign in with Google, so there's no password here to change.",
    current: {
      label: 'Current password',
      required: 'Enter your current password',
    },
    next: {
      label: 'New password',
      help: 'At least 8 characters.',
    },
    confirm: {
      label: 'New password again',
    },
    action: 'Change password',
    notify: {
      changed: 'Password changed. This device stays signed in.',
    },
    failed: "Couldn't change your password. Try again.",
  },
  sessions: {
    title: 'Signed-in devices',
    description: 'Every browser and screen signed in to your account.',
    aria: 'Signed-in devices',
    device: '{{browser}} on {{os}}',
    unknownDevice: 'Unknown device',
    thisDevice: 'This device',
    signedIn: 'Signed in {{date}}',
    active: 'Active {{date}}',
    signOut: {
      action: 'Sign out',
      aria: 'Sign out {{device}}',
    },
    others: {
      action: 'Sign out everywhere else',
      confirm: {
        title: 'Sign out everywhere else?',
        body: 'Every other browser and screen is signed out. This one stays.',
        action: 'Sign out others',
      },
      failed: "Couldn't sign out your other devices. Try again.",
    },
    notify: {
      others: 'Signed out everywhere else.',
    },
    failed: "Couldn't sign that device out. Try again.",
  },
  schoolEmail: {
    title: 'School email',
    description:
      "Signed up with a personal address? Add your school email to join your faculty's group and read its materials. It never becomes the address you sign in with.",
    aria: 'Your school emails',
    verified: 'Verified',
    unverified: 'Not verified',
    enterCode: 'Enter code',
    sendAgain: 'Send a new code',
    remove: 'Remove',
    removeAria: 'Remove {{email}}',
    removeFailed: "Couldn't remove that email. Try again.",
    confirm: {
      title: 'Remove {{email}}?',
      body: "You leave the groups it put you in. To add it again, you'll need a new code.",
      action: 'Remove email',
    },
    add: {
      label: 'School email',
      help: "We'll send it a 6-digit code.",
      placeholder: 'name@uni.edu',
      action: 'Send code',
    },
    code: {
      label:
        'Enter the 6-digit code we sent to {{email}}. It holds for 10 minutes.',
      resend: 'Send a new code',
      cancel: 'Cancel',
      sentRecently:
        'We sent a code to this address less than a minute ago. Enter that one.',
    },
    notify: {
      sent: 'A new code is on its way to {{email}}.',
      verified: '{{email}} is verified.',
      removed: '{{email}} is removed.',
    },
    error: {
      EMAIL_TAKEN: 'Another account has verified this email.',
      EMAIL_IS_PRIMARY:
        'This is the email you sign in with: it counts already.',
      EMAIL_ALREADY_ADDED: 'This email is verified already.',
      TOO_MANY_EMAILS: 'You can add up to 5 emails. Remove one first.',
      CODE_SENT_RECENTLY:
        'We sent a code less than a minute ago. Check your inbox, or try again in a minute.',
      CODE_WRONG: "That code isn't right. Check it and try again.",
      CODE_WRONG_LEFT_one: "That code isn't right. {{count}} try left.",
      CODE_WRONG_LEFT_few: "That code isn't right. {{count}} tries left.",
      CODE_WRONG_LEFT_other: "That code isn't right. {{count}} tries left.",
      CODE_WRONG_LAST:
        "That code isn't right, and it was the last try. Send a new code.",
      TOO_MANY_CODES: 'This address got 5 codes today. Try again tomorrow.',
      CODE_EXPIRED:
        'This code expired or was tried too many times. Send a new one.',
      TOO_MANY: 'Too many tries. Wait a minute and try again.',
      FAILED: "Couldn't do that. Check the address and try again.",
    },
  },
  screen: {
    title: 'Another screen',
    description:
      'Signing in on a shared computer or a TV? Scan the QR code it shows with this phone, or enter its code.',
    action: 'Enter a code',
  },
  delete: {
    title: 'Delete your account',
    description:
      'Deletes your account with its API keys, linked portal accounts, picked courses and connected apps, and what only your accounts brought in. Course content others can see stays.',
    open: 'Delete account…',
    confirm: {
      title: 'Delete your account?',
      body: "This can't be undone. You'll be signed out everywhere.",
    },
    password: {
      label: 'Your password',
      required: 'Enter your password',
    },
    keep: 'Keep my account',
    action: 'Delete account',
    freshSession:
      "To delete your account, you need to have signed in within the last day. You'll come straight back here.",
    failed: "Couldn't delete your account. Try again.",
    notify: {
      deleted: 'Your account is deleted.',
    },
  },
};
