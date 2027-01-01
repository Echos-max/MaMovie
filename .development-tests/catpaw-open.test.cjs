const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const Module = require('node:module');
const os = require('node:os');
const path = require('node:path');
const ts = require('typescript');

require.extensions['.ts'] = (module, filename) => module._compile(
  ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS,
  } }).outputText, filename);
const load = Module._load;
Module._load = function(name, ...args) {
  if (name === 'expo' || name === 'expo-modules-core') return { requireOptionalNativeModule: () => null };
  if (name === 'expo-file-system') return { Paths: { bundle: { uri: 'file:///mock/' } } };
  if (name === 'expo-sqlite') return { openDatabaseAsync: async () => ({}) };
  return load.call(this, name, ...args);
};

const { catPawAdapter, resolveCatPawSettings } = require('../src/services/source-adapters/catpaw-adapter.ts');
const { setCatPawRuntimeLoader } = require('../src/services/script-runtimes/catpaw-runtime.ts');
const { fetchAndParseTvBoxConfig } = require('../src/services/subscription-parser.ts');
const host = path.resolve(__dirname, '../modules/marco-avplayer/ios/CatPawHost/host.cjs');
const input = 'https://sources.example.test/index.js.md5';
const delay = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

async function main() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'marco-catpaw-test-'));
  const control = path.join(directory, 'control.json');
  fs.mkdirSync(path.join(directory, 'bundles'));
  const bundle = path.join(directory, 'bundles', 'a'.repeat(64) + '.cjs');
  const revision = 'a'.repeat(64);
  fs.writeFileSync(bundle.slice(0, -4) + '.config.cjs', "module.exports = { default: { name: 'companion' } };");
  fs.writeFileSync(bundle, `exports.default = {}; exports.default.start = async config => {
    if (config.name !== 'companion' || catDartServerPort() !== 0) throw new Error('Missing CatPawOpen host configuration');
    const movie = { vod_id: 'show-1', vod_name: '示例剧' };
    const server = catServerFactory(async (request, response) => {
      let text = '';
      for await (const chunk of request) text += chunk;
      const body = text ? JSON.parse(text) : {};
      const route = request.url.split('/').at(-1);
      let data = {};
      if (route === 'config') data = { video: { sites: [
        {key:'series',name:'示例源',type:3,api:'/spider/剧集/3/',ext:{sample:true}},
        {key:'settings',name:'配置中心',type:3,api:'/spider/settings/3'},
        {key:'drive',name:'网盘',type:3,api:'/spider/drive/3'},
        {key:'live',name:'频道直播',type:3,api:'/spider/live/3'}
      ] } };
      if (route === 'init' && Object.keys(body).length) { response.writeHead(400).end(); return; }
      if (route === 'home') data = { class: [{type_id:'cat',type_name:'剧集'}], list: [movie] };
      if (route === 'homeVod') data = {list: [movie, {...movie, vod_id: 'show-2'}]};
      if (route === 'category') data = { list: body.id === 'cat' ? [movie] : [] };
      if (route === 'search') data = { list: body.wd === movie.vod_name ? [movie] : [] };
      if (route === 'search' && body.wd === 'source-error') {
        response.writeHead(500).end('upstream details');
        return;
      }
      if (route === 'search' && body.wd === 'drop-socket') setTimeout(() => server.close(), 20);
      if (route === 'detail' && body.id === movie.vod_id) data = { list: [{...movie,vod_play_from:'线路',vod_play_url:'第二集$ep-2'}] };
      if (route === 'detail' && request.url.includes('/settings/')) data = { list: [{
        vod_content: '请打开 http://localhost:' + server.address().port + '/website',
      }] };
      if (request.url === '/website') { response.end('fixture-settings'); return; }
      if (route === 'play' && body.flag === '线路' && body.id === 'ep-2') data = {url:'https://media.example.test/episode.m3u8'};
      if (route === 'play' && body.flag === '线路' && body.id === 'ep-local') data = {url:'http://localhost:' + server.address().port + '/media/local.mp4'};
      if (request.url === '/media/local.mp4') { response.end('fixture-video'); return; }
      response.end(JSON.stringify(data));
    });
    server.listen();
  };`);
  const child = spawn(process.execPath, [host, control, 'test-token'], { stdio: 'ignore' });
  try {
    const deadline = Date.now() + 5000;
    while (!fs.existsSync(control) && Date.now() < deadline && child.exitCode === null) await delay(25);
    const { port } = JSON.parse(fs.readFileSync(control, 'utf8'));
    setCatPawRuntimeLoader(() => ({ available: () => true, invoke: async (address, scope, request) => {
      assert.equal(address, input);
      assert.equal(scope, input);
      const { revision: suppliedRevision, ...fields } = JSON.parse(request);
      assert.equal(suppliedRevision, fields.operation === 'config' ? undefined : revision);
      const response = await fetch(`http://127.0.0.1:${port}/invoke`, {
        method: 'POST', headers: { Authorization: 'Bearer test-token' }, body: JSON.stringify({ ...fields, bundle }),
      });
      assert.equal(response.status, 200);
      if (fields.operation === 'config') return JSON.stringify({ ...await response.json(), marcoBundleRevision: revision });
      return response.text();
    } }));
    const parsed = await fetchAndParseTvBoxConfig(input);
    assert.equal(parsed.sites.length, 1);
    const [site] = parsed.sites;
    assert.equal(site.apiKind, 'catpaw');
    assert.equal(site.raw.catPawRevision, revision);
    assert.equal(site.raw.catPawSettings, '/spider/settings/3');
    const source = { id: 1, subscription_id: 1, site_key: site.siteKey, api: site.api, api_kind: site.apiKind,
      subscription_config_origin_url: parsed.configOriginUrl, searchable: 1, raw_json: JSON.stringify(site.raw), ext_json: JSON.stringify(site.ext) };
    const [category] = await catPawAdapter.getCategories(source);
    assert.equal(category.id, 'cat');
    assert.equal((await catPawAdapter.getCatalog(source, {})).items.length, 2);
    assert.equal((await catPawAdapter.getCatalog(source, { categoryId: category.id })).items.length, 1);
    const search = await catPawAdapter.search(source, { keyword: '示例剧' });
    const detail = await catPawAdapter.getDetail(source, search.items[0]);
    const settings = await resolveCatPawSettings(source);
    assert.equal(new URL(settings).hostname, '127.0.0.1');
    assert.equal(await (await fetch(settings)).text(), 'fixture-settings');
    await assert.rejects(resolveCatPawSettings({ ...source, raw_json: '{}' }), /没有声明配置中心/);
    assert.equal((await catPawAdapter.getPlayback(source, detail.episodes[0])).url, 'https://media.example.test/episode.m3u8');
    const local = await catPawAdapter.getPlayback(source, { ...detail.episodes[0], url: 'ep-local' });
    assert.equal(new URL(local.url).hostname, '127.0.0.1');
    assert.equal(await (await fetch(local.url)).text(), 'fixture-video');
    const failedSearch = await fetch('http://127.0.0.1:' + port + '/invoke', {
      method: 'POST',
      headers: { Authorization: 'Bearer test-token' },
      body: JSON.stringify({ bundle, site: '/spider/%E5%89%A7%E9%9B%86/3', operation: 'search', params: { wd: 'source-error' } }),
    });
    assert.equal(failedSearch.status, 502);
    assert.equal(failedSearch.headers.get('X-Marco-Upstream-Status'), '500');
    assert.equal(await failedSearch.text(), 'CatPawOpen request failed');
    await catPawAdapter.search(source, { keyword: 'drop-socket' });
    await delay(80);
    assert.equal((await catPawAdapter.search(source, { keyword: '示例剧' })).items.length, 1);
    assert.equal(await (await fetch(local.url)).text(), 'fixture-video');

    const wake = randomUUID();
    fs.writeFileSync(control + '.wake', wake);
    const reopenDeadline = Date.now() + 5000;
    while (JSON.parse(fs.readFileSync(control, 'utf8')).wake !== wake && Date.now() < reopenDeadline) await delay(25);
    assert.deepEqual(JSON.parse(fs.readFileSync(control, 'utf8')), { port, wake });
    assert.equal((await catPawAdapter.search(source, { keyword: '示例剧' })).items.length, 1);
    setCatPawRuntimeLoader(() => ({ available: () => true, invoke: async () => {
      throw new Error('片源脚本已有更新，请刷新订阅后重新打开。');
    } }));
    await assert.rejects(catPawAdapter.getCategories({ ...source, adapter_pack_name: 'fixture-pack' }), /重新导入或更新扩展包/);
    await assert.rejects(catPawAdapter.getCategories(source), /刷新订阅/);
    console.log('CatPawOpen 合成订阅通过，涵盖 Node 启动、导入、分类、搜索、详情与播放。');
  } finally {
    if (child.exitCode === null && child.signalCode === null) { child.kill(); await once(child, 'exit'); }
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
