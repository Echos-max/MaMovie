const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');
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

const { parseTvBoxConfig } = require(path.join(root, 'src/services/subscription-parser.ts'));
const { resolveYingxiaPortScriptUrl } = require(path.join(root, 'src/services/source-adapters/yingxia-port-manifest.ts'));
const { cspAdapter, setCspScriptRuntimeProbe } = require(path.join(root, 'src/services/source-adapters/csp-adapter.ts'));
const { setCspJvmModuleLoader } = require(path.join(root, 'src/services/source-adapters/csp-jvm-port.ts'));

function source(overrides = {}) {
  return {
    id: 1,
    subscription_id: 2,
    site_key: 'a',
    name: 'A',
    api: 'csp_Jianpian',
    site_type: 3,
    api_kind: 'csp-plugin',
    searchable: 1,
    quick_search: 1,
    filterable: 1,
    ext_json: '""',
    raw_json: '{}',
    sort_order: 0,
    subscription_yingxia_ports_json: JSON.stringify({
      Jianpian: '../js/port-jianpian.js',
      Other: 'https://cdn.example/other.js',
      Invalid: 'file:///etc/passwd',
      WrongType: 7,
    }),
    subscription_config_origin_url: 'https://sub.example/path/config.json',
    ...overrides,
  };
}

async function main() {
  const parsed = parseTvBoxConfig({
    yingxia: { version: 1 },
    sites: [{ key: 'a', type: 3, api: 'csp_Jianpian' }],
    yingxiaPorts: {
      Jianpian: '../js/port-jianpian.js',
      Other: 'https://cdn.example/other.js',
      Invalid: 'file:///etc/passwd',
      Empty: '  ',
      Bad: { url: 'https://bad.example/x.js' },
    },
  }, 'https://sub.example/final/config.json');

  assert.deepEqual(parsed.yingxiaPorts, {
    Jianpian: '../js/port-jianpian.js',
    Other: 'https://cdn.example/other.js',
    Invalid: 'file:///etc/passwd',
    Empty: '  ',
  });
  assert.equal(parsed.configOriginUrl, 'https://sub.example/final/config.json');

  const resolved = resolveYingxiaPortScriptUrl(source());
  assert.equal(resolved, 'https://sub.example/js/port-jianpian.js');

  assert.equal(resolveYingxiaPortScriptUrl(source({ site_type: 1 })), null);
  assert.equal(resolveYingxiaPortScriptUrl(source({ api: 'csp_jianpian' })), null,
    'class matching follows the case-sensitive upstream map contract');
  assert.equal(resolveYingxiaPortScriptUrl(source({ ext_json: '"./rule.js"' })), null);
  assert.equal(resolveYingxiaPortScriptUrl(source({ ext_json: '"https://host/rule.py?x=1"' })), null);
  assert.equal(resolveYingxiaPortScriptUrl(source({ ext_json: '{"filter":"x.js"}' })) ,
    'https://sub.example/js/port-jianpian.js');
  assert.equal(resolveYingxiaPortScriptUrl(source({
    subscription_yingxia_ports_json: JSON.stringify({ Jianpian: 'file:///etc/passwd' }),
  })), null);
  assert.equal(resolveYingxiaPortScriptUrl(source({
    subscription_config_origin_url: null,
  })), null);

  assert.equal(resolveYingxiaPortScriptUrl(source({
    subscription_config_origin_url: null,
    subscription_yingxia_ports_json: JSON.stringify({Jianpian:'https://example.test/port.js'}),
  })), 'https://example.test/port.js');
  assert.equal(resolveYingxiaPortScriptUrl(source({
    subscription_yingxia_ports_json: JSON.stringify({Jianpian:'https://user:pass@example.test/port.js'}),
  })), null);
  const capabilities = cspAdapter.getCapabilities(source());
  assert.equal(capabilities.catalog.status, 'supported');
  assert.match(capabilities.catalog.reason, /需运行验证/);
  assert.equal(cspAdapter.getCapabilities(source({ subscription_yingxia_ports_json: '{}' })).catalog.status, 'pending');
  setCspScriptRuntimeProbe(() => false);
  setCspJvmModuleLoader(() => ({
    supportsBundledPlugin: name => name === 'com.github.catvod.spider.Jianpian',
    invokeBundledPlugin: async () => '{}',
  }));
  assert.equal(cspAdapter.getCapabilities(source()).catalog.status, 'supported');

  console.log('Yingxia 移植声明解析与地址映射测试通过。');
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
