/** Resolve an HTTP reference without depending on React Native's relative URL constructor. */
export function resolveSourceHttpUrl(reference: string, base?: URL | string | null): URL {
  let address = reference.trim();
  if (!/^[a-z][a-z\d+.-]*:/i.test(address)) {
    const parent = base?.toString().match(/^(https?:\/\/[^/?#]+)([^?#]*)(\?[^#]*)?(?:#.*)?$/i);
    if (!parent) throw new Error('Relative URL requires an HTTP or HTTPS base.');
    const [, origin, path = '', query = ''] = parent;
    if (address.startsWith('//')) {
      address = origin.split(':', 1)[0] + ':' + address;
    } else if (!address || address.startsWith('#')) {
      address = origin + (path || '/') + query + address;
    } else if (address.startsWith('?')) {
      address = origin + (path || '/') + address;
    } else {
      const suffixIndex = address.search(/[?#]/);
      const suffix = suffixIndex < 0 ? '' : address.slice(suffixIndex);
      const relativePath = suffixIndex < 0 ? address : address.slice(0, suffixIndex);
      const fullPath = relativePath.startsWith('/')
        ? relativePath : path.slice(0, path.lastIndexOf('/') + 1) + relativePath;
      const input = fullPath.replace(/^\//, '').split('/');
      const segments: string[] = [];
      for (const [index, segment] of input.entries()) {
        const dotSegment = segment.replace(/%2e/gi, '.');
        if (dotSegment === '..') segments.pop();
        if (dotSegment !== '.' && dotSegment !== '..') segments.push(segment);
        else if (index === input.length - 1) segments.push('');
      }
      address = `${origin}/${segments.join('/')}${suffix}`;
    }
  }

  if (!/^https?:\/\/[^/?#\\\s]+(?=[/?#]|$)/i.test(address) || /[\\\r\n\t]/.test(address)) {
    throw new Error('Only HTTP and HTTPS addresses are supported.');
  }
  const url = new URL(address.replace(/^https?:/i, (scheme) => scheme.toLowerCase())
    .replace(/[^\x21-\x7e]+/gu, encodeURI));
  if (!url.hostname) throw new Error('HTTP address has no host.');
  return url;
}
