import { mediaResult, playbackPayload } from './playback-payload';
import { pythonHtml } from './python-html';
import { readMovieAliases, readMovieFields } from '../movie-identity';
import { downloadSpiderScript } from './script-download';
import { sourceCategories, categoryAliases } from './source-categories';
import { SourceCache } from './source-cache';
import { resolveSourceHttpUrl } from '../source-http-url';
import { spiderFilters } from './spider-filters';
import { serializeSpiderExtension } from './spider-extension';
import type { MovieSourceRecord } from '../../types/subscription';
import type {
  MovieCategory,
  MovieCategoryId,
  MovieDetail,
  MovieEpisode,
  MovieItem,
  MovieListResult,
  MovieQuery,
  MovieSourceAdapter,
  PlaybackResult,
  SourceCapabilities,
} from '../../types/source-adapter';
import {
  createCPythonSession,
  isCPythonNativeAvailable,
  destroyCPythonSession,
  evaluateCPython,
} from '../script-runtimes/python-runtime';
import { isRemoteScriptPath, resolveSourceScriptUrl } from '../source-script-url';

type JsonRecord = Record<string, unknown>;
type ScriptCacheEntry = { api: string; extJson: string | null; expiresAt: number; script: string; url: URL };

const SCRIPT_MAX_SIZE = 2 * 1024 * 1024;
const SCRIPT_CACHE_TTL_MS = 5 * 60 * 1000;
const SCRIPT_TIMEOUT_MS = 30_000;
const SCRIPT_DOWNLOAD_TIMEOUT_MS = 15_000;
const RESULT_MARKER = '__MARCO_PYTHON_RESULT__';

const localCache = new SourceCache<JsonRecord>(24);
const scriptCache = new SourceCache<ScriptCacheEntry>(12);
const scriptUrlCache = new SourceCache<URL>();
const filterCache = new SourceCache<unknown>();
const categoryCache = new SourceCache<Map<MovieCategoryId, string>>();

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readString(value: unknown): string | null {
  if (typeof value === 'string' && value.trim()) return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return null;
}

function readNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function parseJson(value: string | null | undefined): unknown {
  if (!value) return null;
  try { return JSON.parse(value) as unknown; } catch { return null; }
}

function sourceRaw(source: MovieSourceRecord): JsonRecord {
  const parsed = parseJson(source.raw_json);
  return isRecord(parsed) ? parsed : {};
}

function configuredHeaders(source: MovieSourceRecord): Record<string, string> {
  const raw = sourceRaw(source);
  const value = raw.headers ?? raw.header;
  const headers: Record<string, string> = {};
  if (isRecord(value)) {
    for (const [key, item] of Object.entries(value)) {
      const text = readString(item);
      if (text) headers[key] = text;
    }
  } else if (typeof value === 'string') {
    for (const part of value.split('#')) {
      const separator = part.indexOf('$');
      if (separator > 0) headers[part.slice(0, separator).trim()] = part.slice(separator + 1).trim();
    }
  }
  return headers;
}

function requestHeaders(source: MovieSourceRecord): Record<string, string> {
  return {
    Accept: 'text/x-python, application/octet-stream, text/plain, */*',
    'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1',
    ...configuredHeaders(source),
  };
}

function pythonScriptPath(source: MovieSourceRecord): string {
  const ext = parseJson(source.ext_json);
  return /^py_/i.test(source.api) && typeof ext === 'string' ? ext.trim() : source.api;
}

