const assert = require('node:assert/strict');
const path = require('node:path');
const Module = require('node:module');
const fs = require('node:fs');
const { spawnSync } = require('node:child_process');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');
const originalLoad = Module._load;
const adapterCalls = [];
const invocations = [];
let pythonScript = '';
let sessionCounter = 0;
let destroyedSessions = 0;
const RESULT_MARKER = '__MARCO_PYTHON_RESULT__';

require.extensions['.ts'] = (module, filename) => {
  const source = fs.readFileSync(filename, 'utf8');
  const output = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
    fileName: filename,
  }).outputText;
  module._compile(output, filename);
};

Module._load = function (request, parent, isMain) {
  if (request === '../script-runtimes/python-runtime') {
    return {
      createCPythonSession: async () => `python-session-${++sessionCounter}`,
      evaluateCPython: async (sessionId, code) => {
        adapterCalls.push({ sessionId, code });
        if (code.includes('print(') && code.includes('__marco_call(')) {
          const encodedArgs = [...code.matchAll(/json\.loads\(((?:\"(?:[^\"\\]|\\.)*\"))\)/g)];
          if (encodedArgs.length < 2) throw new Error(`Unable to inspect Python Spider method invocation: ${code}`);
          const names = JSON.parse(JSON.parse(encodedArgs[0][1]));
          const args = JSON.parse(JSON.parse(encodedArgs[1][1]));
          invocations.push({ names, args });
          let value;
          if (names.includes('homeContent')) value = { class: [{ type_id: '1', type_name: '电影' },{type_id:'docs',type_name:'纪录片'},{type_id:'show',type_name:'综艺'}] };
          else if (names.includes('categoryContent')) value = { pagecount: 1, list: [{ vod_id: 'py-1', vod_name: 'Python 测试影片', vod_pic: 'https://img.example.test/py.jpg' }] };
          else if (names.includes('searchContent')) value = { pagecount: 1, list: [{ vod_id: 'py-2', vod_name: 'Python 搜索结果' }] };
          else if (names.includes('detailContent')) value = { list: [{ vod_id: args[0][0], vod_name: 'Python 详情', vod_content: '简介', vod_play_from: '主线', vod_play_url: '第1集$https://media.example.test/py.m3u8' }] };
          else if (names.includes('playerContent')) value = { url: { values: [{ n: '自动', v: args[1] }], position: 0 }, header: { Referer: 'https://python.example.test/' } };
          else value = {};
          return `${RESULT_MARKER}${JSON.stringify(value)}\n`;
        }
        if (code.startsWith('print(') && code.includes('__marco_export_local()')) {
          return RESULT_MARKER + '{"saved":"fixture"}';
        }
        return '';
      },
      destroyCPythonSession: async () => { destroyedSessions += 1; },
    };
  }
  if (request === '../source-script-url') {
    return { isRemoteScriptPath: (value) => /\.py(?:$|[?#])/i.test(value), resolveSourceScriptUrl: async () => new URL('https://example.test/spider.py') };
  }
  return originalLoad.call(this, request, parent, isMain);
};

const originalFetch = global.fetch;
global.fetch = async () => ({ ok: true, headers: { get: () => '120' }, text: async () => pythonScript });

function source(id = 1, overrides = {}) {
  return {
    id, subscription_id: 1, site_key: `py-${id}`, name: `Python 测试源 ${id}`,
    api: 'https://example.test/spider.py', site_type: 3, api_kind: 'python',
    searchable: 1, quick_search: 1, filterable: 1,
    ext_json: JSON.stringify('extension-token'),
    raw_json: JSON.stringify({ header: { Authorization: 'Bearer python' } }),
    sort_order: 0, ...overrides,
  };
}

async function testBootstrapOnHostPython() {
  const sourceText = fs.readFileSync(path.join(root, 'src/services/source-adapters/python-spider-adapter.ts'), 'utf8');
  const match = sourceText.match(/const PYTHON_COMPATIBILITY_BOOTSTRAP = String\.raw`([\s\S]*?)\n`;/);
  assert.ok(match, 'Python compatibility bootstrap must be available for the CPython package test');
  const bootstrap = match[1] + require('../src/services/source-adapters/python-html.ts').pythonHtml;
  const spider = String.raw`
from base.spider import Spider
import requests
from requests.exceptions import HTTPError
from requests.sessions import Session

class DemoSpider(Spider):
    def init(self, extend=''):
        self.extend = extend
    def homeContent(self, filter=True):
        result = self.net.req('https://api.example.test/home', {'headers': {'X-From-Net': 'yes'}})
        return {'class': [{'type_id': '1', 'type_name': '电影' if result.code == 200 else '错误'}], 'extension': self.extend}
    def categoryContent(self, tid, pg, filter, extend):
        return {'pagecount': 1, 'list': [{'vod_id': '1', 'vod_name': '测试影片'}]}
    def searchContent(self, key, quick, pg='1'):
        return {'pagecount': 1, 'list': [{'vod_id': '2', 'vod_name': key, 'quick': quick}]}
    def detailContent(self, ids):
        return {'list': [{'vod_id': ids[0], 'vod_name': '详情', 'vod_play_from': '主线', 'vod_play_url': '第1集$https://media.example.test/a.m3u8'}]}
    def playerContent(self, flag, video_id, vip_flags):
        return {'url': video_id}
    def play(self, flag, video_id):
        return {'url': video_id}

spider = DemoSpider()
`;
  const spider64 = Buffer.from(spider, 'utf8').toString('base64');
  const harness = `${bootstrap}\n` + String.raw`
import urllib.request as _urlrequest
class _FakeHeaders:
    def items(self): return [('Content-Type', 'application/json'), ('X-Server', 'test'), ('Set-Cookie', 'sid=abc; Path=/')]
class _FakeResponse:
    status = 200
    headers = _FakeHeaders()
    def read(self, size=-1): return b'{"code":42}'
    def geturl(self): return 'https://api.example.test/home'
    def __enter__(self): return self
    def __exit__(self, *args): return False
_last_request = None
def _fake_urlopen(request, **kwargs):
    global _last_request
    _last_request = request
    return _FakeResponse()
_urlrequest.urlopen = _fake_urlopen
__marco_set_default_headers({'X-Default': 'yes'})
import base64 as _b64
script_text = _b64.b64decode('` + spider64 + String.raw`').decode('utf-8')
__marco_load_script(script_text, 'https://example.test/spider.py', 'extension-token')
assert __marco_spider.extend == 'extension-token'
home = __marco_call(['homeContent'], [True])
assert json.loads(home)['class'][0]['type_name'] == '电影'
assert json.loads(home)['extension'] == 'extension-token'
category = __marco_call(['categoryContent'], ['1', '2', True, {'area': '日本'}])
assert json.loads(category)['list'][0]['vod_id'] == '1'
search = __marco_call(['searchContent'], ['关键词', True, '3'])
_marco_zip_files.update({'pkg/helper.py': 'from .data import value', 'pkg/data.py': 'value = 42'})
__marco_install_zip('pkg/main.py')
from .helper import value as zip_value
assert zip_value == 42
_marco_zip_files['pkg/data.json'] = '{"ok":true}'
assert json.load(open('./data.json'))['ok']
assert open('zip:/pkg/data.json','rb').read() == b'{"ok":true}'
_marco_zip_files.update({
    'pkg/lib/__init__.py': 'label = open("labels/names.txt").read()',
    'pkg/lib/labels/names.txt': 'package resource',
})
from . import lib
from importlib.resources import files
import pkgutil
assert lib.label == 'package resource'
assert files(lib).joinpath('labels', 'names.txt').read_text() == 'package resource'
assert pkgutil.get_data(lib.__name__, 'labels/names.txt') == b'package resource'
_marco_zip_files.update({
    'pkg/vendor/helperzip/__init__.py': 'from .formatting import value',
    'pkg/vendor/helperzip/formatting.py': 'value = "vendored"',
    'pkg/vendor/helperzip-1.4.0.dist-info/METADATA': 'Name: HelperZip\nVersion: 1.4.0\n',
    'pkg/vendor/combinedzip/first.py': 'value = 1',
    'lib/combinedzip/second.py': 'value = 2',
})
import helperzip, combinedzip.first, combinedzip.second
assert helperzip.value == 'vendored'
assert combinedzip.first.value + combinedzip.second.value == 3
from importlib.metadata import distribution, version
assert version('helperzip') == '1.4.0'
assert distribution('HelperZip').locate_file('helperzip/formatting.py').read_text() == 'value = "vendored"'
try: open('../../outside')
except FileNotFoundError: pass
else: raise AssertionError('unexpected ZIP escape')
ext_url = 'https://local-spider.invalid/__ext__/test.json'
_marco_zip_ext[ext_url] = '{"ok":true}'
assert _marco_http_request('GET', ext_url).json() == {'ok': True}
assert _marco_http_request('POST', ext_url).status_code == 405
assert json.loads(__marco_call(['missing', 'play'], ['line', 'https://media.example.test/a.m3u8', []]))['url'].endswith('/a.m3u8')
assert json.loads(search)['list'][0]['quick'] is True
response = requests.Session()
response.headers['X-Session'] = 'session-header'
request_result = response.get('https://api.example.test/request', params={'page': 2})
assert request_result.status_code == 200
assert request_result.json()['code'] == 42
assert request_result.headers['X-Server'] == 'test'
assert response.cookies['sid'] == 'abc'
assert response.get('https://api.example.test/next').status_code == 200
assert 'sid=abc' in _last_request.get_header('Cookie')
response.get('https://other.example.test/next')
assert 'sid=abc' not in (_last_request.get_header('Cookie') or '')
net_text = __marco_spider.net.get('https://api.example.test/body')
assert json.loads(net_text)['code'] == 42
assert spider.fetch('https://api.example.test/fetch') == '{"code":42}'
fetched = spider.fetch('https://api.example.test/filter',params={'p':2})
assert fetched.status_code == 200 and fetched.text == '{"code":42}' and fetched.json()['code']==42
assert fetched.content == b'{"code":42}' and 'p=2' in _last_request.full_url
assert spider.post('https://api.example.test/api',json={'q':'value'}).json()['code']==42
assert json.loads(_last_request.data) == {'q':'value'}
try: spider.fetch('file:///untrusted')
except requests.exceptions.InvalidURL: pass
else: raise AssertionError('local path accepted by HTTP shim')
from lxml import etree
from lxml.html import fromstring
doc = '<html><body><ul class="group panel"><li><a title="First" href="/a"><b>首</b> 集</a><img data-src="/pic"></li><li><a title="Next" href="/b">第二集</a></li></ul></body></html>'
tree = spider.html(doc)
assert tree.xpath('//ul[contains(@class, "panel")]/li/a/@href') == ['/a','/b']
assert tree.xpath('//a[starts-with(@href,"/") and @title="Next"]/text()') == ['第二集']
assert tree.xpath('//li[last()]/a/@title') == ['Next']
assert tree.xpath('normalize-space(//li[1]/a)') == '首 集'
assert tree.xpath('//li[1]/a//text()') == ['首',' 集']
assert tree.xpath('(//li)[2]/a/@href') == ['/b']
assert tree.xpath('count(//li)') == 2
assert tree.xpath('//a')[0].getparent().tag == 'li'
assert etree.HTML(doc).xpath('//li')[0].xpath('./img/@data-src') == ['/pic']
assert fromstring(doc.encode('utf-8')).xpath('//ul[@class="group panel"]/li/a')[1].text_content() == '第二集'
assert etree.HTML(doc).xpath('//a[@href="/a"]')[0].get('title') == 'First'
assert spider.cleanText('<p> Hello &amp; world </p>') == 'Hello & world'
assert spider.regStr(r'id=(\d+)', 'id=25') == '25'
spider.setCache('k', 'v')
assert spider.getCache('k') == 'v'
spider.delCache('k')
assert spider.getCache('k') is None
spider.setCache('saved', {'test': '电影'})
snapshot = __marco_export_local()
assert json.loads(snapshot) == {'saved': {'test':'电影'}}
spider.setCache('bad', object())
assert __marco_export_local() == 'null'
spider.delCache('bad')
spider.setCache('large', 'a' * 65536)
assert __marco_export_local() == 'null'
spider.delCache('large')
__marco_restore_local({})
assert spider.getCache('saved') is None
__marco_restore_local(json.loads(snapshot))
assert spider.getCache('saved') == {'test':'电影'}
__marco_destroy()
__marco_restore_modules()
assert '_marco_zip.pkg.helper' not in sys.modules
assert 'lxml.etree' not in sys.modules and 'lxml.html' not in sys.modules
print('PYTHON_BOOTSTRAP_OK')
`;
  const python = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
  const result = spawnSync(python, ['-X','utf8','-'], { input:harness, encoding: 'utf8', timeout: 15000 });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.match(result.stdout, /PYTHON_BOOTSTRAP_OK/);
}

function testRemotePythonDependencies() {
  const text = fs.readFileSync(path.join(root, 'src/services/source-adapters/python-spider-adapter.ts'), 'utf8');
  const bootstrap = text.match(/const PYTHON_COMPATIBILITY_BOOTSTRAP = String\.raw`([\s\S]*?)\n`/)[1];
  const harness = bootstrap + '\n' + String.raw`
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from collections import Counter
hits = Counter()
headers_seen = []
routes = {
    '/entry/helper.py': 'from .nested import value',
    '/entry/nested.py': 'value = 42',
    '/entry/unique_remote_simple.py': 'message = "absolute"',
    '/entry/unique_remote_pkg/__init__.py': None,
    '/moved/unique_remote_pkg/__init__.py': 'from .worker import label',
    '/moved/unique_remote_pkg/worker.py': 'label = "redirected"',
    '/entry/unique_remote_bad.py': '<html>bad</html>',
    '/entry/unique_remote_oversize.py': 'x' * (2 * 1024 * 1024 + 2),
    '/entry/unique_remote_redirect.py': None,
}
class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        hits[self.path] += 1
        headers_seen.append(dict(self.headers))
        if self.path == '/entry/unique_remote_pkg/__init__.py':
            self.send_response(302)
            self.send_header('Location', '/moved/unique_remote_pkg/__init__.py')
            self.end_headers()
            return
        if self.path == '/entry/unique_remote_redirect.py':
            self.send_response(302)
            self.send_header('Location', 'file:///should-not-read.py')
            self.end_headers()
            return
        if self.path not in routes:
            self.send_response(404)
            self.end_headers()
            return
        body = routes[self.path].encode('utf-8')
        self.send_response(200)
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)
    def log_message(self, *args): pass

server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
thread = threading.Thread(target=server.serve_forever, daemon=True)
thread.start()
try:
    url = 'http://127.0.0.1:%s/entry/main.py' % server.server_port
    __marco_set_default_headers({'Authorization': 'secret', 'Cookie': 'secret', 'X-Api-Key': 'secret', 'User-Agent': 'marco-test'})
    __marco_load_script('from .helper import value\nimport unique_remote_pkg\nclass Spider:\n def homeContent(self): return {"value": value, "label": unique_remote_pkg.label}', url, '')
    assert json.loads(__marco_call(['homeContent'], [])) == {'value': 42, 'label': 'redirected'}
    from .helper import value
    assert value == 42
    import unique_remote_simple
    assert unique_remote_simple.message == 'absolute'
    assert hits['/entry/unique_remote_simple.py'] == 1
    unavailable_stdlib = 'posix' if os.name == 'nt' else 'winreg'
    before = sum(hits.values())
    try: __import__(unavailable_stdlib)
    except ImportError: pass
    assert sum(hits.values()) == before
    assert hits['/entry/helper.py'] == 1
    assert hits['/moved/unique_remote_pkg/worker.py'] == 1
    assert all('Authorization' not in h and 'Cookie' not in h and 'X-Api-Key' not in h for h in headers_seen)
    assert all(h.get('User-Agent') == 'marco-test' for h in headers_seen)
    for name in ('unique_remote_bad', 'unique_remote_oversize', 'unique_remote_redirect', 'unique_remote_not_found'):
        try: __import__(name)
        except ImportError: pass
        else: raise AssertionError('invalid remote dependency accepted: ' + name)
        assert name not in sys.modules
    __marco_destroy()
    __marco_restore_modules()
    assert '_marco_remote' not in sys.modules
    assert '_marco_remote.helper' not in sys.modules
    assert 'unique_remote_simple' not in sys.modules
    assert 'unique_remote_pkg' not in sys.modules
    assert 'unique_remote_pkg.worker' not in sys.modules
    assert _marco_remote_finder not in sys.meta_path
    print('REMOTE_PYTHON_OK')
finally:
    server.shutdown()
    server.server_close()
`;
  const python = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
  const result = spawnSync(python, ['-X', 'utf8', '-'], { input: harness, encoding: 'utf8', timeout: 30000 });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.match(result.stdout, /REMOTE_PYTHON_OK/);
}

async function main() {
  await testBootstrapOnHostPython();
  testRemotePythonDependencies();
  const { pythonSpiderAdapter } = require(path.join(root, 'src/services/source-adapters/python-spider-adapter.ts'));
  pythonScript = 'class Spider: pass';
  const record = source();

  const categories = await pythonSpiderAdapter.getCategories(record);
  assert.deepEqual(categories.map(x=>x.id),['1','docs','show']);
  assert.ok(adapterCalls.some((call) => call.code.includes("__marco_load_script(") && call.code.includes('extension-token')));

  const catalog = await pythonSpiderAdapter.getCatalog(record, { categoryId: '1', page: 2, filters: { area: '日本' } });
  assert.equal(catalog.items[0].title, 'Python 测试影片');
  assert.ok(adapterCalls.some(call => call.code.startsWith('__marco_restore_local(') && call.code.includes('saved') && call.code.includes('fixture')));

  assert.ok(invocations.some((call) => call.names.includes('categoryContent') && JSON.stringify(call.args) === JSON.stringify(['1', '2', true, { area: '日本' }])));

  const search = await pythonSpiderAdapter.search(record, { keyword: '关键词', page: 3 });
  assert.equal(search.items[0].title, 'Python 搜索结果');
  assert.ok(invocations.some((call) => call.names.includes('searchContent') && JSON.stringify(call.args) === JSON.stringify(['关键词', true, '3'])));

  const noQuick = source(2, { quick_search: 0, filterable: 0 });
  const beforeNewSource = adapterCalls.length;
  await pythonSpiderAdapter.search(noQuick, { keyword: '普通搜索' });
  assert.ok(adapterCalls.slice(beforeNewSource).some(call => call.code.startsWith('__marco_restore_local(') && !call.code.includes('fixture')));

  assert.ok(invocations.some((call) => call.names.includes('searchContent') && JSON.stringify(call.args) === JSON.stringify(['普通搜索', false, '1'])));

  const detail = await pythonSpiderAdapter.getDetail(record, catalog.items[0]);
  assert.equal(detail.title, 'Python 详情');
  assert.equal(detail.episodes.length, 1);
  const playback = await pythonSpiderAdapter.getPlayback(record, detail.episodes[0]);
  assert.equal(playback.url, 'https://media.example.test/py.m3u8');
  assert.equal(playback.headers.Authorization, 'Bearer python');
  assert.equal(playback.headers.Referer, 'https://python.example.test/');

  const fetchBefore = global.fetch;
  global.fetch = async () => { throw new Error('本地脚本不得发起下载'); };
  try {
    const local = source(3, { api:'https://local-spider.invalid/local.py',
      local_script_text:'class LocalOnlySpider: pass', ext_json:JSON.stringify('/rules/source.json'),
      subscription_config_origin_url:'https://feed.test/config.json' });
    assert.ok((await pythonSpiderAdapter.getCategories(local)).length);
    assert.ok(adapterCalls.some(call => call.code.includes('__marco_load_script(') &&
      call.code.includes('LocalOnlySpider') && call.code.includes('https://feed.test/rules/source.json')));
  } finally {
    global.fetch = fetchBefore;
  }

  assert.equal(destroyedSessions, sessionCounter, 'every CPython session should be destroyed');
  console.log('阶段 4 Python Spider 适配测试通过：23 项断言（含本地 Python 兼容层运行测试）');
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
}).finally(() => {
  global.fetch = originalFetch;
  Module._load = originalLoad;
});
