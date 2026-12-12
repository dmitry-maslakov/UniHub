export default {
  title: 'Connect AI',
  description:
    'Let an AI app read your courses as you: read-only, and you can cut it off here at any time.',
  address: {
    title: 'Your UniHub address for AI apps',
    description:
      'Give an AI app exactly this address. It sends you here to sign in and allow it.',
    label: 'MCP address',
  },
  guides: {
    title: 'Add UniHub to an app',
    description: 'Pick your app. Each takes a minute.',
    claude: {
      tab: 'Claude',
      step1:
        'In Claude (claude.ai or the desktop app), open Settings, then Connectors, and add a custom connector.',
      step2: 'Paste the address above as its URL.',
      step3:
        "Under its advanced settings, choose “Use Claude's published identity”. “Register automatically” doesn't work with UniHub.",
      step4: 'Connect, sign in to UniHub if asked, and allow access.',
    },
    chatgpt: {
      tab: 'ChatGPT',
      step1:
        "In ChatGPT's settings, under apps and connectors, turn on developer mode and create a connector.",
      step2: 'Paste the address above, and keep the OAuth sign-in it offers.',
      step3: 'Sign in to UniHub when it asks, and allow access.',
    },
    claudeCode: {
      tab: 'Claude Code',
      step1: 'Run this in a terminal:',
      label: 'Command',
      step2: 'Then, in Claude Code, run /mcp, pick unihub and sign in.',
    },
  },
  apps: {
    title: 'Connected apps',
    description:
      "AI apps you allowed to read your courses. Revoking one cuts it off: it can't renew its access, and what it holds ends within the hour.",
    aria: 'Connected apps',
    loading: 'Loading your connected apps',
    connected: 'Connected {{date}}',
    empty: {
      title: 'No apps connected',
      body: 'Add UniHub to an app above, and it shows up here.',
    },
    revoke: {
      action: 'Revoke',
      aria: 'Revoke {{name}}',
      confirm: {
        title: 'Revoke {{name}}?',
        body: 'It can no longer read your courses. To use it again, connect it again.',
        action: 'Revoke access',
      },
      failed: "Couldn't revoke the app. Try again.",
    },
    notify: {
      revoked: '{{name}} is disconnected.',
    },
  },
};
