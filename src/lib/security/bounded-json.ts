import 'server-only';

export async function readBoundedJson<T>(
  response: Response,
  maxBytes: number
): Promise<T> {
  if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0) {
    throw new Error('Invalid response limit.');
  }

  const length = response.headers.get('content-length');

  if (length !== null) {
    const declared = Number(length);

    if (
      !Number.isSafeInteger(declared) ||
      declared < 0 ||
      declared > maxBytes
    ) {
      await response.body?.cancel();
      throw new Error('Response exceeds permitted size.');
    }
  }

  if (!response.body) {
    throw new Error('Response body unavailable.');
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();

      if (done) break;

      total += value.byteLength;

      if (total > maxBytes) {
        throw new Error('Response exceeds permitted size.');
      }

      chunks.push(value);
    }

    return JSON.parse(
      Buffer.concat(chunks, total).toString('utf8')
    ) as T;

  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;

  } finally {
    reader.releaseLock();
  }
}