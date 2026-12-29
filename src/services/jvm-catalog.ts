import { scriptByteLength } from './source-adapters/script-download';

export const catalogJar = 'https://bundled.marco.invalid/marco-catalog.jar';
export const catalogDex = 'https://bundled.marco.invalid/marco-catalog.dex';
export const catalogEntry = 'com.github.catvod.spider.MarcoCatalog';

function site(format: 'jar' | 'dex', name: string, ext: unknown) {
  return { key: 'marco-catalog-' + format, name, api: 'csp_MarcoCatalog', type: 3,
    jar: format === 'jar' ? catalogJar : catalogDex, searchable: 1, filterable: 1, ext };
}

export function asCatalogConfig(root: Record<string, unknown>) {
  if (!Array.isArray(root.list) || !root.list.length || !root.list.some(row => row && typeof row === 'object' &&
      (Array.isArray(row.episodes) || typeof row.vod_play_url === 'string'))) return;
  if (scriptByteLength(JSON.stringify(root)) > 80 * 1024) throw new Error('内置 JVM 单份点播清单请控制在 80 KB 内。');
  const name = typeof root.name === 'string' && root.name.trim() ? root.name.trim() : '本地点播';
  return { name, sites: [site(root.format === 'dex' ? 'dex' : 'jar', name, root)] };
}

/** Opt-in development check with Apple's non-program Bip Bop test streams. */
export function jvmSampleFile() {
  const basic = 'https://devstreaming-cdn.apple.com/videos/streaming/examples/bipbop_4x3/bipbop_4x3_variant.m3u8';
  const advanced = 'https://devstreaming-cdn.apple.com/videos/streaming/examples/img_bipbop_adv_example_ts/master.m3u8';
  const ext = {
    class: [{ type_id: 'check', type_name: '播放器测试' }],
    list: [{ vod_id: 'bip-bop', vod_name: 'Bip Bop · Apple HLS 测试', type_id: 'check',
      vod_content: '第一集用于验证普通 HLS 播放，第二集包含音轨与字幕。可在播放设置切换内核，在换源面板切换 JAR 与 DEX。',
      episodes: [{ name: '第 1 集', url: basic }, { name: '第 2 集', url: advanced }] }],
  };
  const name = 'JVM 选集试播';
  const content = { name, sites: [site('jar', 'JVM · JAR', ext), site('dex', 'JVM · DEX', ext)] };
  return { name: name + '.json', bytes: new TextEncoder().encode(JSON.stringify(content)) };
}
