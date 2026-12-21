// The passkey client's calls answer { data, error } whatever the client's
// `throw`, the browser's ceremony included: a ceremony the person ended
// (closed the dialog, let it time out, started another) is null, nothing to
// say; any other error is thrown the way the other calls throw, so
// authError() reads it.
const ENDED = [
  // the browser's NotAllowedError: cancelled, timed out, or nothing to use
  'ERROR_PASSTHROUGH_SEE_CAUSE_PROPERTY',
  // another ceremony took this one's place
  'ERROR_CEREMONY_ABORTED',
  // the client's word for an end it couldn't name
  'AUTH_CANCELLED',
];

interface PasskeyAnswer<T> {
  data: T | null;
  error: {
    status?: number;
    code?: string;
    message?: string;
  } | null;
}

export async function passkeyResult<T>(
  call: Promise<PasskeyAnswer<T>>,
): Promise<T | null> {
  const { data, error } = await call;
  if (!error) return data;
  if (error.code && ENDED.includes(error.code)) return null;
  throw Object.assign(new Error(error.message ?? error.code), {
    status: error.status ?? 400,
    error: { code: error.code, message: error.message },
  });
}
