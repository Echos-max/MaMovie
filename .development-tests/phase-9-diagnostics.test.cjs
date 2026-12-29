const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');

function countMatches(text, expression) {
  return [...text.matchAll(expression)].length;
}

const quickjs = fs.readFileSync(path.join(root, 'src/app/quickjs-diagnostics.tsx'), 'utf8');
const cpython = fs.readFileSync(path.join(root, 'src/app/cpython-diagnostics.tsx'), 'utf8');
const sourceDiagnostics = fs.readFileSync(path.join(root, 'src/app/source-diagnostics.tsx'), 'utf8');
const quickjsTests = countMatches(quickjs, /^\s+name: '/gm);
const cpythonTests = countMatches(cpython, /await runCase\('/g);

assert.equal(quickjsTests, 11, 'QuickJS 实际测试项数量应为 11');
assert.match(quickjs, /const QUICKJS_DIAGNOSTIC_TEST_COUNT = 11;/);
assert.match(quickjs, /运行全部 \{QUICKJS_DIAGNOSTIC_TEST_COUNT\} 项测试/);
assert.match(quickjs, /已完成 \{results.length\}\/\{QUICKJS_DIAGNOSTIC_TEST_COUNT\}/);
assert.match(quickjs, /results.length === QUICKJS_DIAGNOSTIC_TEST_COUNT/);
assert.equal(cpythonTests, 32, 'CPython 真机诊断用例数量应为 32');
assert.match(sourceDiagnostics, /listMovieSourceRuntimeInfo/);
assert.match(sourceDiagnostics, /capabilities/);
assert.match(sourceDiagnostics, /drpy/);

console.log(`阶段 9 诊断静态检查通过：${quickjsTests} 项 QuickJS、${cpythonTests} 项 CPython 用例与能力诊断入口均一致`);
