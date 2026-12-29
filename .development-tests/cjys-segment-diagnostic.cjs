const dns = require('node:dns').promises;
const net = require('node:net');
const { cjysAdapter } = require('./cjys-runtime-smoke/services/source-adapters/cjys-adapter.js');

const source = {
  id: 999,
  subscription_id: 1,
  site_key: 'cjys-test',
  name: '初见影视测试',
  api: './py/初见影视.py',
  site_type: null,
  api_kind: 'external-code',
  searchable: 1,
  quick_search: 1,
  filterable: 1,
  ext_json: null,
  raw_json: '{}',
  sort_order: 0,
};

function testTcp(host, port) {
  return new Promise(resolve => {
    const socket = net.createConnection({ host, port });
    const timer = setTimeout(() => {
      socket.destroy();
      resolve('TIMEOUT');
    }, 8000);

    socket.once('connect', () => {
      clearTimeout(timer);
      socket.destroy();
      resolve('CONNECTED');
    });

    socket.once('error', error => {
      clearTimeout(timer);
      resolve(error.code ?? error.message);
    });
  });
}

(async () => {
  const detail = await cjysAdapter.getDetail(source, {
    id: '45386',
    sourceId: source.id,
    sourceKey: source.site_key,
    title: '面包超人 恰彭的英雄！',
    posterUrl: null,
    detailUrl: 'https://cjysw.cc/voddetail/45386.html',
    year: '2025',
    remarks: null,
  });

  const playback = await cjysAdapter.getPlayback(source, detail.episodes[0]);
  const headers = playback.headers ?? {};

  const masterResponse = await fetch(playback.url, {
    headers,
    signal: AbortSignal.timeout(15000),
  });
  if (!masterResponse.ok) throw new Error(`主列表 HTTP ${masterResponse.status}`);

  const master = await masterResponse.text();
  const childPath = master.split(/\r?\n/).map(x => x.trim())
    .find(x => x && !x.startsWith('#'));
  if (!childPath) throw new Error('主列表没有子列表地址');

  const childUrl = new URL(childPath, playback.url).toString();
  const childResponse = await fetch(childUrl, {
    headers,
    signal: AbortSignal.timeout(15000),
  });
  if (!childResponse.ok) throw new Error(`子列表 HTTP ${childResponse.status}`);

  const child = await childResponse.text();
  const segmentPath = child.split(/\r?\n/).map(x => x.trim())
    .find(x => x && !x.startsWith('#'));
  if (!segmentPath) throw new Error('子列表没有媒体分片地址');

  const segmentUrl = new URL(segmentPath, childUrl);
  const host = segmentUrl.hostname;

  console.log('分片服务器域名：', host);

  console.log('\n========== DNS ==========');
  try {
    const records = await dns.lookup(host, { all: true });
    console.log(records);
  } catch (error) {
    console.log('DNS 失败：', error.code ?? error.message);
  }

  console.log('\n========== TCP 443 ==========');
  console.log(await testTcp(host, 443));

  console.log('\n========== 分片 Range 请求（最多 3 次） ==========');

  for (let attempt = 1; attempt <= 3; attempt++) {
    console.log(`第 ${attempt} 次尝试`);

    try {
      const response = await fetch(segmentUrl, {
        headers: { ...headers, Range: 'bytes=0-1023' },
        signal: AbortSignal.timeout(20000),
      });

      console.log('HTTP：', response.status);
      console.log('Content-Type：', response.headers.get('content-type'));
      console.log('Content-Range：', response.headers.get('content-range'));

      if (!response.ok) throw new Error(`HTTP ${response.status}`);

      const reader = response.body.getReader();
      try {
        const result = await reader.read();
        console.log('读取字节数：', result.value?.byteLength ?? 0);
        if (!result.value?.byteLength) throw new Error('分片没有返回数据');
      } finally {
        await reader.cancel().catch(() => {});
      }

      console.log('CJYS_SEGMENT_REACHABLE');
      return;
    } catch (error) {
      console.log('请求失败：', error.cause?.code ?? error.message);
    }
  }

  console.log('\nCJYS_SEGMENT_UNREACHABLE');
})().catch(error => {
  console.error('诊断脚本异常：', error);
  process.exitCode = 1;
});