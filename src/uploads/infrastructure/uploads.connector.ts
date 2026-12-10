import { Injectable } from '@nestjs/common';
import { create } from '@bufbuild/protobuf';
import {
  ConfigureResponseSchema,
  parseManifest,
  type ConfigureResponse,
} from '@app/connector-kit';
import {
  BuiltinConnector,
  type InProcessConnector,
} from '../../connections/contracts.js';
import { FOLDER, UPLOADS } from '../domain/tree.js';

const MANIFEST = parseManifest({
  connector: UPLOADS,
  title: 'Your files',
  description: 'Files you upload yourself, in folders of your own',
  kinds: [
    {
      id: 'files',
      title: 'Your files',
      owners: ['OWNER_KIND_USER'],
    },
  ],
  // its user decides when it writes: the hub starts no run of it (runs'
  // hubStarts)
  initiator: 'RUN_INITIATOR_CONNECTOR',
  delivery: 'DELIVERY_PULL',
  topType: FOLDER,
});

// The user's own uploads (README, Uploads), a connector every user
// connects for themselves, their connection made on first use: personal,
// each user's files a space of their own, within the quota of one. The
// hub starts no run of it (its initiator): what its connections hold is
// what their users wrote, each write a run of its own (UserRuns), which no
// sync run confirms (confirms false, which the insurance leaves alone). It asks
// nothing; the account is the user's own, one identity for all, so the
// database keeps one connection per user (OwnConnections).
@BuiltinConnector({ perUser: true, confirms: false })
@Injectable()
export class UploadsConnector implements InProcessConnector {
  describe() {
    return MANIFEST;
  }

  async configure(): Promise<ConfigureResponse> {
    return create(ConfigureResponseSchema, {
      next: {
        case: 'done',
        value: {
          settingsJson: '{}',
          secretsJson: '{}',
          label: 'Your files',
          identity: 'own',
        },
      },
    });
  }
}
