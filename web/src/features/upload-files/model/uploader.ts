import Uppy from '@uppy/core';
import Tus, { type TusBody } from '@uppy/tus';
import { refusalCode } from '../lib/refusal';

// what an upload says of its file besides its name and type: its folder
// (none for the default one) and its sha256, which the hub checks
export type UploadMeta = {
  parent?: string;
  sha256?: string;
  // the folder and the name, so the same file may go to two folders
  relativePath?: string;
};

export type Uploader = Uppy<UploadMeta, TusBody>;

// what is sent of a file's meta: Uppy sends a field the file lacks as
// "undefined", so a file for the default folder leaves `parent` out
export const metaFieldsOf = (parent: string | undefined) =>
  parent ? ['name', 'type', 'parent', 'sha256'] : ['name', 'type', 'sha256'];

// tus' route of the user's uploads (README, Uploads)
const ENDPOINT = '/api/me/uploads';

// An Uppy of the user's uploads, over tus (README, Uploads): a file comes
// to it hashed (useUploads), its sha256 sent with its name, type and
// folder, then sent in parts, each resumable, retried when the network
// fails but not when the hub refused it for a reason (`code`), which
// another try would only meet again. A few at once: the hub takes a
// user's writes one at a time, and at most so many unfinished.
export function createUploader(): Uploader {
  const uppy: Uploader = new Uppy<UploadMeta, TusBody>({ autoProceed: true });
  uppy.use(Tus, {
    endpoint: `${window.location.origin}${ENDPOINT}`,
    limit: 3,
    // a proxy in the way may take no more in one request
    chunkSize: 50 * 1024 * 1024,
    retryDelays: [0, 1000, 3000, 5000, 10000],
    // each file's own (metaFieldsOf), set as it's added
    allowedMetaFields: metaFieldsOf(undefined),
    removeFingerprintOnSuccess: true,
    onShouldRetry: (error, _attempt, _options, next) =>
      refusalCode(error.originalResponse?.getBody()) === undefined &&
      next(error),
  });
  return uppy;
}