async function loadScript(source: MovieSourceRecord): Promise<string> {
  const cached = scriptCache.get(source);
  if (cached && cached.api === source.api && cached.extJson === source.ext_json && cached.expiresAt > Date.now()) {
    scriptUrlCache.set(source, cached.url);
    return cached.script;
  }
  const path = pythonScriptPath(source);
  if (!source.local_script_text && (!isRemoteScriptPath(path) || !/\.py(?:$|[?#])/i.test(path))) {
    throw new Error(`Python 片源「${source.name}」必须指向独立的 .py 脚本文件；csp_ 类名和 JAR 文件不能作为 Python 脚本执行。`);
  }

  const scriptUrl = await resolveSourceScriptUrl({ ...source, api: path });
  const { script, url } = source.local_script_text
    ? { script: source.local_script_text, url: scriptUrl }
    : await downloadSpiderScript(scriptUrl, requestHeaders(source), 'Python Spider', SCRIPT_MAX_SIZE, SCRIPT_DOWNLOAD_TIMEOUT_MS);
  scriptUrlCache.set(source, url);
  scriptCache.set(source, { api: source.api, extJson: source.ext_json, expiresAt: Date.now() + SCRIPT_CACHE_TTL_MS, script, url });
  return script;
}

function pyString(value: string): string {
  return JSON.stringify(value);
}

function getPythonSpiderExtension(source: MovieSourceRecord): string {
  return serializeSpiderExtension(source);
}

const PYTHON_COMPATIBILITY_BOOTSTRAP = String.raw`
import sys, types, json, time, re, base64, html, os, inspect
import urllib.request as _urlrequest
import urllib.parse as _urlparse
import urllib.error as _urlerror
import ssl as _ssl
import email.utils as _email_utils
import datetime as _datetime

_marco_modules = {key: sys.modules.get(key) for key in ('requests', 'requests.exceptions', 'requests.adapters', 'requests.sessions', 'requests.cookies', 'requests.utils', 'requests.models', 'urllib3', 'base', 'base.spider', 'utils')}
def __marco_restore_modules():
    for key, previous in _marco_modules.items():
        if previous is None: sys.modules.pop(key, None)
        else: sys.modules[key] = previous

class _MarcoRequestException(Exception): pass
class _MarcoHTTPError(_MarcoRequestException): pass
class _MarcoConnectionError(_MarcoRequestException): pass
class _MarcoTimeout(_MarcoRequestException): pass
class _MarcoSSLError(_MarcoConnectionError): pass
class _MarcoInvalidURL(_MarcoRequestException, ValueError): pass

class _MarcoCookies(dict):
    def get_dict(self): return dict(self)
    def set(self, name, value, **kwargs): self[str(name)] = str(value)

class _MarcoResponse:
    def __init__(self, body=b'', status=200, headers=None, url=''):
        self.content = body if isinstance(body, bytes) else str(body).encode('utf-8')
        self.status_code = int(status)
        self.status = self.status_code
        self.code = self.status_code
        self.headers = dict(headers or {})
        self.url = url
        self.encoding = 'utf-8'
        for key, value in self.headers.items():
            if str(key).lower() == 'content-type':
                match = re.search(r'charset=([^;\s]+)', str(value), re.I)
                if match: self.encoding = match.group(1).strip('\"\'')
        self.ok = 200 <= self.status_code < 400
        self.error = not self.ok
        self.body = self.content
        self.cookies = _MarcoCookies()
        self.history = []
        self.elapsed = _datetime.timedelta(0)
        for key, value in self.headers.items():
            if str(key).lower() == 'set-cookie':
                from http.cookies import SimpleCookie
                cookie = SimpleCookie()
                try:
                    cookie.load(str(value))
                    self.cookies.update({name: morsel.value for name, morsel in cookie.items()})
                except Exception:
                    pass
    @property
    def text(self):
        try: return self.content.decode(self.encoding or 'utf-8', errors='replace')
        except LookupError: return self.content.decode('utf-8', errors='replace')
    def json(self): return json.loads(self.text)
    def raise_for_status(self):
        if not self.ok: raise _MarcoHTTPError('HTTP %s: %s' % (self.status_code, self.url))
    def iter_content(self, chunk_size=8192):
        for start in range(0, len(self.content), max(1, chunk_size)):
            yield self.content[start:start + chunk_size]
    def iter_lines(self, chunk_size=512, decode_unicode=False):
        for part in self.content.splitlines():
            yield part.decode(self.encoding, errors='replace') if decode_unicode else part
    def __repr__(self): return '<Response [%s]>' % self.status_code
    def __enter__(self): return self
    def __exit__(self, *args): pass
    def close(self): pass
    def __bool__(self): return self.ok

class _MarcoFetchedText(str):
    def __new__(cls, response):
        instance = str.__new__(cls, response.text)
        instance._response = response
        return instance
    def __getattr__(self,name): return getattr(self._response,name)
    @property
    def encoding(self): return self._response.encoding
    @encoding.setter
    def encoding(self,value): self._response.encoding = value

def _marco_ssl_context():
    bundle = os.path.join(os.path.dirname(sys.prefix), 'marco-media-ca.crt')
    return _ssl.create_default_context(cafile=bundle) if os.path.isfile(bundle) else None

def _marco_http_request(method, url, params=None, data=None, json_data=None, headers=None, timeout=12, verify=True, **kwargs):
    parts = _urlparse.urlsplit(str(url))
    if parts.scheme not in ('http','https') or not parts.hostname or parts.username or parts.password:
        raise _MarcoInvalidURL('Only HTTP(S) addresses without embedded credentials are supported')
    if isinstance(timeout, (tuple, list)):
        timeout = timeout[-1] if timeout else 12
    if json_data is None and 'json' in kwargs:
        json_data = kwargs.pop('json')
    if params:
        parts = _urlparse.urlsplit(str(url))
        current = _urlparse.parse_qsl(parts.query, keep_blank_values=True)
        if isinstance(params, dict):
            extra = []
            for key, value in params.items():
                values = value if isinstance(value, (tuple, list)) else [value]
                extra.extend((key, item) for item in values if item is not None)
        else:
            extra = list(params)
        url = _urlparse.urlunsplit((parts.scheme, parts.netloc, parts.path, _urlparse.urlencode(current + extra), parts.fragment))
    request_headers = {'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15'}
    request_headers.update({str(k): str(v) for k, v in __marco_default_headers.items()})
    if headers: request_headers.update({str(k): str(v) for k, v in headers.items()})
    body = None
    if json_data is not None:
        body = json.dumps(json_data, ensure_ascii=False).encode('utf-8')
        request_headers.setdefault('Content-Type', 'application/json')
    elif data is not None:
        if isinstance(data, dict):
            body = _urlparse.urlencode(data, doseq=True).encode('utf-8')
            request_headers.setdefault('Content-Type', 'application/x-www-form-urlencoded')
        elif isinstance(data, str): body = data.encode('utf-8')
        elif isinstance(data, (bytearray, memoryview)): body = bytes(data)
        else: body = data
    req = _urlrequest.Request(str(url), data=body, headers=request_headers, method=str(method).upper())
    context = _marco_ssl_context() if parts.scheme == 'https' else None
    try:
        with _urlrequest.urlopen(req, timeout=min(max(float(timeout or 12), 1), 20), context=context) as response:
            response_body = response.read(12 * 1024 * 1024 + 1)
            if len(response_body) > 12 * 1024 * 1024: raise ValueError('HTTP response exceeds 12 MiB')
            return _MarcoResponse(response_body, response.status, dict(response.headers.items()), response.geturl())
    except _urlerror.HTTPError as error:
        response_body = error.read(12 * 1024 * 1024 + 1)
        if len(response_body) > 12 * 1024 * 1024: raise ValueError('HTTP response exceeds 12 MiB')
        return _MarcoResponse(response_body, error.code, dict(error.headers.items()) if error.headers else {}, error.geturl())
    except TimeoutError as error: raise _MarcoTimeout(str(error)) from error
    except _urlerror.URLError as error:
        if isinstance(error.reason, TimeoutError): raise _MarcoTimeout(str(error)) from error
        if isinstance(error.reason, _ssl.SSLError): raise _MarcoSSLError(str(error)) from error
        raise _MarcoConnectionError(str(error)) from error

def _marco_get(url, **kwargs): return _marco_http_request('GET', url, **kwargs)
def _marco_post(url, **kwargs): return _marco_http_request('POST', url, **kwargs)

class _MarcoRequestsSession:
    def __init__(self):
        self.headers = {}
        self.cookies = _MarcoCookies()
        self._scoped = {}
        self.params = {}
        self.verify = True
        self.auth = None
        self.proxies = {}
    def request(self, method, url, **kwargs):
        merged_headers = dict(self.headers)
        merged_headers.update(kwargs.pop('headers', {}) or {})
        params = dict(self.params)
        params.update(kwargs.pop('params', {}) or {})
        parts = _urlparse.urlsplit(str(url))
        host = (parts.hostname or '').lower()
        path = parts.path or '/'
        cookies = {k:v for k,v in self.cookies.items() if k not in self._scoped}
        for name, (domain, cookie_path, secure, host_only, expires) in self._scoped.items():
            if name in self.cookies and (host == domain or (not host_only and host.endswith('.'+domain))) and (path == cookie_path or path.startswith(cookie_path.rstrip('/')+'/')) and (not secure or parts.scheme == 'https') and (expires is None or expires > time.time()):
                cookies[name] = self.cookies[name]
        cookies.update(kwargs.pop('cookies', {}) or {})
        if cookies:
            cookie_text = '; '.join('%s=%s' % (k, v) for k, v in cookies.items())
            merged_headers['Cookie'] = '; '.join(x for x in [merged_headers.get('Cookie', ''), cookie_text] if x)
        if self.auth and 'Authorization' not in merged_headers:
            user, password = self.auth if isinstance(self.auth, (tuple, list)) else (self.auth, '')
            token = base64.b64encode((str(user) + ':' + str(password)).encode('utf-8')).decode('ascii')
            merged_headers['Authorization'] = 'Basic ' + token
        kwargs.setdefault('verify', self.verify)
        response = _marco_http_request(method, url, params=params, headers=merged_headers, **kwargs)
        from http.cookies import SimpleCookie
        response_host = (_urlparse.urlsplit(response.url).hostname or host).lower()
        response_path = _urlparse.urlsplit(response.url).path or '/'
        for key, value in response.headers.items():
            if str(key).lower() != 'set-cookie': continue
            parsed = SimpleCookie()
            try: parsed.load(str(value))
            except Exception: continue
            for name, morsel in parsed.items():
                domain = (morsel['domain'] or response_host).lstrip('.').lower()
                if response_host != domain and not response_host.endswith('.'+domain): continue
                cookie_path = morsel['path'] or response_path.rsplit('/',1)[0] or '/'
                expires = None
                try:
                    if morsel['max-age']: expires = time.time() + int(morsel['max-age'])
                    elif morsel['expires']: expires = _email_utils.parsedate_to_datetime(morsel['expires']).timestamp()
                except Exception: pass
                if expires is not None and expires <= time.time():
                    self.cookies.pop(name,None); self._scoped.pop(name,None); continue
                self.cookies[name] = morsel.value
                self._scoped[name] = (domain,cookie_path,bool(morsel['secure']),not bool(morsel['domain']),expires)
        return response
    def get(self, url, **kwargs): return self.request('GET', url, **kwargs)
    def post(self, url, **kwargs): return self.request('POST', url, **kwargs)
    def put(self, url, **kwargs): return self.request('PUT', url, **kwargs)
    def delete(self, url, **kwargs): return self.request('DELETE', url, **kwargs)
    def patch(self, url, **kwargs): return self.request('PATCH', url, **kwargs)
    def head(self, url, **kwargs): return self.request('HEAD', url, **kwargs)
    def options(self, url, **kwargs): return self.request('OPTIONS', url, **kwargs)
    def close(self): return None
    def mount(self, prefix, adapter): return None
    def __enter__(self): return self
    def __exit__(self, *args): self.close()

_requests = types.ModuleType('requests')
_requests.request = _marco_http_request
_requests.get = _marco_get
_requests.post = _marco_post
_requests.put = lambda url, **kwargs: _marco_http_request('PUT', url, **kwargs)
_requests.delete = lambda url, **kwargs: _marco_http_request('DELETE', url, **kwargs)
_requests.patch = lambda url, **kwargs: _marco_http_request('PATCH', url, **kwargs)
_requests.head = lambda url, **kwargs: _marco_http_request('HEAD', url, **kwargs)
_requests.options = lambda url, **kwargs: _marco_http_request('OPTIONS', url, **kwargs)
_requests.Session = _MarcoRequestsSession
_requests.Response = _MarcoResponse
_requests.__version__ = 'marco-compat'
_requests.exceptions = types.ModuleType('requests.exceptions')
for _name, _value in {'RequestException':_MarcoRequestException,'HTTPError':_MarcoHTTPError,'ConnectionError':_MarcoConnectionError,'Timeout':_MarcoTimeout,'SSLError':_MarcoSSLError,'InvalidURL':_MarcoInvalidURL}.items(): setattr(_requests.exceptions,_name,_value)
_requests.adapters = types.ModuleType('requests.adapters')
_requests.adapters.HTTPAdapter = type('HTTPAdapter', (), {'__init__': lambda self, *args, **kwargs: None})
_requests.sessions = types.ModuleType('requests.sessions'); _requests.sessions.Session = _MarcoRequestsSession
_requests.cookies = types.ModuleType('requests.cookies'); _requests.cookies.RequestsCookieJar = _MarcoCookies
_requests.utils = types.ModuleType('requests.utils'); _requests.utils.quote = _urlparse.quote; _requests.utils.unquote = _urlparse.unquote
_requests.models = types.ModuleType('requests.models'); _requests.models.Response = _MarcoResponse
for _sub in ('exceptions','adapters','sessions','cookies','utils','models'): sys.modules['requests.'+_sub] = getattr(_requests,_sub)
_urllib3 = types.ModuleType('urllib3')
_urllib3.disable_warnings = lambda *args, **kwargs: None
_requests.packages = types.SimpleNamespace(urllib3=_urllib3)
sys.modules['requests'] = _requests
sys.modules['urllib3'] = _urllib3

class _MarcoNet:
    def req(self, url, options=None):
        options = dict(options or {})
        method = options.pop('method', 'GET')
        params = options.pop('params', None)
        headers = options.pop('headers', None)
        data = options.pop('data', None)
        json_data = options.pop('json', None)
        timeout = options.pop('timeout', 12)
        verify = options.pop('verify', True)
        return _marco_http_request(method, url, params=params, data=data, json_data=json_data, headers=headers, timeout=timeout, verify=verify, **options)
    def json(self, url, options=None):
        response = self.req(url, options)
        if response.error: raise RuntimeError('HTTP %s: %s' % (response.code, response.url))
        try: return response.json()
        except Exception as error: raise ValueError('Invalid JSON response: %s' % error)
    def get(self, url, headers=None):
        return self.req(url, {'method': 'GET', 'headers': headers or {}}).text
    def post(self, url, data=None, headers=None):
        return self.req(url, {'method': 'POST', 'data': data, 'headers': headers or {}}).text

class _MarcoSpider:
    def __init__(self): self.extend = ''; self.header = {}; self.net = _MarcoNet(); self.local = _marco_local_store
    def init(self, extend=''): self.extend = '' if extend is None else str(extend)
    def getName(self): return self.__class__.__name__
    def getDependence(self): return []
    def isVideoFormat(self, url): return str(url).lower().split('?')[0].endswith(('.m3u8','.mp4','.m4v','.mov','.ts','.mkv','.webm'))
    def manualVideoCheck(self): return False
    def fetch(self, url, headers=None, timeout=12, **kwargs):
        return _MarcoFetchedText(self.net.req(url, dict(kwargs, headers=headers or self.header, timeout=timeout)))
    def post(self, url, data=None, headers=None, timeout=12, **kwargs):
        return _MarcoFetchedText(self.net.req(url, dict(kwargs, method='POST', data=data, headers=headers or self.header, timeout=timeout)))
    def html(self, value, headers=None, timeout=12):
        if isinstance(value, str) and value.strip().startswith(('http://','https://')):
            return self.fetch(value, headers, timeout)
        return _html_document(value)
    def getRegex(self, pattern, text, group=1): return self.regStr(pattern, text, group)
    def removeHtmlTags(self, value): return self.cleanText(value)
    def action(self, action): return None
    def regStr(self, pattern, text, group=1):
        match = re.search(pattern, str(text), re.S)
        if not match: return ''
        try: return match.group(int(group))
        except Exception: return match.group(0)
    def cleanText(self, value):
        raw = html.unescape(str(value or ''))
        return re.sub(r'\s+', ' ', re.sub(r'<[^>]+>', '', raw)).strip()
    def getCache(self, key, default=None): return self.local.get(str(key), default)
    def setCache(self, key, value): self.local[str(key)] = value; return value
    def delCache(self, key): self.local.pop(str(key), None)


_base = types.ModuleType('base')
_spider_module = types.ModuleType('base.spider')
_spider_module.Spider = _MarcoSpider
_base.spider = _spider_module
_base.__path__ = []
_base.Spider = _MarcoSpider
sys.modules['base'] = _base
sys.modules['base.spider'] = _spider_module

# Small compatibility stubs used by many older Spider files.
_utils = types.ModuleType('utils')
_utils.json = json
_utils.base64 = base64
_utils.html = html
_utils.re = re
_utils.urljoin = _urlparse.urljoin
sys.modules['utils'] = _utils

__marco_spider = None
__marco_default_headers = {}
_marco_local_store = {}

def __marco_restore_local(values):
    _marco_local_store.clear()
    if isinstance(values, dict): _marco_local_store.update(values)

def __marco_export_local():
    # Only bounded, JSON-compatible data can cross isolated session boundaries.
    if len(_marco_local_store) > 64: return 'null'
    try:
        value = json.dumps(_marco_local_store, ensure_ascii=True, allow_nan=False)
        return value if len(value) <= 65536 else 'null'
    except (TypeError, ValueError, RecursionError): return 'null'


def __marco_set_default_headers(headers):
    global __marco_default_headers
    __marco_default_headers = dict(headers or {})

def __marco_load_script(source_text, filename, ext_value):
    global __marco_spider
    namespace = globals()
    namespace['__file__'] = filename
    namespace.setdefault('__name__', '__main__')
    exec(compile(source_text, filename, 'exec'), namespace, namespace)
    candidate = namespace.get('spider')
    if inspect.isclass(candidate): candidate = candidate()
    if candidate is None:
        candidate_class = namespace.get('Spider')
        if inspect.isclass(candidate_class): candidate = candidate_class()
    if candidate is None:
        raise RuntimeError('Python Spider 必须定义 Spider 类或 spider 对象。')
    __marco_spider = candidate
    init_method = getattr(candidate, 'init', None)
    if callable(init_method):
        try:
            inspect.signature(init_method).bind(ext_value)
        except TypeError:
            init_method()
        else:
            init_method(ext_value)
    return True

def __marco_call(method_names, args):
    if __marco_spider is None: raise RuntimeError('Python Spider 尚未初始化。')
    method = None
    for method_name in method_names:
        candidate = getattr(__marco_spider, method_name, None)
        if callable(candidate): method = candidate; break
    if method is None: raise RuntimeError('Python Spider 未实现方法：' + ' / '.join(method_names))
    call_args = list(args)
    try:
        signature = inspect.signature(method)
        parameters = list(signature.parameters.values())
        if not any(p.kind == inspect.Parameter.VAR_POSITIONAL for p in parameters):
            positional = [p for p in parameters if p.kind in (inspect.Parameter.POSITIONAL_ONLY, inspect.Parameter.POSITIONAL_OR_KEYWORD)]
            call_args = call_args[:len(positional)]
    except (TypeError, ValueError): pass
    result = method(*call_args)
    return json.dumps(result, ensure_ascii=False, default=str)

def __marco_destroy():
    if __marco_spider is None: return None
    method = getattr(__marco_spider, 'destroy', None)
    if callable(method): return method()
    return None
`;

function parseRuntimeOutput(output: string): unknown {
  const markerIndex = output.lastIndexOf(RESULT_MARKER);
  if (markerIndex < 0) {
    const diagnostic = output.trim().slice(-1200);
    throw new Error(diagnostic || 'Python Spider 没有返回结果。');
  }
  const jsonText = output.slice(markerIndex + RESULT_MARKER.length).trim().split(/\r?\n/)[0];
  try { return JSON.parse(jsonText) as unknown; } catch {
    throw new Error(`Python Spider 返回了无效 JSON：${jsonText.slice(0, 500)}`);
  }
}

function normalizeResult(value: unknown): unknown {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed) {
      try { return JSON.parse(trimmed) as unknown; } catch { return value; }
    }
  }
  return value;
}

// The embedded interpreter shares sys.modules across session namespaces.
let pythonQueue = Promise.resolve();

async function withSpider<T>(
  source: MovieSourceRecord,
  action: (call: (names: string[], args: unknown[]) => Promise<unknown>) => Promise<T>,
): Promise<T> {
  const run = pythonQueue.then(async () => {
    const script = await loadScript(source);
    const scriptUrl = scriptUrlCache.get(source) ?? await resolveSourceScriptUrl({ ...source, api: pythonScriptPath(source) });
    const sessionId = await createCPythonSession();
    try {
      const bootstrapOutput = await evaluateCPython(sessionId, PYTHON_COMPATIBILITY_BOOTSTRAP + pythonHtml, SCRIPT_TIMEOUT_MS);
      if (bootstrapOutput.trim()) throw new Error(`CPython 初始化输出异常：${bootstrapOutput.slice(-500)}`);
      await evaluateCPython(
        sessionId,
        `__marco_set_default_headers(json.loads(${pyString(JSON.stringify(configuredHeaders(source)))}))`,
        SCRIPT_TIMEOUT_MS,
      );

      await evaluateCPython(sessionId,
        `__marco_restore_local(json.loads(${pyString(JSON.stringify(localCache.get(source) ?? {}))}))`,
        SCRIPT_TIMEOUT_MS,
      );
      const extValue = getPythonSpiderExtension(source);
      const loadCode = `__marco_load_script(${pyString(script)}, ${pyString(scriptUrl.toString())}, ${pyString(extValue)})`;
      await evaluateCPython(sessionId, loadCode, SCRIPT_TIMEOUT_MS).catch(error => {
        scriptCache.delete(source);
        throw error;
      });

      const call = async (names: string[], args: unknown[]) => {
        const code = `print(${pyString(RESULT_MARKER)} + __marco_call(json.loads(${pyString(JSON.stringify(names))}), json.loads(${pyString(JSON.stringify(args))})))`;
        const output = await evaluateCPython(sessionId, code, SCRIPT_TIMEOUT_MS);
        return normalizeResult(parseRuntimeOutput(output));
      };
      const result = await action(call);
      try {
        const snapshot = await evaluateCPython(sessionId,
          `print(${pyString(RESULT_MARKER)} + __marco_export_local())`, 1_000);
        const data = parseRuntimeOutput(snapshot);
        if (isRecord(data) && Object.keys(data).length <= 64 && JSON.stringify(data).length <= 65536) {
          localCache.set(source, data);
        } else {
          localCache.delete(source);
        }
      } catch { /* Cache failure must not invalidate the successful operation. */ }
      return result;
    } finally {
      try { await evaluateCPython(sessionId, '__marco_destroy()', 5_000); } catch { /* cleanup must not hide the Spider result */ }
      try { await evaluateCPython(sessionId, '__marco_restore_modules()', 5_000); } catch { /* bootstrap may have failed */ }
      await destroyCPythonSession(sessionId);
    }
  });
  pythonQueue = run.then(() => undefined, () => undefined);
  return run;
}

function resultRoot(value: unknown): JsonRecord {
  if (!isRecord(value)) return {};
  return isRecord(value.data) ? value.data : value;
}

function resultList(value: unknown): JsonRecord[] {
  if (Array.isArray(value)) return value.filter(isRecord);
  const root = resultRoot(value);
  const list = Array.isArray(root.list) ? root.list
    : Array.isArray(root.vod_list) ? root.vod_list
      : Array.isArray(root.items) ? root.items : [];
  return list.filter(isRecord);
}

function extractCategories(value: unknown): { id: string; name: string }[] {
  const root = resultRoot(value);
  const rows = Array.isArray(root.class) ? root.class
    : Array.isArray(root.classes) ? root.classes
      : Array.isArray(root.category) ? root.category : [];
  return rows.filter(isRecord).map((row) => ({
    id: readString(row.type_id ?? row.id ?? row.typeId) ?? '',
    name: readString(row.type_name ?? row.name ?? row.typeName) ?? '',
  })).filter((row) => row.id && row.name);
}

function mapCategories(values: MovieCategory[]): { categories: MovieCategory[]; ids: Map<MovieCategoryId, string> } {
  const categories = sourceCategories(values);
  return { categories, ids: categoryAliases(categories) };
}

function normalizeItem(source: MovieSourceRecord, row: JsonRecord): MovieItem | null {
  const id = readString(row.vod_id ?? row.id ?? row.vodId ?? row.video_id);
  const title = readString(row.vod_name ?? row.name ?? row.title);
  if (!id || !title) return null;
  const image = readString(row.vod_pic ?? row.pic ?? row.cover ?? row.poster);
  let posterUrl: string | null = null;
  if (image) {
    try { posterUrl = resolveSourceHttpUrl(image, scriptUrlCache.get(source)).toString(); } catch { posterUrl = null; }
  }
  return {
    id, sourceId: source.id, sourceKey: source.site_key, title, posterUrl,
    detailUrl: readString(row.vod_url ?? row.url ?? row.detailUrl),
    year: readString(row.vod_year ?? row.year),
    remarks: readString(row.vod_remarks ?? row.remarks ?? row.note),
  };
}

function parseEpisodes(row: JsonRecord): MovieEpisode[] {
  const playFrom = readString(row.vod_play_from ?? row.play_from) ?? '';
  const playUrl = readString(row.vod_play_url ?? row.play_url) ?? '';
  if (!playUrl && Array.isArray(row.episodes)) {
    return row.episodes.filter(isRecord).map((episode, index) => ({
      id: readString(episode.id) ?? `episode-${index + 1}`,
      name: readString(episode.name ?? episode.title) ?? `第 ${index + 1} 集`,
      url: readString(episode.url ?? episode.link) ?? '',
      lineId: readString(episode.lineId) ?? 'line-1',
      lineName: readString(episode.lineName) ?? '默认线路',
    })).filter((episode) => episode.url);
  }
  const episodes: MovieEpisode[] = [];
  playUrl.split('$$$').forEach((line, lineIndex) => {
    const lineId = `line-${lineIndex + 1}`;
    const lineName = playFrom.split('$$$')[lineIndex]?.trim() || `线路 ${lineIndex + 1}`;
    line.split('#').forEach((entry, episodeIndex) => {
      const index = entry.indexOf('$');
      const name = index >= 0 ? entry.slice(0, index).trim() : `第 ${episodeIndex + 1} 集`;
      const url = index >= 0 ? entry.slice(index + 1).trim() : entry.trim();
      if (url) episodes.push({ id: `${lineId}-${episodeIndex + 1}`, name: name || `第 ${episodeIndex + 1} 集`, url, lineId, lineName });
    });
  });
  return episodes;
}

function hasMore(value: unknown, page: number, size: number, count: number): boolean {
  const root = resultRoot(value);
  const pageCount = readNumber(root.pagecount ?? root.page_count ?? root.totalPages);
  const total = readNumber(root.total ?? root.totalCount);
  const limit = readNumber(root.limit ?? root.pageSize) ?? size;
  if (pageCount !== null) return page < pageCount;
  if (total !== null && limit > 0) return page * limit < total;
  return count >= size;
}

function isSupportedScript(source: MovieSourceRecord): boolean {
  if (source.api_kind === 'python' && source.adapter_pack_name && source.local_script_text) return true;
  return source.api_kind === 'python' && /\.py(?:$|[?#])/i.test(pythonScriptPath(source));
}

export const pythonSpiderAdapter: MovieSourceAdapter = {
  id: 'python',
  supports(source) { return source.api_kind === 'python'; },
  getCapabilities(source): SourceCapabilities {
    if (!isSupportedScript(source)) {
      const pending = { status: 'pending' as const, reason: '当前只支持通过 HTTP/HTTPS 地址加载独立 .py Spider 文件；内置模块、ZIP/JAR 和 CSP 插件需要单独移植。' };
      return { catalog: pending, search: pending, detail: pending, playback: pending };
    }
    if (typeof isCPythonNativeAvailable === 'function' && !isCPythonNativeAvailable()) {
      const pending = { status: 'pending' as const, reason: '当前安装包未包含 CPython 原生模块；需要重新编译并安装 iOS Development Build。' };
      return { catalog: pending, search: pending, detail: pending, playback: pending };
    }
    const supported = { status: 'supported' as const, reason: null };
    const noSearch = { status: 'unsupported' as const, reason: '该影视源未声明 searchable。' };
    return { catalog: supported, search: source.searchable === 1 ? supported : noSearch, detail: supported, playback: supported };
  },
  async getCategories(source) {
    return withSpider(source, async (call) => {
      const home = await call(['homeContent', 'home'], [source.filterable === 1]);
      const mapped = mapCategories(extractCategories(home));
      filterCache.set(source, resultRoot(home).filters);
      categoryCache.set(source, mapped.ids);
      return mapped.categories;
    });
  },
  getFilters(source, category) {
    return spiderFilters(filterCache.get(source), categoryCache.get(source)?.get(category) ?? category);
  },
  async getCatalog(source, query: MovieQuery): Promise<MovieListResult> {
    const page = Math.max(1, Math.floor(query.page ?? 1));
    const size = Math.max(1, Math.min(100, Math.floor(query.pageSize ?? 24)));
    let categoryId = query.categoryId?.trim() || (query.categoryKey ? categoryCache.get(source)?.get(query.categoryKey) ?? '' : '');
    const filters = { ...query.filters };
    if (!filters.area && query.categoryKey === 'east-asia') filters.area = '日本,韩国';
    if (!filters.area && query.categoryKey === 'western') filters.area = '美国,英国,法国,德国';
    const result = await withSpider(source, async (call) => {
      if (!categoryId && !query.categoryKey && page === 1) {
        const home = await call(['homeContent', 'home'], [source.filterable === 1]).catch(error => {
          if (String(error).includes('未实现方法')) return {};
          throw error;
        });
        try {
          const recommendations = await call(['homeVideoContent', 'homeVod'], []);
          if (resultList(recommendations).length) return recommendations;
        } catch { /* Optional recommendations. */ }
        if (resultList(home).length) return home;
        categoryId = extractCategories(home)[0]?.id ?? '';
      }
      if (!categoryId && query.categoryKey) {
        const home = await call(['homeContent','home'], [source.filterable === 1]);
        const mapped = mapCategories(extractCategories(home));
        categoryCache.set(source,mapped.ids);
        filterCache.set(source,resultRoot(home).filters);
        categoryId = mapped.ids.get(query.categoryKey) ?? '';
      }
      return call(['categoryContent', 'category'], [categoryId, String(page), source.filterable === 1, filters]);
    });
    const items = resultList(result).map((row) => normalizeItem(source, row)).filter((item): item is MovieItem => item !== null);
    return { items, page, hasMore: hasMore(result, page, size, items.length) };
  },
  async search(source, query): Promise<MovieListResult> {
    const keyword = query.keyword?.trim();
    if (!keyword) throw new Error('请输入搜索关键词。');
    if (source.searchable !== 1) throw new Error(`影视源「${source.name}」未启用搜索。`);
    const page = Math.max(1, Math.floor(query.page ?? 1));
    const size = Math.max(1, Math.min(100, Math.floor(query.pageSize ?? 24)));
    const result = await withSpider(source, (call) => call(['searchContent', 'search'], [keyword, source.quick_search === 1, String(page)]));
    const items = resultList(result).map((row) => normalizeItem(source, row)).filter((item): item is MovieItem => item !== null);
    return { items, page, hasMore: hasMore(result, page, size, items.length) };
  },
  async getDetail(source, item): Promise<MovieDetail> {
    const result = await withSpider(source, (call) => call(['detailContent', 'detail'], [[item.id]]));
    const row = resultList(result)[0] ?? resultRoot(result);
    const rawPoster = readString(row.vod_pic ?? row.pic ?? row.poster);
    let posterUrl = item.posterUrl;
    if (rawPoster) {
      try { posterUrl = resolveSourceHttpUrl(rawPoster, scriptUrlCache.get(source)).toString(); } catch { /* retain catalogue poster */ }
    }
    return {
      id: item.id, sourceId: source.id, sourceKey: source.site_key,
      title: readString(row.vod_name ?? row.name ?? row.title) ?? item.title,
      posterUrl,
      overview: readString(row.vod_content ?? row.content ?? row.description),
      aliases: readMovieAliases(row).aliases ?? item.aliases,
      ...readMovieFields(row),
      year: readString(row.vod_year ?? row.year) ?? item.year,
      episodes: parseEpisodes(row),
    };
  },
  async getPlayback(source, episode): Promise<PlaybackResult> {
    const result = await withSpider(source, (call) => call(['playerContent', 'player'], [episode.lineName ?? episode.lineId ?? '', episode.url, []]));
    if (typeof result === 'string') {
      let url: URL;
      try {
        if (!/^https?:\/\//i.test(result) && !/^(?:\/|\.\.?\/)/.test(result)) {
          throw new Error('not an absolute or relative URL');
        }
        url = resolveSourceHttpUrl(result, scriptUrlCache.get(source));
      } catch {
        throw new Error('Python Spider 返回的播放地址不是有效的 HTTP/HTTPS URL。');
      }
      const headers = configuredHeaders(source);
      return { url: url.toString(), headers: Object.keys(headers).length ? headers : undefined };
    }
    return mediaResult(playbackPayload(result, scriptUrlCache.get(source)), configuredHeaders(source));
  },
};
