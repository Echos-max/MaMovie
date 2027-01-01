import type { MovieSourceRecord } from '../../types/subscription';

export async function zipScriptFiles(source: MovieSourceRecord): Promise<Record<string, string> | undefined> {
  if (source.local_script_files) return source.local_script_files;
  if (!source.local_script_bundle_id) return;
  const database = await (await import('../database')).getDatabase();
  const result = await database.getFirstAsync<{ files_json: string }>(
    'SELECT files_json FROM subscription_script_bundles WHERE id = ? AND subscription_id = ?',
    source.local_script_bundle_id, source.subscription_id,
  );
  if (!result) throw new Error('本地脚本包已被替换，请重新打开片源。');
  return JSON.parse(result.files_json) as Record<string, string>;
}

export const zipScriptTextPath = /(?:\.(?:m?js|cjs|py|json|txt|csv|ini|cfg|toml|yaml|yml|xml)|\.dist-info\/METADATA)$/i;

export const ZIP_MODULE_ROOT = 'https://local-spider.invalid/';
export const zipModuleUrl = (path: string) => ZIP_MODULE_ROOT + path.split('/').map(encodeURIComponent).join('/');

const packageRequire = String.raw`
(function () {
  const files = globalThis.__marcoZipModules;
  const builtIn = globalThis.require;
  const cache = new Map();
  const has = key => Object.prototype.hasOwnProperty.call(files, key);
  const resolvePath = (name, parent) => {
    const parts = parent.split('/');
    parts.pop();
    for (const part of name.split('/')) {
      if (!part || part === '.') continue;
      if (part === '..') {
        if (parts.length <= 3) throw Error('ZIP dependency escapes its package: ' + name);
        parts.pop();
      } else parts.push(encodeURIComponent(part));
    }
    return parts.join('/');
  };
  const findFile = (base, mode) => {
    const extensions = mode === 'import' ? ['.mjs', '.js', '.cjs', '.json'] : ['.js', '.cjs', '.json'];
    return [base, ...extensions.map(ext => base + ext)].find(has);
  };
  const manifestAt = base => {
    const address = base + '/package.json';
    return has(address) ? JSON.parse(files[address]) : {};
  };
  const targetFile = (base, target, mode) => {
    if (typeof target !== 'string' || !target || /^(?:[a-z]+:|\/)/i.test(target) ||
        target.split('/').includes('..')) return;
    return findFile(resolvePath(target, base + '/package.json'), mode);
  };
  const exportTargets = (value, mode) => {
    if (typeof value === 'string') return value.startsWith('./') ? [value] : [];
    if (Array.isArray(value)) return value.flatMap(entry => exportTargets(entry, mode));
    if (!value || typeof value !== 'object') return [];
    for (const key of Object.keys(value)) {
      if (key === mode || key === 'default') {
        const entries = exportTargets(value[key], mode);
        if (entries.length) return entries;
      }
    }
    return [];
  };
  const packageExport = (exports, subpath) => {
    const map = exports && typeof exports === 'object' && Object.keys(exports).some(key => key.startsWith('.'));
    if (!map) return { value: subpath ? undefined : exports };
    const key = '.' + subpath;
    if (Object.prototype.hasOwnProperty.call(exports, key)) return { value: exports[key] };
    let best;
    for (const pattern of Object.keys(exports)) {
      const parts = pattern.split('*');
      if (parts.length !== 2) continue;
      const [prefix, suffix] = parts;
      if (!key.startsWith(prefix) || !key.endsWith(suffix) || key.length <= prefix.length + suffix.length) continue;
      if (!best || prefix.length > best.prefix || (prefix.length === best.prefix && suffix.length > best.suffix)) {
        best = { prefix: prefix.length, suffix: suffix.length, value: exports[pattern],
          wildcard: key.slice(prefix.length, key.length - suffix.length) };
      }
    }
    return best || {};
  };
  const fromDirectory = (base, mode, manifest = manifestAt(base)) =>
    targetFile(base, mode === 'import' ? manifest.module : undefined, mode) ||
    targetFile(base, manifest.main, mode) || findFile(base + '/index', mode);
  const packagePath = (name, parent, mode) => {
    const match = /^((?:@[\w.-]+\/)?[\w-][\w.-]*)(\/[\w-][\w./-]*)?$/.exec(name);
    if (!match || name.split('/').some(part => part === '..' || part === '.')) return;
    const [, packageName, subpath = ''] = match;
    for (let dir = parent; dir.startsWith('https://local-spider.invalid/');) {
      const base = resolvePath('./node_modules/' + packageName, dir);
      const manifest = manifestAt(base);
      if (manifest.exports !== undefined) {
        const { value, wildcard = '' } = packageExport(manifest.exports, subpath);
        for (const target of exportTargets(value, mode)) {
          const entry = targetFile(base, target.replace(/\*/g, wildcard), mode);
          if (entry) return entry;
        }
        return;
      }
      const address = subpath ? resolvePath('.' + subpath, base + '/package.json') : base;
      const entry = subpath ? findFile(address, mode) || fromDirectory(address, mode) : fromDirectory(address, mode, manifest);
      if (entry) return entry;
      dir = dir.slice(0, dir.lastIndexOf('/'));
    }
  };
  const resolve = (name, parent, mode) => {
    if (/^\.\.?\//.test(name)) {
      const base = resolvePath(name, parent);
      return findFile(base, mode) || fromDirectory(base, mode);
    }
    return packagePath(name, parent, mode);
  };
  const root = 'https://local-spider.invalid/';
  const library = root + '__marco_builtin__/';
  const pathParts = value => {
    if (typeof value !== 'string') throw TypeError('Expected a path string');
    const prefix = value.startsWith(root) ? root : value.startsWith('/') ? '/' : '';
    return { prefix, value: value.slice(prefix.length) };
  };
  const normalize = path => {
    const { prefix, value } = pathParts(path);
    const parts = [];
    for (const part of value.split('/')) {
      if (!part || part === '.') continue;
      if (part !== '..') parts.push(part);
      else if (parts.length && parts[parts.length - 1] !== '..') parts.pop();
      else if (!prefix) parts.push(part);
    }
    const suffix = parts.join('/');
    return prefix + suffix + (suffix && path.endsWith('/') ? '/' : '') || '.';
  };
  const dirname = path => {
    const { prefix, value } = pathParts(path);
    const trimmed = value.replace(/\/+$/, '');
    const index = trimmed.lastIndexOf('/');
    return index < 0 ? prefix || '.' : prefix + trimmed.slice(0, index);
  };
  const basename = (path, suffix) => {
    const value = pathParts(path).value.replace(/\/+$/, '').split('/').pop();
    return suffix && value.endsWith(suffix) && suffix !== value ? value.slice(0, -suffix.length) : value;
  };
  const extname = path => {
    const base = basename(path);
    const dot = base.lastIndexOf('.');
    return dot > 0 && base !== '..' ? base.slice(dot) : '';
  };
  const join = (...parts) => normalize(parts.map(part => {
    pathParts(part);
    return part;
  }).filter(Boolean).join('/'));
  const resolveLocal = (...parts) => {
    let base = root;
    for (const part of parts) {
      const parsed = pathParts(part);
      if (parsed.prefix) base = part;
      else if (part) base += (base.endsWith('/') ? '' : '/') + part;
    }
    const normalized = normalize(base);
    return normalized === root || normalized === '/' ? normalized : normalized.replace(/\/$/, '');
  };
  const pathModule = { normalize, dirname, basename, extname, join, resolve: resolveLocal,
    isAbsolute: path => Boolean(pathParts(path).prefix), sep: '/', delimiter: ':' };
  pathModule.posix = pathModule;
  const moduleBridge = {
    createRequire(value) {
      const path = String(value);
      if (!path.startsWith(root)) throw Error('createRequire requires an in-package ZIP URL');
      return createRequire(path);
    }
  };
  const builtinName = name => typeof name === 'string' &&
    /^(?:node:)?(?:path(?:\/posix)?|module|fs(?:\/promises)?)$/.test(name);
  const resolveRequired = (name, parent) => {
    if (typeof name !== 'string' || name === 'catvod') return;
    if (name.startsWith(root) && has(name)) return name;
    return resolve(name, parent, 'require');
  };
  const zipAddress = (path, parent) => {
    const address = String(path);
    if (address.startsWith(root)) return address;
    if (/^[a-z]+:|^\//i.test(address)) return;
    return resolvePath(address, parent);
  };
  const fileSystem = parent => {
    const entries = () => Object.assign(Object.create(null), files, globalThis.__marcoZipExt);
    const lookup = path => {
      const address = zipAddress(path, parent);
      const ext = globalThis.__marcoZipExt;
      return ext && Object.prototype.hasOwnProperty.call(ext, address) ? ext[address] : files[address];
    };
    const readFileSync = (path, options) => {
      const text = lookup(path);
      if (text === undefined) throw Error('ZIP file not found: ' + path);
      const encoding = typeof options === 'string' ? options : options?.encoding;
      if (encoding && !/^utf-?8$/i.test(encoding)) throw Error('Only UTF-8 ZIP text is supported');
      return text;
    };
    const listDirectory = path => {
      const address = zipAddress(path, parent);
      if (!address) return;
      const archive = entries();
      if (Object.prototype.hasOwnProperty.call(archive, address)) return;
      const prefix = address.endsWith('/') ? address : address + '/';
      const children = new Map();
      for (const key of Object.keys(archive)) {
        if (!key.startsWith(prefix)) continue;
        const [name, child] = key.slice(prefix.length).split('/');
        if (name) children.set(decodeURIComponent(name), child !== undefined);
      }
      return children.size || prefix === root ? children : undefined;
    };
    const readdirSync = (path, options) => {
      const children = listDirectory(path);
      if (!children) throw Error('ZIP directory not found: ' + path);
      return [...children].sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0).map(([name, dir]) =>
        options?.withFileTypes ? { name, isDirectory: () => dir, isFile: () => !dir, isSymbolicLink: () => false } : name);
    };
    const promises = { readFile: async (path, options) => readFileSync(path, options),
      readdir: async (path, options) => readdirSync(path, options) };
    return { existsSync: path => lookup(path) !== undefined || !!listDirectory(path), readFileSync, readdirSync, promises };
  };
  const createRequire = parent => {
    const require = name => {
      if (name === 'path' || name === 'node:path' || name === 'path/posix' || name === 'node:path/posix') return pathModule;
      if (name === 'module' || name === 'node:module') return moduleBridge;
      if (name === 'fs' || name === 'node:fs') return fileSystem(parent);
      if (name === 'fs/promises' || name === 'node:fs/promises') return fileSystem(parent).promises;
      const path = resolveRequired(name, parent);
      if (!path && (typeof name !== 'string' || !/^\.\.?\//.test(name))) {
        if (builtIn) return builtIn(name);
        throw Error('Module unavailable: ' + String(name));
      }
      return load(path, name);
    };
    require.resolve = name => {
      if (builtinName(name) || name === 'catvod') return name;
      const path = resolveRequired(name, parent);
      if (!path) throw Error('ZIP dependency not found: ' + name);
      return path;
    };
    return require;
  };
  const load = (path, name) => {
    if (!path) throw Error('ZIP dependency not found: ' + name);
    if (cache.has(path)) return cache.get(path).exports;
    const require = createRequire(path);
    const directory = path.slice(0, path.lastIndexOf('/'));
    const module = { exports: {}, id: path, filename: path, path: directory, require, loaded: false };
    cache.set(path, module);
    try {
      if (path.endsWith('.json')) module.exports = JSON.parse(files[path]);
      else new Function('module', 'exports', 'require', '__filename', '__dirname', files[path])(
        module, module.exports, require, path, directory);
      module.loaded = true;
      return module.exports;
    } catch (error) {
      cache.delete(path);
      throw error;
    }
  };
  globalThis.__marcoResolveZipModule = (name, parent) => {
    if (/^(?:node:)?path(?:\/posix)?$/.test(name)) return library + 'path.mjs';
    if (/^(?:node:)?module$/.test(name)) return library + 'module.mjs';
    if (/^(?:node:)?fs(?:\/promises)?$/.test(name)) {
      return library + (name.endsWith('/promises') ? 'fsp/' : 'fs/') + encodeURIComponent(parent);
    }
    return resolve(name, parent, 'import');
  };
  globalThis.__marcoZipBuiltins = { path: pathModule, module: moduleBridge };
  globalThis.__marcoReadZipModule = path => {
    if (path === library + 'path.mjs') return 'const p=globalThis.__marcoZipBuiltins.path; export default p; export const {normalize,dirname,basename,extname,join,resolve,isAbsolute,sep,delimiter,posix}=p;';
    if (path === library + 'module.mjs') return 'const m=globalThis.__marcoZipBuiltins.module; export default m; export const {createRequire}=m;';
    const builtin = path.startsWith(library) && /^(fs|fsp)\/(.+)$/.exec(path.slice(library.length));
    if (builtin) {
      const [, name, importer] = builtin;
      const origin = JSON.stringify(decodeURIComponent(importer));
      const specifier = name === 'fs' ? 'node:fs' : 'node:fs/promises';
      const exports = name === 'fs' ? '{existsSync,readFileSync,readdirSync,promises}' : '{readFile,readdir}';
      return 'const fs=globalThis.__marcoZipBuiltins.module.createRequire(' + origin + ')(' +
        JSON.stringify(specifier) + '); export default fs; export const ' + exports + '=fs;';
    }
    if (!has(path)) return;
    if (path.endsWith('.json')) return 'export default JSON.parse(' + JSON.stringify(files[path]) + ');';
    if (path.endsWith('.cjs')) return 'export default globalThis.__marcoLoadZipCommonJS(' + JSON.stringify(path) + ');';
    return files[path];
  };
  globalThis.__marcoLoadZipCommonJS = path => load(path, path);
  globalThis.__marcoZipDrpyDependencies = entry => {
    if (globalThis.$ == null) globalThis.$ = {};
    const helpers = globalThis.$;
    if (typeof helpers !== 'object' && typeof helpers !== 'function') return;
    const loadSync = createRequire(entry);
    const loadAsync = async name => {
      const address = typeof name === 'string' && (name.startsWith(root) && has(name)
        ? name : globalThis.__marcoResolveZipModule(name, entry));
      if (!address) throw Error('ZIP Drpy module not found: ' + String(name));
      return import(address);
    };
    // Keep helpers supplied by the Drpy engine itself.
    if (helpers.require === undefined || helpers.require === globalThis.__marcoDrpyRequire) {
      helpers.require = globalThis.__marcoDrpyRequire = loadSync;
    }
    if (helpers.import === undefined || helpers.import === globalThis.__marcoDrpyImport) {
      helpers.import = globalThis.__marcoDrpyImport = loadAsync;
    }
  };
  globalThis.__marcoZipRequire = entry => {
    globalThis.__filename = entry;
    globalThis.__dirname = entry.slice(0, entry.lastIndexOf('/'));
    globalThis.require = createRequire(entry); };
})();`;

export async function installZipJavaScript(
  files: Record<string, string>, execute: (code: string) => Promise<unknown>,
) {
  await execute('globalThis.__marcoZipModules = Object.create(null);');
  for (const [path, text] of Object.entries(files)) {
    if (!zipScriptTextPath.test(path) || /\.py$/i.test(path)) continue;
    const key = JSON.stringify(zipModuleUrl(path));
    await execute('globalThis.__marcoZipModules[' + key + '] = "";');
    for (let offset = 0; offset < text.length; offset += 64 * 1024) {
      await execute('globalThis.__marcoZipModules[' + key + '] += ' + JSON.stringify(text.slice(offset, offset + 64 * 1024)) + ';');
    }
  }
  await execute(packageRequire);
}
