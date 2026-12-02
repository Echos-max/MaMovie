const assert = require('node:assert/strict');

const {
  getSourceRuntimeInfo,
} = require('./services/source-capabilities');

const {
  registerSourceAdapter,
  unregisterSourceAdapter,
} = require('./services/source-adapters');

const {
  getSourceCatalog,
} = require('./services/source-adapter-runtime');

const capabilities = ['catalog', 'search', 'detail', 'playback'];

function makeSource(apiKind, id = 1) {
  return {
    id,
    subscription_id: 1,
    site_key: `test-${id}`,
    name: `测试片源-${apiKind}`,
    api: 'https://example.com/api',
    site_type: 0,
    api_kind: apiKind,
    searchable: 1,
    quick_search: 1,
    filterable: 1,
    ext_json: null,
    raw_json: '{}',
    sort_order: 0,
  };
}

function checkAllStatus(info, expected) {
  for (const capability of capabilities) {
    assert.equal(
      info.capabilities[capability].status,
      expected,
      `${info.adapterId}.${capability} 状态不符合预期`,
    );
  }
}

async function main() {
  let passed = 0;

  // 1. 四种片源的默认能力状态
  const cases = [
    ['http-api', 'tvbox-http', 'pending'],
    ['csp-plugin', 'csp', 'unsupported'],
    ['external-code', 'external-code', 'unsupported'],
    ['unknown', 'unknown', 'unsupported'],
  ];

  for (const [apiKind, adapterId, expected] of cases) {
    const info = getSourceRuntimeInfo(makeSource(apiKind));

    assert.equal(info.adapterId, adapterId);
    assert.equal(info.adapterRegistered, false);
    checkAllStatus(info, expected);

    console.log(`PASS: ${apiKind} -> ${expected}`);
    passed++;
  }

  // 2. 已注册，但不支持当前片源
  unregisterSourceAdapter('tvbox-http');

  registerSourceAdapter({
    id: 'tvbox-http',
    supports: () => false,
    getCapabilities: () => {
      throw new Error('不应调用不兼容适配器的能力方法');
    },
  });

  const incompatibleInfo = getSourceRuntimeInfo(makeSource('http-api', 2));

  assert.equal(incompatibleInfo.adapterRegistered, true);
  checkAllStatus(incompatibleInfo, 'unsupported');

  console.log('PASS: 已注册但不兼容的适配器');
  passed++;

  // 3. 声明支持 catalog，但没有实现 getCatalog
  unregisterSourceAdapter('tvbox-http');

  registerSourceAdapter({
    id: 'tvbox-http',
    supports: () => true,
    getCapabilities: () => ({
      catalog: { status: 'supported', reason: null },
      search: { status: 'unsupported', reason: null },
      detail: { status: 'unsupported', reason: null },
      playback: { status: 'unsupported', reason: null },
    }),
  });

  let operationError = null;

  try {
    await getSourceCatalog(makeSource('http-api', 3), {});
  } catch (error) {
    operationError = error;
  }

  assert.ok(operationError, '预期操作未实现时应抛出错误');
  assert.equal(
    operationError.code,
    'OPERATION_NOT_IMPLEMENTED',
  );

  console.log('PASS: 缺少操作方法时返回 OPERATION_NOT_IMPLEMENTED');
  passed++;

  unregisterSourceAdapter('tvbox-http');

  console.log(`\n全部验证通过：${passed}/${passed}`);
}

main().catch((error) => {
  console.error('\n验证失败：');
  console.error(error);
  process.exitCode = 1;
});