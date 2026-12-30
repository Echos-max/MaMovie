const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

require.extensions['.ts'] = (module, filename) => module._compile(
  ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS,
  } }).outputText, filename);

const { parseTvBoxConfig } = require('../src/services/subscription-parser.ts');
const { playbackRuleDecision, playbackSettingsJson } = require('../src/services/source-adapters/parse-services.ts');
const { resolveVodPayload, setInteractiveVodWebProbe, setVodWebProbe, VodWebInteractionRequired } =
  require('../src/services/source-adapters/vod-playback-resolver.ts');
const origin = 'https://config.example.test/catalog/box.json';
const page = 'https://watch.example.test/watch.html?id=1&episode=2';
const episode = { id: '2', name: '第2集', lineName: 'line-a', url: page };

function checkInjectedWebRules(config, interactive = false) {
  const native = fs.readFileSync(path.join(__dirname, '../modules/marco-avplayer/ios/MarcoWebMediaProbe.swift'), 'utf8');
  const script = native.split('private static let observeMedia = #"""')[1].split('"""#')[0];
  const media = [];
  const candidates = [];
  const frames = [];
  let clickCount = 0;
  let changed;
  let loaded;
  let clickedPage;
  let observeResources;
  const wrapped = 'https://embed.example.test/player?url=https%3A%2F%2Fmedia.example.test%2Fstream%2F2';
  const button = { closest: selector => selector.startsWith('form') ? null : button, click: () => { clickCount++; } };
  const window = { webkit: { messageHandlers: { mediaCandidate: { postMessage: value => candidates.push(value.url) } } } };
  window.top = window;
  vm.runInNewContext(script, {
    URL, location: new URL(page), marcoPlaybackRules: config.playbackRules, marcoAdHosts: config.playbackAdHosts,
    marcoDetectPlayer: !interactive, marcoInteractive: interactive,
    document: {
      baseURI: page,
      querySelectorAll: () => media,
      getElementsByClassName: () => [],
      querySelector: name => name === 'button[data-action="play"]' ? button : undefined,
      addEventListener: (event, callback) => {
        if (event === 'DOMContentLoaded') loaded = callback;
        if (event === 'click') clickedPage = callback;
      },
      createElement: () => ({ style: {}, setAttribute() {} }),
      body: { appendChild: frame => frames.push(frame.src) },
    },
    MutationObserver: class { constructor(callback) { changed = callback; } observe() {} },
    PerformanceObserver: class { constructor(callback) { observeResources = callback; } observe() {} },
    window,
    setTimeout: callback => callback(),
  });
  loaded();
  changed();
  assert.equal(clickCount, interactive ? 0 : 1);
  media.push(...['https://video.ads.example.test/ad.mp4', 'https://media.example.test/stream/1?preview=1',
    'https://media.example.test/stream/2'].map(currentSrc => ({ currentSrc })));
  changed();
  if (interactive) {
    assert.deepEqual(candidates, []);
    clickedPage({ isTrusted: false });
    assert.deepEqual(candidates, []);
    clickedPage({ isTrusted: true });
    assert.deepEqual(candidates, ['https://media.example.test/stream/2']);
    return;
  }
  assert.deepEqual(candidates, ['https://media.example.test/stream/2']);
  const blocked = wrapped + '&preview=1';
  assert.equal(playbackRuleDecision(new URL(blocked), config.playbackRules), 'exclude');
  observeResources({ getEntries: () => [wrapped, wrapped, blocked].map(name => ({ name })) });
  assert.deepEqual(frames, [wrapped]);
}

