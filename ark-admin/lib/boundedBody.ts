export class BodyTooLarge extends Error {}
export async function boundedBody(
  req: Request,
  limit: number,
): Promise<string> {
  if (Number(req.headers.get("content-length") ?? 0) > limit)
    throw new BodyTooLarge();
  const reader = req.body?.getReader();
  if (!reader) return "";
  let bytes = 0,
    body = "";
  const decoder = new TextDecoder();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > limit) {
        await reader.cancel();
        throw new BodyTooLarge();
      }
      body += decoder.decode(value, { stream: true });
    }
    return body + decoder.decode();
  } finally {
    reader.releaseLock();
  }
}
