import { spawn, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import pLimit from 'p-limit';
import { SourceDownError } from '@app/plugin-sdk';
import type { GitAnswer, GitCall, GitCalls } from './git.child.ts';

// the processor's time a process may take in all
const CPU_SECONDS = 15 * 60;
// what node reserves for itself and hardly touches, counted against the limit
// all the same: room for compiled code, most of it, more on x64
const NODE_MB = process.arch === 'x64' ? 640 : 300;

// A repository past what this hub reads of one: its run fails, saying why,
// and access stays as it was (a source that can't be read now)
export class RepoTooLargeError extends SourceDownError {}

const tooMuch = () =>
  new RepoTooLargeError(
    'the repository takes more memory or time than this hub gives one',
  );

type Result<K extends keyof GitCalls> = Awaited<ReturnType<GitCalls[K]>>;

export interface GitProcessOptions {
  // the process is killed on it
  signal: AbortSignal;
  // what it may allocate beside node's own; and V8's heap in it
  dataMb: number;
  heapMb: number;
  // node's own arguments, for a spec
  execArgv?: readonly string[];
}

// git.child.ts in a process of its own, with a limit on its memory that the
// system holds: isomorphic-git works on whole packs in Buffers, which no
// limit of node's covers. Past a limit or a call's time it dies, and the
// call fails; the hub goes on.
export class GitProcess {
  private readonly child: ChildProcess;
  private readonly died: Promise<never>;
  private readonly exited: Promise<void>;
  private readonly turn = pLimit(1);

  constructor(
    file: URL,
    { signal, dataMb, heapMb, execArgv = [] }: GitProcessOptions,
  ) {
    const limits = [
      'ulimit -c 0',
      `ulimit -t ${CPU_SECONDS}`,
      // macOS takes no limit on data, so there only the heap has one
      ...(process.platform === 'linux'
        ? [
            `ulimit -d ${(NODE_MB + dataMb) * 1024}`,
            // a container out of memory loses this process, not the hub
            '{ echo 1000 > /proc/self/oom_score_adj || :; } 2>/dev/null',
          ]
        : []),
    ];
    const { NODE_EXTRA_CA_CERTS } = process.env;
    this.child = spawn(
      '/bin/sh',
      [
        '-c',
        `${limits.join(' && ')} && exec "$0" "$@"`,
        process.execPath,
        `--max-old-space-size=${heapMb}`,
        ...execArgv,
        fileURLToPath(file),
      ],
      {
        // none of the hub's secrets
        env: { ...(NODE_EXTRA_CA_CERTS && { NODE_EXTRA_CA_CERTS }) },
        stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
        serialization: 'advanced',
        signal,
        killSignal: 'SIGKILL',
      },
    );
    const { promise: died, reject } = Promise.withResolvers<never>();
    const { promise: exited, resolve } = Promise.withResolvers<void>();
    this.child.on('error', (error) => {
      reject(signal.aborted ? signal.reason : error);
      // it never started
      if (this.child.pid === undefined) resolve();
    });
    this.child.once('exit', (code) => {
      reject(
        code === null
          ? tooMuch()
          : new Error(`git's process exited with ${code}`),
      );
      resolve();
    });
    // it may die between two calls
    died.catch(() => {});
    this.died = died;
    this.exited = exited;
  }

  // `name` done in the process, which is killed past `ms`, the call failing
  // with `late`
  call<K extends keyof GitCalls>(
    name: K,
    input: Parameters<GitCalls[K]>[0],
    ms: number,
    late: () => Error = tooMuch,
  ): Promise<Result<K>> {
    return this.turn(async (): Promise<Result<K>> => {
      const answered = Promise.withResolvers<GitAnswer>();
      this.child.once('message', answered.resolve);
      const timer = setTimeout(() => {
        answered.reject(late());
        this.child.kill('SIGKILL');
      }, ms);
      try {
        // one that can't be sent has no process to take it, whose exit says why
        this.child.send(
          { name, input: input as never } satisfies GitCall,
          () => {},
        );
        const answer = await Promise.race([answered.promise, this.died]);
        if ('error' in answer)
          throw Object.assign(new Error(answer.error.message), answer.error);
        return answer.result as Result<K>;
      } finally {
        clearTimeout(timer);
        this.child.off('message', answered.resolve);
      }
    });
  }

  // ended, whatever it was doing, and writing nothing more
  async close() {
    this.child.kill('SIGKILL');
    await this.exited;
  }
}
