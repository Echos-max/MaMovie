const assert = require('node:assert/strict');
const path = require('node:path');
const Module = require('node:module');
const fs = require('node:fs');
const ts = require('typescript');
const root = path.resolve(__dirname, '..');
const originalLoad = Module._load;
require.extensions['.ts'] = (module, filename) => {
  const source = fs.readFileSync(filename, 'utf8');
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    fileName: filename,
  }).outputText;
  module._compile(output, filename);
};
Module._load = function (request, parent, isMain) {
  if (request === '../types/subscription') return {};
  return originalLoad.call(this, request, parent, isMain);
};

async function main() {
  const parser = require(path.join(root, 'src/services/subscription-parser.ts'));
  const { SubscriptionDepot } = require('../src/services/subscription-depot.ts');
  assert.throws(() => parser.parseLocalTvBoxConfig(Buffer.from('{"configOriginUrl":"https://feed.test/list/root.json","storeHouse":[\n' +
    '// A valid TVBox multi-depot line\n{"sourceName":"a","sourceUrl":"../config.json#one"},' +
    '{"url":"https://feed.test/config.json#two"},{"url":"file:///tmp/bad"},{"url":"https://x.test/live.m3u"},' +
    '{"url":"https://data.test/a?b=//keep"},],}')), error => {
    assert.ok(error instanceof SubscriptionDepot);
    assert.deepEqual(error.entries, [
      {name:'a',url:'https://feed.test/config.json'},
      {name:'data.test',url:'https://data.test/a?b=//keep'},
    ]);
    return true;
  });
  const plain = parser.parseTvBoxConfig({
    name: '嵌套配置',
    data: { sites: [{ key: 'test', name: '测试源', api: 'https://api.example.test/vod', type: '1' }] },
  });
  assert.equal(plain.name, '嵌套配置');
  assert.equal(plain.sites[0].siteType, 1);
  assert.equal(plain.sites[0].apiKind, 'http-api');

  const drpyConfig = parser.parseTvBoxConfig({ sites: [{
    key: 'drpy_js_测试规则', name: 'Drpy 规则', type: 3,
    api: './lib/drpy2.min.js', ext: './js/rule.js',
  }] });
  assert.equal(drpyConfig.sites[0].apiKind, 'drpy');
  assert.equal(drpyConfig.sites[0].siteType, 3);

  const pyExt = parser.parseTvBoxConfig({sites:[{key:'py_test',type:3,api:'py_demo',ext:'./scripts/demo.py'}]});
  assert.equal(pyExt.sites[0].apiKind,'python');
  assert.equal(pyExt.sites[0].ext,'./scripts/demo.py');
  const originalFetch = global.fetch;
  global.fetch = async () => ({ ok: true, headers: { get: () => '32' }, text: async () => 'class Spider {}' });
  const js = await parser.fetchAndParseTvBoxConfig('https://cdn.example.test/spider/demo.js?v=2');
  assert.equal(js.sites.length, 1);
  assert.equal(js.sites[0].apiKind, 'javascript');
  assert.equal(js.sites[0].siteType, 3);
  assert.equal(js.sites[0].api, 'https://cdn.example.test/spider/demo.js?v=2');

  const esm = await parser.fetchAndParseTvBoxConfig('https://cdn.example.test/spider/demo.mjs');
  assert.equal(esm.sites[0].apiKind, 'javascript');
  assert.equal(esm.sites[0].api, 'https://cdn.example.test/spider/demo.mjs');
  const commonJs = await parser.fetchAndParseTvBoxConfig('https://cdn.example.test/spider/demo.cjs');
  assert.equal(commonJs.sites[0].apiKind, 'javascript');

  const py = await parser.fetchAndParseTvBoxConfig('https://cdn.example.test/spider/%E5%88%9D%E8%A7%81.py');
  assert.equal(py.sites[0].apiKind, 'python');
  assert.equal(py.sites[0].name, '初见');

  const config = JSON.stringify({ sites: [{ key: 'base64', name: 'Base64 源', api: 'https://api.example.test/vod', type: 1 }] });
  const base64Payload = `base64://${Buffer.from(config).toString('base64')}`;
  global.fetch = async () => ({
    ok: true,
    headers: { get: () => String(Buffer.byteLength(base64Payload)) },
    arrayBuffer: async () => Buffer.from(base64Payload),
  });
  const decodedBase64 = await parser.fetchAndParseTvBoxConfig('https://config.example.test/base64');
  assert.equal(decodedBase64.sites[0].siteKey, 'base64');

  const imageWrapped = `JPEG-BINARY-HEADER` + `ABCDEFGH**${Buffer.from(config).toString('base64')}`;
  global.fetch = async () => ({
    ok: true,
    headers: { get: () => String(Buffer.byteLength(imageWrapped)) },
    arrayBuffer: async () => Buffer.from(imageWrapped, 'latin1'),
  });
  const decodedImage = await parser.fetchAndParseTvBoxConfig('https://config.example.test/image');
  assert.equal(decodedImage.sites[0].siteKey, 'base64');

  // 官方 ConfigDecoder 同款容器：2423...2324 Hex AES-128-CBC、gzip、data URI。
  const crypto = require('node:crypto');
  const zlib = require('node:zlib');
  const keyStr = '0123456789abcdef';
  const ivStr = 'abcdefghijklm';
  const cipher = crypto.createCipheriv('aes-128-cbc', Buffer.from(keyStr.padEnd(16, '0')), Buffer.from(ivStr.padEnd(16, '0')));
  const encrypted = Buffer.concat([cipher.update(config, 'utf8'), cipher.final()]);
  const hexPayload = '2423' + Buffer.from(keyStr).toString('hex') + '2324' + encrypted.toString('hex') + Buffer.from(ivStr).toString('hex');
  global.fetch = async () => ({
    ok: true,
    headers: { get: () => String(hexPayload.length) },
    arrayBuffer: async () => Buffer.from(hexPayload),
  });
  const decodedAes = await parser.fetchAndParseTvBoxConfig('https://config.example.test/aes');
  assert.equal(decodedAes.sites[0].siteKey, 'base64');
  assert.equal(parser.parseLocalTvBoxConfig(Buffer.from(hexPayload)).sites[0].siteKey, 'base64');

  const gzipped = zlib.gzipSync(Buffer.from(config));
  global.fetch = async () => ({
    ok: true,
    headers: { get: () => null },
    arrayBuffer: async () => gzipped,
  });
  const decodedGzip = await parser.fetchAndParseTvBoxConfig('https://config.example.test/gzip');
  assert.equal(decodedGzip.sites[0].siteKey, 'base64');
  assert.equal(parser.parseLocalTvBoxConfig(gzipped).sites[0].siteKey, 'base64');

  const dataUri = 'data:application/json;base64,' + Buffer.from(config).toString('base64');
  global.fetch = async () => ({
    ok: true,
    headers: { get: () => null },
    arrayBuffer: async () => Buffer.from(dataUri),
  });
  const decodedDataUri = await parser.fetchAndParseTvBoxConfig('https://config.example.test/datauri');
  assert.equal(decodedDataUri.sites[0].siteKey, 'base64');

  const respond = (body, url) => ({
    ok: true, url, headers: { get: () => null }, arrayBuffer: async () => Buffer.from(body),
  });
  global.fetch = async () => respond(JSON.stringify({ data: { list: [
    { vod_id: 'show-1', vod_name: '长剧' },
  ] } }), 'https://vod.example.test/api?ac=list&t=3&token=fixture');
  const jsonVod = await parser.fetchAndParseTvBoxConfig('https://config.example.test/vod');
  assert.equal(jsonVod.sites[0].api, 'https://vod.example.test/api?token=fixture');
  assert.equal(jsonVod.sites[0].apiKind, 'http-api');
  assert.equal(jsonVod.sites[0].siteType, 1);

  global.fetch = async () => respond('<?xml version="1.0"?><rss><list><video><id>1</id><name>长剧</name></video></list></rss>');
  const xmlVod = await parser.fetchAndParseTvBoxConfig('https://config.example.test/provide.xml');
  assert.equal(xmlVod.sites[0].siteType, 0);
  global.fetch = async () => respond('<rss><channel><item><title>资讯</title></item></channel></rss>');
  await assert.rejects(parser.fetchAndParseTvBoxConfig('https://config.example.test/news.xml'), /点播目录/);
  global.fetch = async () => respond(JSON.stringify({ list: [{ id: 1, name: '通用目录' }] }));
  await assert.rejects(parser.fetchAndParseTvBoxConfig('https://config.example.test/api'), /sites/);

  const vodOnly = parser.parseTvBoxConfig({
    lives: [{ name: '直播', url: 'https://media.example.test/channels.m3u' }],
    sites: [
      { key: 'live', name: '直播', type: 3, api: 'csp_LiveAiDouYuGuard' },
      { key: 'live-only', name: '频道', type: 'live', api: 'https://media.example.test/channels.m3u' },
      { key: 'pan-search', name: '盘搜', type: 3, api: 'csp_SoAiHaiYinGuard' },
      { key: 'pan-kaka', name: '卡卡', type: 3, api: 'csp_SoKaKaGuard' },
      { key: 'pan-all', name: '全盘', type: 3, api: 'csp_SoAiQuanPanGuard' },
      { key: 'alist', name: '文件列表', type: 3, api: 'csp_AListGuard' },
      { key: 'push', name: '推送', type: 3, api: 'csp_PushGuard' },
      { key: 'other-guard', name: '其他点播', type: 3, api: 'csp_UnknownGuard' },
      { key: 'vod', name: '点播', type: 1, api: 'https://api.example.test/vod' },
    ],
  });
  assert.deepEqual(vodOnly.sites.map(site => site.siteKey), ['other-guard', 'vod']);

  global.fetch = originalFetch;
  console.log('阶段 6 导入测试通过（TVBox 配置、直接 JSON/XML 点播、远程脚本、Base64 和图片封装）');
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
}).finally(() => {
  Module._load = originalLoad;
});
