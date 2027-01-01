import { decodeTextDocument } from './config-decoder';
import { readSubscriptionBytes } from './subscription-http';
import { scriptByteLength } from './source-adapters/script-download';

// Enforce an actual byte budget before parsing whenever the platform exposes
// a response stream; retain a bounded UTF-8 fallback for older native clients.
export async function readBoundedSourceText(response: Response, maxBytes: number, message: string) {
  const length = Number(response.headers?.get('content-length') ?? 0);
  if (length > maxBytes) {
    void response.body?.cancel().catch(() => undefined);
    throw new Error(message);
  }
  if (response.body) {
    const charset = response.headers?.get('content-type')?.match(/charset\s*=\s*['"]?([^;\s'"]+)/i)?.[1];
    return decodeTextDocument(await readSubscriptionBytes(response, maxBytes, message), charset);
  }
  const text = await response.text();
  if (text.length > maxBytes || scriptByteLength(text) > maxBytes) throw new Error(message);
  return text;
}
