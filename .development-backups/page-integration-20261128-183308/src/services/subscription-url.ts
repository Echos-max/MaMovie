export function normalizeSubscriptionUrl(value: string): string {
  const input = value.trim();

  let parsed: URL;

  try {
    parsed = new URL(input);
  } catch {
    throw new Error('请输入有效的订阅地址。');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('订阅地址只支持 HTTP 或 HTTPS。');
  }

  parsed.hash = '';

  return parsed.toString();
}
