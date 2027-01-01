export const remoteScriptDependencies = String.raw`
;(() => {
  const request = globalThis.__marcoNativeRequest;
  const originalRequire = globalThis.require;
  const headers = Object.fromEntries(Object.entries(globalThis.__marcoDefaultHeaders || {})
    .filter(([key]) => /^(accept|accept-language|user-agent)$/i.test(key)));
  globalThis.__marcoDependencyHeaders = headers;
  const modules = new Map();
  const renamed = new Map();
  let loaded = 0, totalBytes = 0;
  const remoteUrl = (value, parent) => {
    if (/[\x00-\x1f\\]/.test(value)) throw Error('Invalid remote script dependency URL');
    const url = new URL(value, parent);
    if (!/^https?:$/.test(url.protocol) || url.username || url.password || /[@\s]/.test(url.host) ||
        url.hostname === 'local-spider.invalid') throw Error('Invalid remote script dependency URL');
    // Fragments do not identify distinct fetched code.
    url.hash = '';
    return url.href;
  };
  const dependencyUrl = (name, parent) => {
    if (typeof name !== 'string' || !/^(?:https?:\/\/|\/|\.\.?(?:\/|$))/i.test(name)) return;
    return remoteUrl(name, parent);
  };
  globalThis.__marcoRememberRemoteModule = (requested, final) => {
    const address = remoteUrl(final || requested, requested);
    if (new URL(requested).protocol === 'https:' && new URL(address).protocol !== 'https:') throw Error('Insecure remote script dependency redirect');
    if (final && address !== requested) renamed.set(requested, address);
    return address;
  };
  globalThis.__marcoResolveRedirectedImport = (name, parent) => {
    const final = renamed.get(parent);
    return final && /^(?:\/|\.\.?(?:\/|$))/.test(name) ? dependencyUrl(name, final) : undefined;
  };
  const requireFrom = (parent, fallback) => {
    const require = name => {
      const address = dependencyUrl(name, parent);
      if (address) return load(address, fallback);
      if (fallback) return fallback(name);
      throw Error('Remote dependency requires an HTTP URL or a relative path');
    };
    require.resolve = name => {
      const address = dependencyUrl(name, parent);
      if (address) return resolve(address).final;
      if (fallback?.resolve) return fallback.resolve(name);
      throw Error('Remote dependency requires an HTTP URL or a relative path');
    };
    return require;
  };
  // Cache both the concrete response and aliases for each isolated Spider session.
  // Probe only missing (404/410) paths; auth errors, HTML and transport errors
  // must not silently fall back to a different script.
  const responses = new Map();
  const resolutions = new Map();
  let attempts = 0;
  const fetchData = address => {
    if (responses.has(address)) return responses.get(address);
    if (++attempts > 96) throw Error('Remote dependency request limit reached');
    const response = request(address, { method: 'GET', headers, cookies: false, timeoutMs: 5000 });
    if (!response?.ok) {
      if (response?.status === 404 || response?.status === 410) {
        responses.set(address, null);
        return null;
      }
      throw Error('Remote dependency request failed (HTTP ' + (response?.status || 0) + ')');
    }
    const final = remoteUrl(response.url || address, address);
    if (new URL(address).protocol === 'https:' && new URL(final).protocol !== 'https:') throw Error('Insecure remote script dependency redirect');
    if (responses.get(final)) {
      responses.set(address, responses.get(final));
      return responses.get(final);
    }
    if (++loaded > 48) throw Error('Remote dependency count limit reached');
    const body = typeof response.body === 'string' ? response.body.replace(/^\uFEFF/, '') : '';
    if (body.length > 2 * 1024 * 1024) throw Error('Remote dependency exceeds the script size limit');
    let bytes = 0;
    for (const char of body) {
      const code = char.codePointAt(0);
      bytes += code <= 0x7f ? 1 : code <= 0x7ff ? 2 : code <= 0xffff ? 3 : 4;
    }
    totalBytes += bytes;
    if (!body.trim() || /^\s*</.test(body) || bytes > 2 * 1024 * 1024 || totalBytes > 8 * 1024 * 1024) {
      throw Error('Remote dependency is empty, HTML, or exceeds the script size limit');
    }
    const data = { final, body };
    responses.set(address, data);
    responses.set(final, data);
    return data;
  };
  const withPath = (address, pathname) => {
    const url = new URL(address);
    url.pathname = pathname;
    return remoteUrl(url.href);
  };
  const file = address => {
    const pathname = new URL(address).pathname;
    if (pathname.endsWith('/')) return null;
    const exact = fetchData(address);
    if (exact) return exact;
    if (/\.(?:js|cjs|mjs|json)$/i.test(pathname)) return null;
    for (const suffix of ['.js', '.cjs', '.json']) {
      const match = fetchData(withPath(address, pathname + suffix));
      if (match) return match;
    }
    return null;
  };
  const index = address => {
    const path = new URL(address).pathname.replace(/\/+$/, '');
    for (const name of ['index.js', 'index.cjs', 'index.json']) {
      const match = fetchData(withPath(address, path + '/' + name));
      if (match) return match;
    }
    return null;
  };
  const packageEntry = metadata => {
    const manifest = JSON.parse(metadata.body);
    const pick = value => typeof value === 'string' ? value :
      value && typeof value === 'object' ? pick(value.require ?? value.default) : undefined;
    const exported = typeof manifest.exports === 'object' && manifest.exports && '.' in manifest.exports
      ? manifest.exports['.'] : manifest.exports;
    const selected = pick(exported) ?? (typeof manifest.main === 'string' ? manifest.main : undefined);
    if (!selected) return null;
    if (/^[\/\\]|[:?#%\\]/.test(selected) || selected.split('/').includes('..')) {
      throw Error('Remote package entry must stay within its package');
    }
    const base = new URL(metadata.final);
    const parent = base.pathname.slice(0, base.pathname.lastIndexOf('/') + 1);
    // Construct a relative entry without trusting arbitrary origins in package.json.
    const target = remoteUrl(selected.startsWith('./') ? selected : './' + selected, metadata.final);
    const url = new URL(target);
    if (url.origin !== base.origin || !url.pathname.startsWith(parent)) throw Error('Remote package entry must stay within its package');
    return file(target) ?? index(target);
  };
  const resolve = address => {
    if (resolutions.has(address)) return resolutions.get(address);
    const path = new URL(address).pathname;
    let data = file(address);
    if (!data && !/\.(?:js|cjs|mjs|json)$/i.test(path)) {
      const packagePath = path.replace(/\/+$/, '') + '/package.json';
      const metadata = fetchData(withPath(address, packagePath));
      if (metadata) data = packageEntry(metadata);
      data ??= index(address);
    }
    if (!data) throw Error('Remote dependency not found');
    resolutions.set(address, data);
    return data;
  };
  const load = (address, fallback) => {
    if (modules.has(address)) return modules.get(address).exports;
    const { final, body } = resolve(address);
    if (modules.has(final)) {
      const module = modules.get(final);
      modules.set(address, module);
      return module.exports;
    }
    const path = final.split(/[?#]/, 1)[0];
    const directory = path.slice(0, path.lastIndexOf('/'));
    const require = requireFrom(final, fallback);
    const module = { exports: {}, id: final, filename: final, path: directory, require, loaded: false };
    modules.set(final, module);
    modules.set(address, module);
    try {
      if (/\.json$/i.test(path)) module.exports = JSON.parse(body);
      else new Function('module', 'exports', 'require', '__filename', '__dirname', body)(
        module, module.exports, require, final, directory);
      module.loaded = true;
      return module.exports;
    } catch (error) {
      for (const [key, value] of modules) if (value === module) modules.delete(key);
      throw error;
    }
  };

  globalThis.__marcoInstallRemoteDependencies = (entry, drpy) => {
    const parent = remoteUrl(entry);
    const require = requireFrom(parent, originalRequire);
    globalThis.require = require;
    if (!drpy && globalThis.module && typeof globalThis.module === 'object') {
      globalThis.module.require = require;
      globalThis.module.filename = parent;
    }
    if (!drpy) return;
    if (globalThis.$ == null) globalThis.$ = {};
    const helpers = globalThis.$;
    if (typeof helpers !== 'object' && typeof helpers !== 'function') return;
    if (helpers.require === undefined || helpers.require === globalThis.__marcoDrpyRequire) {
      helpers.require = globalThis.__marcoDrpyRequire = require;
    }
    if (helpers.import === undefined || helpers.import === globalThis.__marcoDrpyImport) {
      helpers.import = globalThis.__marcoDrpyImport = async name => {
        const address = dependencyUrl(name, parent);
        if (!address) throw Error('Remote ES Module import requires an HTTP URL or a relative path');
        return import(address);
      };
    }
  };
})();
`;
