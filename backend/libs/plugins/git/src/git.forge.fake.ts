import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';

// Loaded into git's process by its spec (`--import`): gitlab.com answers
// with the files "refs" and "pack" of the directory in `?dir=`, never with one
// that isn't there, and what the process is goes to `process` beside them.
const dir = new URL(import.meta.url).searchParams.get('dir')!;
const CLONE = 'https://gitlab.com/ana/os.git';

writeFileSync(
  join(dir, 'process'),
  JSON.stringify({ pid: process.pid, env: Object.keys(process.env) }),
);

const answer = (file: string) => () => {
  writeFileSync(join(dir, `${file}-asked`), '');
  return existsSync(join(dir, file))
    ? new HttpResponse(readFileSync(join(dir, file)))
    : new Promise<never>(() => {});
};

setupServer(
  http.get(`${CLONE}/info/refs`, answer('refs')),
  http.post(`${CLONE}/git-upload-pack`, answer('pack')),
).listen();
