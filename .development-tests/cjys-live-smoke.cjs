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

async function run(name, task) {
  console.log(`\n========== ${name} ==========`);
  try {
    const result = await task();
    console.log('结果：成功');
    return result;
  } catch (error) {
    console.log('结果：失败');
    console.log('原因：', error instanceof Error ? error.message : String(error));
    return null;
  }
}

(async () => {
  const catalog = await run('电影分类', () =>
    cjysAdapter.getCatalog(source, {
      categoryId: '1',
      page: 1,
      pageSize: 20,
    }),
  );

  if (catalog) {
    console.log('影片数量：', catalog.items.length);
    console.log('hasMore：', catalog.hasMore);
    console.log('首部影片：', catalog.items[0]?.title ?? '无');
  }

  const search = await run('关键词搜索', () =>
    cjysAdapter.search(source, {
      keyword: '面包超人',
      page: 1,
      pageSize: 20,
    }),
  );

  if (search) {
    console.log('搜索结果数量：', search.items.length);
    console.log('首条结果：', search.items[0]?.title ?? '无');
  }

  const item = {
    id: '45386',
    sourceId: source.id,
    sourceKey: source.site_key,
    title: '面包超人 恰彭的英雄！',
    posterUrl: null,
    detailUrl: 'https://cjysw.cc/voddetail/45386.html',
    year: '2025',
    remarks: null,
  };

  const detail = await run('影片详情', () =>
    cjysAdapter.getDetail(source, item),
  );

  if (detail) {
    console.log('影片名称：', detail.title);
    console.log('影片年份：', detail.year);
    console.log('播放线路数量：', new Set(detail.episodes.map(e => e.lineId)).size);
    console.log('播放集数：', detail.episodes.length);
    console.log('首条线路：', detail.episodes[0]?.lineName ?? '无');

    if (detail.episodes.length > 0) {
      const playback = await run('播放地址解析', () =>
        cjysAdapter.getPlayback(source, detail.episodes[0]),
      );

      if (playback) {
        const url = new URL(playback.url);
        console.log('视频协议：', url.protocol);
        console.log('视频域名：', url.host);
        console.log('视频路径：', url.pathname);
        console.log('请求头：', Object.keys(playback.headers ?? {}).join(', '));
      }
    }
  }

  console.log('\nCJYS_LIVE_SMOKE_FINISHED');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});