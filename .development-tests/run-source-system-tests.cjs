const { spawnSync } = require('node:child_process');
const path = require('node:path');
const tests = [
  'phase-1-architecture.test.cjs',
  'phase-2-tvbox-http.test.cjs',
  'http-t4.test.cjs',
  'phase-3-javascript-spider.test.cjs',
  'phase-4-python-spider.test.cjs',
  'phase-5-special-source-status.test.cjs',
  'phase-5-drpy-adapter.test.cjs',
  'phase-5-csp-port-registry.test.cjs',
  'phase-5-csp-jvm.test.cjs',
  'csp-lite-fallback.test.cjs',
  'catpaw-open.test.cjs',
  'phase-5-yingxia-port-manifest.test.cjs',
  'phase-5-quickjs-module-loader.test.cjs',
  'phase-6-import.test.cjs',
  'phase-7-subscriptions.test.cjs',
  'phase-9-diagnostics.test.cjs',
  'sqlite-flow.test.cjs',
  'vod-parse-services.test.cjs',
  'public-ports.test.cjs',
  'maccms-html-port.test.cjs',
  'player-events.test.cjs',
  'detail-playback.test.cjs',
  'player-media.test.cjs',
  'movie-data-progress.test.cjs',
  'dynamic-xbpq.test.cjs',
  'script-download.test.cjs',
  'adapter-packs.test.cjs',
  'source-check.test.cjs',
  'declarative-rules.test.cjs',
];
for (const test of tests) {
  const result = spawnSync(process.execPath, [path.join(__dirname, test)], { stdio: 'inherit' });
  if (result.status !== 0) process.exit(result.status ?? 1);
}
console.log(`影视源系统自动化测试全部通过：${tests.length} 个测试套件。`);
