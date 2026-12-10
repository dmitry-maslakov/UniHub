// The hub's reason for refusing an upload, `code` in the JSON body of a
// tus answer; none for a body that isn't one
export function refusalCode(body: string | null | undefined) {
  if (!body) return undefined;
  try {
    const code = (JSON.parse(body) as { code?: unknown } | null)?.code;
    return typeof code === 'string' ? code : undefined;
  } catch {
    return undefined;
  }
}
