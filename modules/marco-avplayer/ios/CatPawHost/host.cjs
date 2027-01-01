'use strict';

const { createServer } = require('node:http');
const { once } = require('node:events');
const { renameSync, writeFileSync, readFileSync, realpathSync, mkdirSync, existsSync, watch } = require('node:fs');
const { networkInterfaces } = require('node:os');
const path = require('node:path');
const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads');

const maxBody = 8 * 1024 * 1024;
const spiderPath = /^\/spider\/[\w.%~-]+\/\d+$/;
const operations = new Set(['home', 'homeVod', 'category', 'search', 'detail', 'play', 'settings']);
const mediaGraceMs = 2 * 60 * 1000;

class UpstreamResponseError extends Error {
  constructor(status) {
    super('CatPawOpen request failed');
    this.status = status;
  }
}

async function readText(stream, limit = maxBody) {
  const chunks = [];
  let size = 0;
  for await (const chunk of stream) {
    size += chunk.length;
    if (size > limit) throw new Error('Response exceeds size limit');
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function listenAgain(server, listen, port) {
  const closed = new Promise(resolve => server.close(resolve));
  server.closeAllConnections();
  await closed;
  const ready = once(server, 'listening', { signal: AbortSignal.timeout(2500) });
  listen(port, '127.0.0.1');
  await ready;
}

async function runBundle() {
  let server;
  let listenOnLoopback;
  let activeRequests = 0;
  globalThis.catServerFactory = handler => {
    server = createServer(function (request, response) {
      if (++activeRequests === 1) parentPort.postMessage({ busy: true });
      response.once('close', () => {
        if (--activeRequests === 0) parentPort.postMessage({ busy: false });
      });
      return handler.call(this, request, response);
    });
    const listen = server.listen.bind(server);
    listenOnLoopback = listen;
    server.listen = (...args) => listen(0, '127.0.0.1', args.find(argument => typeof argument === 'function'));
    return server;
  };
  const profile = workerData.bundle.slice(0, -4) + '.data';
  mkdirSync(profile, { recursive: true });
  process.env.NODE_PATH = profile;
  globalThis.catDartServerPort = () => 0;
  const configFile = workerData.bundle.slice(0, -4) + '.config.cjs';
  const configExport = existsSync(configFile) ? require(configFile) : {};
  const config = configExport?.default ?? configExport;
  const loaded = require(workerData.bundle);
  const plugin = typeof loaded?.start === 'function' ? loaded : loaded?.default;
  if (!plugin) throw new Error('CatPawOpen export is missing');
  if (typeof plugin.start !== 'function') throw new Error('CatPawOpen start() is missing');
  await plugin.start(config);
  if (!server) throw new Error('CatPawOpen HTTP server is missing');
  if (!server.listening) await once(server, 'listening');
  const port = server.address().port;
  parentPort.on('message', ({ restore }) => {
    if (!restore) return;
    listenAgain(server, listenOnLoopback, port).then(
      () => parentPort.postMessage({ restored: restore, ok: true }),
      () => parentPort.postMessage({ restored: restore, ok: false }),
    );
  });
  parentPort.postMessage({ port });
}

function bundleAddress(value, port) {
  if (typeof value !== 'string' || !value.startsWith('http://')) return;
  let url;
  try { url = new URL(value); } catch { return; }
  if (Number(url.port) !== port || url.username || url.password) return;
  const localHosts = new Set(['127.0.0.1', 'localhost', '[::1]']);
  for (const address of Object.values(networkInterfaces()).flat()) {
    if (address?.family === 'IPv4') localHosts.add(address.address);
  }
  if (!localHosts.has(url.hostname)) return;
  url.hostname = '127.0.0.1';
  return url;
}

function playbackPayload(text, port, markMedia) {
  return JSON.parse(text, (_key, value) => {
    const url = bundleAddress(value, port);
    if (!url) return value;
    markMedia();
    return url.href;
  });
}

function settingsPage(record, port) {
  if (!record || typeof record !== 'object') return;
  for (const field of ['configUrl', 'config_url', 'vod_content', 'vod_remarks', 'content', 'url']) {
    const text = record[field];
    if (typeof text !== 'string' || text.length > 24_000) continue;
    const candidates = /^\/(?:website|config)(?:[/?#]|$)/.test(text.trim())
      ? [`http://127.0.0.1:${port}${text.trim()}`]
      : (text.match(/http:\/\/[^\s<>"'，。]+/gi) ?? []).slice(0, 8);
    for (const candidate of candidates) {
      const url = bundleAddress(candidate, port);
      if (url && /^\/(?:website|config)(?:\/|$)/.test(url.pathname)) return url.href;
    }
  }
}

function startHost(control, token) {
  const root = realpathSync(path.join(path.dirname(control), 'bundles'));
  const running = new Map();
  let active = 0;
  let restoreID = 0;

  function restoreBundle(instance) {
    if (instance.restoring) return instance.restoring;
    const id = ++restoreID;
    instance.restoring = new Promise((resolve, reject) => {
      function done(ok) {
        clearTimeout(timer);
        instance.worker.off('message', answer);
        if (ok) resolve();
        else reject(new Error('CatPawOpen bundle failed to reopen its local port'));
      }
      const answer = message => { if (message.restored === id) done(message.ok); };
      const timer = setTimeout(() => done(false), 3000);
      instance.worker.on('message', answer);
      instance.worker.postMessage({ restore: id });
    }).finally(() => { instance.restoring = undefined; });
    return instance.restoring;
  }

  function bundleInstance(bundle) {
    if (running.has(bundle)) return running.get(bundle);
    if (running.size >= 3) {
      const idle = [...running].find(([, entry]) => entry.calls === 0 && !entry.busy && entry.mediaUntil <= Date.now());
      if (!idle) throw new Error('Too many CatPawOpen bundles');
      running.delete(idle[0]);
      void idle[1].worker.terminate();
    }
    const worker = new Worker(__filename, { workerData: { bundle }, resourceLimits: { maxOldGenerationSizeMb: 96 } });
    const entry = { worker, calls: 0, busy: false, mediaUntil: 0, initialized: new Map() };
    entry.ready = new Promise((resolve, reject) => {
      const timer = setTimeout(() => { void worker.terminate(); reject(new Error('CatPawOpen startup timed out')); }, 15_000);
      const fail = () => { clearTimeout(timer); reject(new Error('CatPawOpen worker stopped')); };
      worker.on('message', message => {
        if (typeof message.busy === 'boolean') entry.busy = message.busy;
        if (Number.isInteger(message.port)) { clearTimeout(timer); resolve(message.port); }
      });
      worker.on('error', fail);
      worker.once('exit', () => {
        if (running.get(bundle) === entry) running.delete(bundle);
        fail();
      });
    });
    running.set(bundle, entry);
    return entry;
  }

  async function invoke(input, signal) {
    const bundle = realpathSync(input.bundle);
    if (path.dirname(bundle) !== root || !/^[a-f0-9]{64}\.cjs$/.test(path.basename(bundle))) throw new Error('Invalid CatPawOpen bundle');
    const config = input.operation === 'config';
    if (!config && (!operations.has(input.operation) || !spiderPath.test(input.site) || /%2e|%2f|%5c/i.test(input.site))) {
      throw new Error('Invalid CatPawOpen operation');
    }

    const instance = bundleInstance(bundle);
    running.delete(bundle);
    running.set(bundle, instance);
    instance.calls++;
    try {
      const port = await instance.ready;
      const send = async (route, body, callerSignal) => {
        const deadline = AbortSignal.timeout(12_000);
        const request = () => fetch(`http://127.0.0.1:${port}${route}`, {
          method: body === undefined ? 'GET' : 'POST',
          headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
          body: body === undefined ? undefined : JSON.stringify(body),
          redirect: 'error', signal: callerSignal ? AbortSignal.any([callerSignal, deadline]) : deadline,
        });
        const response = await request().catch(async error => {
          if (error.cause?.code !== 'ECONNREFUSED' || callerSignal?.aborted) throw error;
          await restoreBundle(instance);
          return request();
        });
        const text = await readText(response.body ?? []);
        return { status: response.status, text };
      };
      if (!config) {
        const site = input.site;
        if (!instance.initialized.has(site)) {
          instance.initialized.set(site, send(site + '/init', {}).then(({status}) => {
            if (status >= 400 && status !== 404) throw new UpstreamResponseError(status);
          }).catch(error => { instance.initialized.delete(site); throw error; }));
        }
        await instance.initialized.get(site);
      }
      if (signal.aborted) throw new Error('CatPawOpen request was cancelled');
      if (input.operation === 'settings') {
        const load = async (operation, params) => {
          const response = await send(`${input.site}/${operation}`, params, signal);
          if (response.status < 200 || response.status >= 300) return {};
          return JSON.parse(response.text);
        };
        const home = await load('home', {});
        const category = home.class?.[0]?.type_id;
        const items = home.list?.length || !category ? home.list :
          (await load('category', { id: category, page: 1, filter: true, filters: {} })).list;
        const item = items?.[0];
        let url = settingsPage(home, port) ?? settingsPage(item, port);
        if (!url && (typeof item?.vod_id === 'string' || typeof item?.vod_id === 'number')) {
          const detail = await load('detail', { id: item.vod_id });
          url = settingsPage(detail.list?.[0] ?? detail, port);
        }
        if (url) instance.mediaUntil = Date.now() + mediaGraceMs;
        return { url };
      }
      const response = config ? await send('/config', undefined, signal) : await send(`${input.site}/${input.operation}`, input.params ?? {}, signal);
      if (['search', 'homeVod'].includes(input.operation) &&
          (response.status === 404 || (response.status >= 200 && response.status < 300 && !response.text.trim()))) return { list: [] };
      if (response.status < 200 || response.status >= 300) throw new UpstreamResponseError(response.status);
      return input.operation === 'play'
        ? playbackPayload(response.text, port, () => { instance.mediaUntil = Date.now() + mediaGraceMs; })
        : JSON.parse(response.text);
    } finally { instance.calls--; }
  }

  const server = createServer(async (request, response) => {
    if (request.method !== 'POST' || request.url !== '/invoke' || request.headers.authorization !== `Bearer ${token}`) {
      response.writeHead(404).end();
      return;
    }
    if (active >= 8) { response.writeHead(503).end(); return; }
    const controller = new AbortController();
    response.once('close', () => controller.abort());
    active++;
    try {
      const input = JSON.parse(await readText(request, 128 * 1024));
      const result = await invoke(input, controller.signal);
      if (response.destroyed) return;
      response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(result));
    } catch (error) {
      if (!response.destroyed) {
        if (error instanceof UpstreamResponseError && error.status >= 400 && error.status <= 599) {
          response.setHeader('X-Marco-Upstream-Status', String(error.status));
        }
        response.writeHead(502).end('CatPawOpen request failed');
      }
    } finally { active--; }
  });
  function publish(port, wake) {
    writeFileSync(control + '.tmp', JSON.stringify({ port, wake }), { mode: 0o600 });
    renameSync(control + '.tmp', control);
  }
  server.listen(0, '127.0.0.1', () => {
    const port = server.address().port;
    const wakeFile = control + '.wake';
    writeFileSync(wakeFile, '', { mode: 0o600 });
    let pendingWake;
    watch(wakeFile, () => {
      let marker;
      try { marker = readFileSync(wakeFile, 'utf8').trim(); } catch { return; }
      if (!/^[a-f0-9-]{36}$/i.test(marker) || pendingWake === marker) return;
      pendingWake = marker;
      void listenAgain(server, server.listen.bind(server), port).then(
        () => publish(port, marker),
        () => { pendingWake = undefined; },
      );
    });
    publish(port);
  });
}

if (isMainThread) {
  if (require.main === module) startHost(process.argv[2], process.argv[3]);
} else {
  runBundle().catch(() => process.exit(1));
}
