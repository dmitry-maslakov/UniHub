import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';

// how much of a file is read at once: a big file is never in memory whole
const CHUNK = 4 * 1024 * 1024;

// A file's sha256 as hex, read a chunk at a time (Web Crypto's digest
// needs the whole of it in one buffer); `onProgress` hears the bytes read,
// and `signal` stops it between chunks. Plain JavaScript, so the app's CSP
// needs no WebAssembly
export async function sha256Hex(
  blob: Blob,
  onProgress?: (read: number) => void,
  signal?: AbortSignal,
): Promise<string> {
  const hash = sha256.create();
  for (let at = 0; at < blob.size; at += CHUNK) {
    signal?.throwIfAborted();
    const chunk = await blob.slice(at, at + CHUNK).arrayBuffer();
    hash.update(new Uint8Array(chunk));
    onProgress?.(Math.min(at + CHUNK, blob.size));
  }
  signal?.throwIfAborted();
  return bytesToHex(hash.digest());
}
