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

async function fetchPlaylist(url, headers) {
  const response = await fetch(url, {
    headers,
    signal: AbortSignal.timeout(15000),
  });

  const contentType = response.headers.get('content-type') ?? '';
  const body = await response.text();

  console.log('HTTP 状态：', response.status);
  console.log('Content-Type：', contentType);
  console.log('播放列表长度：', body.length);

  if (!response.ok) {
    throw new Error(`播放列表请求失败：HTTP ${response.status}`);
  }

  if (!body.trimStart().startsWith('#EXTM3U')) {
    throw new Error('响应不是有效的 HLS 播放列表');
  }

  return body;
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

  if (!detail.episodes.length) {
    throw new Error('影片没有可用播放集数');
  }

  const playback = await cjysAdapter.getPlayback(source, detail.episodes[0]);
  const headers = playback.headers ?? {};

  let playlistUrl = playback.url;
  let mediaPlaylist = null;

  for (let level = 0; level < 4; level++) {
    console.log(`\n========== HLS 播放列表，第 ${level + 1} 层 ==========`);

    const body = await fetchPlaylist(playlistUrl, headers);
    const lines = body.split(/\r?\n/).map(line => line.trim()).filter(Boolean);

    const nextUri = lines.find(line => !line.startsWith('#'));

    if (!nextUri) {
      throw new Error('播放列表没有找到下一级 URI');
    }

    const hasStream = lines.some(line => line.startsWith('#EXT-X-STREAM-INF'));
    const hasSegment = lines.some(line => line.startsWith('#EXTINF'));

    if (hasSegment) {
      mediaPlaylist = { body, url: playlistUrl };
      break;
    }

    if (!hasStream && !nextUri.toLowerCase().includes('.m3u8')) {
      throw new Error('无法识别播放列表中的下一级资源');
    }

    playlistUrl = new URL(nextUri, playlistUrl).toString();
  }

  if (!mediaPlaylist) {
    throw new Error('超过最大层数，仍未找到媒体分片列表');
  }

  const mediaLines = mediaPlaylist.body
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean);

  const segmentUri = mediaLines.find(line => !line.startsWith('#'));

  if (!segmentUri) {
    throw new Error('媒体播放列表没有分片地址');
  }

  const segmentUrl = new URL(segmentUri, mediaPlaylist.url).toString();

  console.log('\n========== 首个媒体分片 Range 测试 ==========');

  const response = await fetch(segmentUrl, {
    headers: {
      ...headers,
      Range: 'bytes=0-1023',
    },
    signal: AbortSignal.timeout(15000),
  });

  console.log('HTTP 状态：', response.status);
  console.log('Content-Type：', response.headers.get('content-type'));
  console.log('Content-Range：', response.headers.get('content-range'));
  console.log('Accept-Ranges：', response.headers.get('accept-ranges'));

  if (!response.ok) {
    throw new Error(`媒体分片请求失败：HTTP ${response.status}`);
  }

  if (!response.body) {
    throw new Error('媒体分片响应没有数据流');
  }

  const reader = response.body.getReader();

  try {
    const firstChunk = await reader.read();
    console.log('实际读取字节数：', firstChunk.value?.byteLength ?? 0);

    if (firstChunk.done || !firstChunk.value?.byteLength) {
      throw new Error('媒体分片没有返回有效数据');
    }
  } finally {
    await reader.cancel().catch(() => {});
  }

  console.log('\nCJYS_HLS_SMOKE_PASS');
})().catch(error => {
  console.error('\nCJYS_HLS_SMOKE_FAILED');
  console.error(error);
  process.exitCode = 1;
});