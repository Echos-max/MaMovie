const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = (relative) => fs.readFileSync(path.join(root, relative), 'utf8');
const runtimeC = read('modules/marco-quickjs/ios/QuickJSRuntime.c');
const runtimeH = read('modules/marco-quickjs/ios/QuickJSRuntime.h');
const nativeSwift = read('modules/marco-quickjs/ios/MarcoQuickJSModule.swift');
const nativeTs = read('modules/marco-quickjs/src/index.ts');
const runtimeTs = read('src/services/script-runtimes/quickjs-runtime.ts');
const spider = read('src/services/source-adapters/javascript-spider-adapter.ts');

assert.match(runtimeC, /JS_SetModuleLoaderFunc\(session->runtime, marco_module_normalize, marco_module_loader, session\)/);
assert.match(runtimeC, /JS_SetDynamicImportFunc\(session->runtime, marco_dynamic_import, session\)/);
assert.match(runtimeC, /JS_LoadModule\(/);
assert.match(runtimeC, /JS_EVAL_TYPE_MODULE\s*\|\s*JS_EVAL_FLAG_COMPILE_ONLY/);
assert.match(runtimeC, /JS_EvalFunction\(/);
assert.match(runtimeC, /JS_GetModuleNamespace\(/);
assert.match(runtimeC, /MARCO_MAX_MODULE_COUNT/);
assert.match(runtimeC, /MARCO_MAX_MODULE_BYTES/);
assert.match(runtimeC, /Only HTTP\(S\) ES Module URLs are supported/);
assert.match(runtimeC, /Bare ES Module imports are not supported/);
assert.match(runtimeC, /__marcoDefaultHeaders/);
assert.match(runtimeH, /MarcoQuickJSEvaluateModule\(/);
assert.match(nativeSwift, /AsyncFunction\("evaluateModule"\)/);
assert.match(nativeSwift, /MarcoQuickJSEvaluateModule\(/);
assert.match(nativeTs, /evaluateQuickJSNativeModule/);
assert.match(runtimeTs, /async executeModule\(/);
assert.match(spider, /session\.executeModule\(script, moduleURL/);
assert.match(spider, /__marcoModuleNamespace\.default/);

console.log('QuickJS ES Module 静态集成测试通过：18 项断言');
