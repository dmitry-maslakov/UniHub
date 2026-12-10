// the module alone, not the segment's index: a worker takes none of the
// page's i18n
import { sha256Hex } from '@/shared/lib/sha256';

// A file's sha256 off the page's thread: the file in, its progress (bytes
// read) and then its hash or why it couldn't be read out. One file per
// worker; stopping it is terminating it
self.onmessage = async ({ data }: MessageEvent<Blob>) => {
  try {
    const hash = await sha256Hex(data, (read) => postMessage({ read }));
    postMessage({ hash });
  } catch (error) {
    postMessage({ failed: error instanceof Error ? error.name : 'Error' });
  }
};
