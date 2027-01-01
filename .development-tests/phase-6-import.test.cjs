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
  const zip = Buffer.from('UEsDBBQAAAAIAOBOIV5Uv/pCRQAAAEcAAAALAAAAY29uZmlnLmpzb24VykEKgDAMBMC/7LkavOYr4qFgwKJiIItYS/8uznkaotACOjfsVqF4iw/3tSKB1Q06JWQvUGykh4rYk08/bKQF5Z996R9QSwECFAAUAAAACADgTiFeVL/6QkUAAABHAAAACwAAAAAAAAAAAAAAgAEAAAAAY29uZmlnLmpzb25QSwUGAAAAAAEAAQA5AAAAbgAAAAAA', 'base64');
  assert.equal(parser.parseLocalTvBoxConfig(zip).sites[0].siteKey, 'zip-vod');
  const zipFetch = global.fetch;
  try {
    global.fetch = async () => new Response(zip, {status: 200, headers: {'Content-Type':'application/zip'}});
    const remote = await parser.fetchAndParseTvBoxConfig('https://config.example.test/test.zip');
    assert.equal(remote.sites[0].siteKey, 'zip-vod');
    assert.equal(remote.configOriginUrl, 'https://config.example.test/test.zip');
  } finally { global.fetch = zipFetch; }
  assert.throws(() => parser.parseLocalTvBoxConfig(zip.subarray(0, -1)), /ZIP/);
  const corruptZip = Buffer.from(zip);
  corruptZip[110 + 16] ^= 1;
  assert.throws(() => parser.parseLocalTvBoxConfig(corruptZip), /ZIP/);
  const extZip = Buffer.from('UEsDBBQAAAAIAHxSIV5a+fc0nQAAAPgAAAAPAAAAY2ZnL2NvbmZpZy5qc29uXY5NC4JAEIb/yjJn2T10CPaWBF3rEoFILDnSlungjLAi/vcYhQhvM+/HwzsBR0EGb4oJ3jiCN9APDTJkBgJF/R9M91t+vqiESVSyDpM4rVpJooaMhODNbs7MD9QiC1YbUh6beBpCv+grboIXd60GttQmsgaKxaDQC7vY1p2twmI/RYi9c5jChxq0giyujnqt/QPRdX/kBOX8v7Gcv1BLAwQUAAAACAB8UiFeS5WGADkAAAA6AAAAEAAAAGNmZy9leHQvc2l0ZS50eHSrVsrILy5RslLKKCkpKLbS10+tSMwtyEnVK0ktLtFX0lHKzEvLV7JS0tMvSCwqKdYHcfVSEkuUagFQSwMEFAAAAAgAfFIhXhR2f4gRAAAADwAAABYAAABjZmcvZXh0L3BhcnRzL2luZm8uZGF0K0mtKFFILClJTM7ITc0rAQBQSwECFAAUAAAACAB8UiFeWvn3NJ0AAAD4AAAADwAAAAAAAAAAAAAAgAEAAAAAY2ZnL2NvbmZpZy5qc29uUEsBAhQAFAAAAAgAfFIhXkuVhgA5AAAAOgAAABAAAAAAAAAAAAAAAIABygAAAGNmZy9leHQvc2l0ZS50eHRQSwECFAAUAAAACAB8UiFeFHZ/iBEAAAAPAAAAFgAAAAAAAAAAAAAAgAExAQAAY2ZnL2V4dC9wYXJ0cy9pbmZvLmRhdFBLBQYAAAAAAwADAL8AAAB2AQAAAAA=', 'base64');
  const [rule, nested] = parser.parseLocalTvBoxConfig(extZip).sites;
  const { loadRule } = require('../src/services/source-adapters/rule-request.ts');
  const extSource = { ...rule, ext_json: JSON.stringify(rule.ext), raw_json: JSON.stringify({ marcoPackageExt: rule.packagedExt }) };
  const attached = await loadRule(extSource);
  assert.equal(attached.rule.host, 'https://example.test/');
  assert.equal(rule.packagedExt[attached.rule.info], 'text attachment');
  assert.equal(nested.ext.json, rule.ext);
  assert.deepEqual(nested.ext.list, [attached.rule.info, 'https://example.test/file.txt', 'AppV7Dsx']);
  assert.equal(nested.packagedExt[nested.ext.list[0]], 'text attachment');
  const { SubscriptionDepot } = require('../src/services/subscription-depot.ts');
  assert.throws(() => parser.parseLocalTvBoxConfig(Buffer.from('{"configOriginUrl":"https://feed.test/list/root.json","storeHouse":[\n' +
    '// A valid TVBox multi-depot line\n{"sourceName":"a","sourceUrl":"../config.json#one"},' +
    '{"url":"https://feed.test/config.json#two"},{"url":"file:///tmp/bad"},{"url":"https://x.test/live.m3u"},' +
    '{"url":"https://data.test/a?b=//keep"},],}')), error => {
    assert.ok(error instanceof SubscriptionDepot);
    assert.deepEqual(error.entries, [
      {name:'a',url:'https://feed.test/config.json'},
      {name:'x.test',url:'https://x.test/live.m3u'},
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
  const requests = [];
  global.fetch = async (url, options) => {
    requests.push(url);
    assert.equal(options.headers['User-Agent'], 'okhttp/3.12.13');
    if (url.startsWith('http:')) throw new TypeError('The App Transport Security policy requires a secure connection.');
    return respond('{"sites":[{"key":"secure","api":"./catalog","type":1}]}');
  };
  const secure = await parser.fetchAndParseTvBoxConfig('http://config.example.test/feeds/index?mode=tv');
  assert.deepEqual(requests, [
    'http://config.example.test/feeds/index?mode=tv', 'https://config.example.test/feeds/index?mode=tv',
  ]);
  assert.equal(secure.sites[0].api, 'https://config.example.test/feeds/catalog');
  assert.equal(secure.configOriginUrl, requests[1]);

  const gitHubRequests = [];
  global.fetch = async (url, options) => {
    gitHubRequests.push(url);
    assert.equal(options.credentials, 'omit');
    if (url.includes('raw.githubusercontent.com')) return new Response('unavailable', { status: 503 });
    return respond('{"sites":[{"key":"mirror","api":"./catalog","type":1}]}', url);
  };
  const mirrored = await parser.fetchAndParseTvBoxConfig('https://github.com/example/catalog/blob/main/feeds/index.json');
  assert.deepEqual(gitHubRequests, [
    'https://raw.githubusercontent.com/example/catalog/main/feeds/index.json',
    'https://cdn.jsdelivr.net/gh/example/catalog@main/feeds/index.json',
  ]);
  assert.equal(mirrored.configOriginUrl, gitHubRequests[0]);
  assert.equal(mirrored.sites[0].api, 'https://raw.githubusercontent.com/example/catalog/main/feeds/catalog');
  gitHubRequests.length = 0;
  global.fetch = async url => { gitHubRequests.push(url); return new Response('', { status: 403 }); };
  await assert.rejects(parser.fetchAndParseTvBoxConfig('https://raw.githubusercontent.com/example/catalog/main/index.json'), /403/);
  assert.equal(gitHubRequests.length, 1);

  const telegramPreview = '<div class="tgme_widget_message" data-post="samplechannel/12">' +
    '<div class="tgme_widget_message_text"><b>公开测试片</b><br>简介</div>' +
    '<video src="https://media.example.test/test.mp4"></video></div>' +
    '<div class="tgme_widget_message" data-post="otherchannel/13"><video src="https://media.example.test/other.mp4"></video></div>';
  const telegramRequests = [];
  global.fetch = async (url, options) => {
    telegramRequests.push(url);
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'error');
    const before = new URL(url).searchParams.get('before');
    return respond(before === '12' ? '' : telegramPreview, url);
  };
  const telegram = await parser.fetchAndParseTvBoxConfig('https://t.me/s/samplechannel');
  await assert.rejects(parser.fetchAndParseTvBoxConfig('https://t.me/+privateInvite'), /公开频道/);
  assert.equal(telegram.sites[0].apiKind, 'telegram');
  const { telegramAdapter } = require('../src/services/source-adapters/telegram-adapter.ts');
  const telegramSource = { id: 94, site_key: telegram.sites[0].siteKey, api: telegram.sites[0].api };
  const telegramCatalog = await telegramAdapter.getCatalog(telegramSource, {});
  assert.deepEqual(telegramCatalog.items.map(item => item.id), ['12']);
  assert.equal((await telegramAdapter.getCatalog(telegramSource, { page: 2 })).hasMore, false);
  const telegramSearch = await telegramAdapter.search(telegramSource, { keyword: '测试片' });
  assert.equal(telegramSearch.items[0].title, '公开测试片');
  assert(telegramRequests.some(url => new URL(url).searchParams.get('q') === '测试片'));
  const telegramDetail = await telegramAdapter.getDetail(telegramSource, telegramSearch.items[0]);
  assert.equal(telegramDetail.episodes.length, 1);
  assert.equal((await telegramAdapter.getPlayback(telegramSource, telegramDetail.episodes[0])).url, 'https://media.example.test/test.mp4');
  global.fetch = async () => respond('<html>no public posts</html>');
  await assert.rejects(parser.fetchAndParseTvBoxConfig('https://t.me/emptychannel'), /没有可读帖子/);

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
  await assert.rejects(parser.fetchAndParseTvBoxConfig('https://config.example.test/news.xml'), /视频附件/);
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
  assert.deepEqual(vodOnly.sites.map(site => site.siteKey), ['other-guard', 'vod', 'live-list:直播:media.example.test/channels.m3u']);
  assert.equal(vodOnly.sites.at(-1).apiKind, 'media-playlist');

  const playlistText = '#EXTM3U\n#EXTINF:-1 group-title="资讯,本地" tvg-logo="images/logo.png",频道一\n' +
    '#EXTVLCOPT:http-user-agent=Channel Client\n#EXTHTTP:{"Origin":"https://origin.example.test","Cookie":"private"}\n' +
    'streams/live.m3u8|Referer=https%3A%2F%2Ffeed.example.test%2F\n' +
    '#EXTINF:-1 group-title="资讯,本地",频道一\nhttps://backup.example.test/live.m3u8\n';
  global.fetch = async (url, options) => {
    assert.equal(url, 'https://config.example.test/channels');
    assert.equal(options.headers['User-Agent'], 'Playlist Client');
    return respond(playlistText, 'https://config.example.test/feeds/channels.m3u');
  };
  const playlist = await parser.fetchAndParseTvBoxConfig('https://config.example.test/channels|User-Agent=Playlist%20Client');
  assert.equal(playlist.sites[0].apiKind, 'media-playlist');
  const { mediaPlaylistAdapter: adapter } = require('../src/services/source-adapters/media-playlist-adapter.ts');
  const source = { id: 37, site_key: 'media-list', api_kind: 'media-playlist', raw_json: JSON.stringify(playlist.sites[0].raw) };
  assert.deepEqual(await adapter.getCategories(source), [{ id: 'all', name: '全部' }, { id: 'group:资讯,本地', name: '资讯,本地' }]);
  const matches = await adapter.search(source, { keyword: '频道一' });
  assert.equal(matches.items.length, 1);
  const detail = await adapter.getDetail(source, matches.items[0]);
  assert.equal(detail.posterUrl, 'https://config.example.test/feeds/images/logo.png');
  assert.equal(detail.episodes.length, 2);
  assert.deepEqual(await adapter.getPlayback(source, detail.episodes[0]), {
    url: 'https://config.example.test/feeds/streams/live.m3u8', kind: 'media',
    headers: { 'User-Agent': 'Channel Client', Origin: 'https://origin.example.test', Referer: 'https://feed.example.test/' },
  });
  assert.deepEqual((await adapter.getPlayback(source, detail.episodes[1])).headers, { 'User-Agent': 'Playlist Client' });
  const embedded = parser.parseTvBoxConfig({ lives: [
    { name: '内嵌列表', url: './channels.m3u|referer=https%3A%2F%2Fsource.example.test', ua: 'Embedded Client' },
  ] }, 'https://config.example.test/box.json');
  assert.equal(embedded.sites[0].api, 'https://config.example.test/channels.m3u');
  assert.deepEqual(embedded.sites[0].raw.playlistHeaders, { 'User-Agent': 'Embedded Client', Referer: 'https://source.example.test' });
  assert.deepEqual((await adapter.getCatalog(source, { categoryId: 'group:missing' })).items, []);

  const txt = parser.parseLocalTvBoxConfig(Buffer.from('地方,#genre#\n天气,https://example.test/weather.m3u8\n'));
  assert.equal(txt.sites[0].raw.playlist.entries[0].group, '地方');
  assert.throws(() => parser.parseLocalTvBoxConfig(Buffer.from('#EXTM3U\n#EXT-X-TARGETDURATION:10\n#EXTINF:10,\nsegment.ts')), /单条 HLS/);
  const rss = parser.parseLocalTvBoxConfig(Buffer.from('<rss version="2.0"><channel><title>视频订阅</title>' +
    '<item><title>试播</title><enclosure url="https://example.test/clip.mp4" type="video/mp4" /></item>' +
    '<item><title>音频</title><enclosure url="https://example.test/audio.mp3" type="audio/mpeg" /></item></channel></rss>'));
  assert.equal(rss.name, '视频订阅');
  assert.equal(rss.sites[0].raw.playlist.entries.length, 1);
  assert.equal(rss.sites[0].raw.playlist.live, false);
  const atom = parser.parseLocalTvBoxConfig(Buffer.from('<feed xmlns="http://www.w3.org/2005/Atom"><title>视频 Atom</title>' +
    '<entry><title>预告</title><category term="电影" /><link rel="enclosure" type="video/mp4" href="https://example.test/clip.mp4" /></entry></feed>'));
  assert.equal(atom.sites[0].raw.playlist.entries[0].group, '电影');
  assert.equal(parser.parseTvBoxConfig({ video: { sites: plain.sites.map(site => site.raw) } }).sites[0].siteKey, 'test');
  assert.equal(parser.parseTvBoxConfig(plain.sites.map(site => site.raw)).sites[0].siteKey, 'test');

  global.fetch = originalFetch;
  console.log('阶段 6 导入测试通过（TVBox 配置、直接 JSON/XML 点播、远程脚本、Base64 和图片封装）');
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
}).finally(() => {
  Module._load = originalLoad;
});
