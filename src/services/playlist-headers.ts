const acceptedNames = new Map([
  ['user-agent', 'User-Agent'], ['referer', 'Referer'], ['origin', 'Origin'],
  ['accept', 'Accept'], ['accept-language', 'Accept-Language'],
]);

export function playlistHeaders(input: unknown): Record<string, string> {
  const headers: Record<string, string> = {};
  if (!input || typeof input !== 'object' || Array.isArray(input)) return headers;
  for (const [key, value] of Object.entries(input)) {
    const name = acceptedNames.get(key.trim().toLowerCase());
    if (name && typeof value === 'string' && value.length <= 2048 && !/[\r\n\0]/.test(value) && value.trim()) {
      headers[name] = value.trim();
    }
  }
  return headers;
}

export function splitPlaylistAddress(input: string) {
  const index = input.indexOf('|');
  if (index < 0 || !/^(?:[\w-]+)=/.test(input.slice(index + 1))) return { address: input, headers: {} };
  const values: Record<string, string> = Object.create(null);
  for (const pair of input.slice(index + 1).split('&')) {
    const separator = pair.indexOf('=');
    if (separator < 1) continue;
    try {
      values[decodeURIComponent(pair.slice(0, separator))] = decodeURIComponent(pair.slice(separator + 1));
    } catch { /* Ignore malformed option values. */ }
  }
  return { address: input.slice(0, index), headers: playlistHeaders(values) };
}
