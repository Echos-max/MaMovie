export interface CatPawRuntime {
  available(): boolean;
  invoke(address: string, scope: string, request: string): Promise<string>;
}

let loadRuntime: (() => CatPawRuntime | null) | undefined;

export function setCatPawRuntimeLoader(loader: () => CatPawRuntime | null) { loadRuntime = loader; }
export function catPawRuntimeAvailable() { return loadRuntime?.()?.available() === true; }

export function catPawBundleRevision(value: unknown): string | undefined {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value) ? value : undefined;
}

export async function invokeCatPaw(address: string, scope: string, input: Record<string, unknown>) {
  const runtime = loadRuntime?.();
  if (!runtime?.available()) throw new Error('当前安装包未包含 CatPawOpen Node 运行时。');
  const reply = await runtime.invoke(address, scope, JSON.stringify(input));
  if (reply.length > 8 * 1024 * 1024) throw new Error('CatPawOpen 响应超过大小限制。');
  try {
    return JSON.parse(reply) as unknown;
  } catch {
    throw new Error('CatPawOpen 返回了无效的 JSON。');
  }
}

export function catPawSitePath(input: unknown): string | undefined {
  if (typeof input !== 'string') return;
  const parts = /^\/spider\/([^/?#]+)\/(\d+)\/?$/.exec(input.trim());
  if (!parts) return;
  try {
    const key = decodeURIComponent(parts[1]);
    if (key === '.' || key === '..' || /[/\\%\x00-\x1f]/.test(key)) return;
    return `/spider/${encodeURIComponent(key).replace(/[!'()*]/g, char => '%' + char.charCodeAt(0).toString(16))}/${parts[2]}`;
  } catch { return; }
}
