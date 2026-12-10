import { sha256Hex } from '@/shared/lib';
import HashWorker from './hash.worker?worker';

// A file's sha256, in a worker of the app's own (the CSP's script-src
// 'self' lets it run) so a big file doesn't hold the page, or on the page
// where there's no Worker (tests); `signal` stops it. Rejects when the
// file can't be read (gone, or changed since it was chosen)
export function hashFile(
  file: Blob,
  onProgress: (read: number) => void,
  signal: AbortSignal,
): Promise<string> {
  if (typeof Worker === 'undefined') return sha256Hex(file, onProgress, signal);
  return new Promise((resolve, reject) => {
    const worker = new HashWorker();
    const stop = () => {
      worker.terminate();
      reject(signal.reason);
    };
    signal.addEventListener('abort', stop, { once: true });
    const done = () => {
      signal.removeEventListener('abort', stop);
      worker.terminate();
    };
    worker.onmessage = ({ data }: MessageEvent) => {
      if ('read' in data) onProgress(data.read);
      else if ('hash' in data) {
        done();
        resolve(data.hash);
      } else {
        done();
        reject(new Error(data.failed));
      }
    };
    worker.onerror = (event) => {
      done();
      reject(new Error(event.message));
    };
    worker.postMessage(file);
  });
}
