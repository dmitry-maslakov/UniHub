import type { ManifestJson } from '@app/plugin-sdk';

// What the hub shows of the connector, and asks of whoever connects: a
// Canvas account is a school's site and a token the person made there. The
// hub starts the runs (every RUN_EVERY_MINUTES), and a course is the top
// thing. The same site and token of two people are two connections, one
// each: a connection is of the person Canvas says the token is of.
export const CANVAS_MANIFEST = {
  connector: 'canvas',
  title: 'Canvas',
  description: 'Courses, pages, announcements, assignments and files.',
  kinds: [
    {
      id: 'account',
      title: 'Canvas account',
      description:
        'Reads the courses your token sees. Make the token in Canvas: Account, Settings, New access token.',
      multiple: true,
      owners: ['OWNER_KIND_USER'],
      fields: [
        {
          key: 'site',
          label: 'Canvas address',
          description: 'https://canvas.example.edu',
          type: 'FIELD_TYPE_URL',
          required: true,
        },
        {
          key: 'token',
          label: 'Access token',
          type: 'FIELD_TYPE_TEXT',
          secret: true,
          required: true,
        },
      ],
    },
  ],
  initiator: 'RUN_INITIATOR_HUB',
  delivery: 'DELIVERY_PUSH',
  topType: 'course',
} satisfies ManifestJson;