async function main() {
  const config = parseTvBoxConfig({
    sites: [{ key: 'test', api: 'csp_Sample', type: 3 }],
    ads: ['*.Ads.Example.test.', 'ads.example.test', 'ads.example.test/assets'],
    rules: [
      { hosts: ['media.example.test'], regex: ['^https://media\\.example\\.test/stream/'], exclude: ['preview=1'] },
      { hosts: ['watch.example.test'], script: ["document.getElementsByClassName('vjs-big-play-button')[0].click()",
        `document.querySelector('button[data-action="play"]').click()`, 'window.alert(1)'],
        click: ['#confirm'] },
    ],
    parses: [
      { name: 'unsafe', type: 1, url: 'http://127.0.0.1/parse?url=' },
      { name: 'selected', type: '1', url: '../json?url=', ext: { flag: 'line-a', header: { 'X-Parser': 'example' } } },
      { name: 'other', type: 1, url: '../other?url=', ext: { flag: ['line-b'] } },
      { name: 'aggregate', type: 4 },
      { name: 'html', type: 0, url: '../static?url=' },
    ],
  }, origin);
  assert.deepEqual(config.parseServices.map(service => service.name), ['selected', 'other', 'aggregate', 'html']);
  assert.deepEqual(config.playbackAdHosts, ['ads.example.test']);
  assert.deepEqual(config.playbackRules[1].playControls, ['vjs-big-play-button', 'button[data-action="play"]']);
  checkInjectedWebRules(config);
  checkInjectedWebRules(config, true);
  const source = { raw_json: '{}', subscription_parse_services_json: playbackSettingsJson(config) };
  const calls = [];
  global.fetch = async (address, options) => {
    calls.push([address, options]);
    const url = new URL(address);
    if (url.pathname === '/json') {
      assert.equal(url.searchParams.get('url'), page);
      assert.deepEqual(options.headers, { 'X-Parser': 'example' });
      assert.equal(options.credentials, 'omit');
      assert.equal(options.redirect, 'error');
      return new Response(JSON.stringify({ data: { url: ['https://video.ads.example.test/ad.m3u8', 'https://media.example.test/film.m3u8'], ua: 'test-agent' } }));
    }
    if (url.pathname === '/static') {
      return new Response('<video src="https://video.ads.example.test/ad.mp4"></video><video><source src="/streams/demo.m3u8"></video>');
    }
    return new Response('<p>普通网页</p>');
  };
  const direct = await resolveVodPayload({ url: 'https://media.example.test/direct.m3u8', parse: 1 }, source, episode, origin, {});
  assert.equal(direct.url, 'https://media.example.test/direct.m3u8');
  assert.deepEqual(calls, []);
  const resolved = await resolveVodPayload({ url: page, parse: 1 }, source, episode, origin, { Cookie: 'site-only' });
  assert.equal(resolved.url, 'https://media.example.test/film.m3u8');
  assert.deepEqual(resolved.headers, { 'User-Agent': 'test-agent' });
  assert(!calls.some(([address]) => address.includes('/other?')));
  assert(calls.every(([, options]) => !options.headers.Cookie));

  calls.length = 0;
  assert.equal((await resolveVodPayload({ url: page, playUrl: 'parse:html' }, source, episode, origin, {})).url,
    'https://config.example.test/streams/demo.m3u8');
  assert.equal(calls.length, 1);
  await assert.rejects(resolveVodPayload({ url: page, playUrl: 'parse:missing' }, source, episode, origin, {}), /未返回可直接播放/);
  assert.equal(calls.length, 1);

  calls.length = 0;
  assert.ok((await resolveVodPayload({ url: page, playUrl: 'parse:aggregate' }, source, episode, origin, {})).url.includes('.m3u8'));
  assert.deepEqual(calls.map(([address]) => new URL(address).pathname).sort(), ['/json', '/static']);

  global.fetch = async (address) => {
    calls.push([address]);
    return new Response('<script>var player_aaaa = {"url":"/streams/demo.m3u8"};</script>');
  };
  assert.equal((await resolveVodPayload({ url: page, playUrl: 'parse:html' }, source, episode, origin, {})).url,
    'https://config.example.test/streams/demo.m3u8');
  calls.length = 0;
  assert.equal((await resolveVodPayload({ url: page, parse: 1 }, source, episode, origin, {})).url,
    'https://watch.example.test/streams/demo.m3u8');
  assert.deepEqual(calls, [[page]]);

  calls.length = 0;
  const frame = 'https://embed.example.test/player';
  global.fetch = async (address, options) => {
    calls.push([address, options]);
    if (new URL(address).pathname === '/static') {
      return new Response(`<iframe src="http://127.0.0.1/player"></iframe>
        <iframe src="https://video.ads.example.test/player"></iframe>
        <iframe src="${frame}"></iframe><iframe src="${frame}"></iframe>`);
    }
    if (address === frame) return new Response('<video src="https://media.example.test/stream/2"></video>');
    return new Response('<p>普通网页</p>');
  };
  const embedded = await resolveVodPayload({ url: page, parse: 1 }, source, episode, origin, {});
  assert.deepEqual(embedded, { url: 'https://media.example.test/stream/2', headers: { Referer: frame } });
  assert.deepEqual(calls.map(([address]) => new URL(address).pathname), ['/watch.html', '/json', '/static', '/player']);
  assert.equal(new URL(calls[3][1].headers.Referer).pathname, '/static');

  global.fetch = async () => new Response(JSON.stringify({ url: 'http://localhost/hidden.m3u8' }));
  await assert.rejects(resolveVodPayload({ url: page, playUrl: 'parse:selected' }, source, episode, origin, {}), /未返回可直接播放/);
  global.fetch = async () => new Response('<p>媒体由网页运行时加载</p>');
  setVodWebProbe(async (address, _signal, settings) => {
    assert.equal(address, page);
    assert.deepEqual(settings.adHosts, ['ads.example.test']);
    assert.deepEqual(settings.rules, config.playbackRules);
    return { url: 'https://media.example.test/dynamic.m3u8', referer: page };
  });
  try {
    const dynamicSource = { ...source, subscription_parse_services_json: playbackSettingsJson({ ...config, parseServices: [] }) };
    const dynamic = await resolveVodPayload({ url: page, parse: 1 }, dynamicSource, episode, origin, {});
    assert.deepEqual(dynamic, { url: 'https://media.example.test/dynamic.m3u8', headers: { Referer: page } });
    setVodWebProbe(async () => ({ url: 'https://sub.ads.example.test/dynamic.m3u8' }));
    await assert.rejects(resolveVodPayload({ url: page, parse: 1 }, dynamicSource, episode, origin, {}), /未返回可直接播放/);
    setVodWebProbe(async () => ({ url: page }));
    await assert.rejects(resolveVodPayload({ url: page, parse: 1 }, dynamicSource, episode, origin, {}), /未返回可直接播放/);
    setVodWebProbe(async () => ({ url: page, verifiedMedia: '1' }));
    assert.equal((await resolveVodPayload({ url: page, parse: 1 }, dynamicSource, episode, origin, {})).url, page);
    const extensionless = 'https://media.example.test/stream/2';
    setVodWebProbe(async (_address, _signal, settings) => {
      assert.deepEqual(settings.headers, { 'User-Agent': 'fixture-agent' });
      assert.equal(settings.detect, true);
      return { url: extensionless };
    });
    const play = await resolveVodPayload({ url: page, detect: true, header: { 'User-Agent': 'fixture-agent', Cookie: 'site-only' } },
      dynamicSource, episode, origin, {});
    assert.equal(play.url, extensionless);
    assert.equal(play.headers['User-Agent'], 'fixture-agent');
    setVodWebProbe(async () => ({ url: extensionless + '?preview=1', verifiedMedia: '1' }));
    await assert.rejects(resolveVodPayload({ url: page, parse: 1 }, dynamicSource, episode, origin, {}), /未返回可直接播放/);
    let interactiveCalls = 0;
    setInteractiveVodWebProbe(async address => {
      interactiveCalls++;
      assert.equal(address, page);
      return { url: extensionless, referer: page };
    });
    let request;
    await assert.rejects(resolveVodPayload({ url: page, parse: 1 }, dynamicSource, episode, origin, {}), error => {
      request = error;
      return error instanceof VodWebInteractionRequired && error.host === 'watch.example.test';
    });
    assert.equal(interactiveCalls, 0);
    assert.equal((await request.open(new AbortController().signal)).url, extensionless);
    assert.equal(interactiveCalls, 1);
    setInteractiveVodWebProbe(async () => ({ url: extensionless + '?preview=1', verifiedMedia: '1' }));
    assert.equal(await request.open(AbortSignal.abort()), undefined);
  } finally { setVodWebProbe(); setInteractiveVodWebProbe(); }
  console.log('TVBox 播放解析回归通过，覆盖订阅导入、线路选择、媒体响应和失败回退。');
}

main().catch(error => { console.error(error); process.exitCode = 1; });
