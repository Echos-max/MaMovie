/* Local preflight. No uploads, signing, installs, or EAS build. */
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const requireFromLint = require('node:module').createRequire(require.resolve('eslint/package.json'));
const ignore = requireFromLint('ignore');
const yaml = requireFromLint('js-yaml');
const root = path.resolve(__dirname,'..');
const read = n => fs.readFileSync(path.join(root,n),'utf8');
const pkg = JSON.parse(read('package.json'));
assert.match(pkg.packageManager, /^pnpm@\d+\.\d+\.\d+$/);
assert.ok(!fs.existsSync(path.join(root,'package-lock.json')), 'Remove the stale active npm lockfile (keep a backup).');
// pnpm 12 can prepend a separate package-manager dependency document.
// Select the unique app importer instead of treating metadata as app deps.
const docs = yaml.loadAll(read('pnpm-lock.yaml')).filter(Boolean);
const appDocs = docs.filter(doc => doc.importers?.['.']?.dependencies);
assert.equal(appDocs.length, 1, 'Expected exactly one app dependency lockfile document');
const lock = appDocs[0].importers['.'];
for (const doc of docs) {
  const manager = doc.importers?.['.']?.packageManagerDependencies?.pnpm;
  if (manager) {
    const version = pkg.packageManager.slice('pnpm@'.length);
    assert.equal(manager.specifier, version, 'pnpm metadata specifier mismatch');
    assert.equal(manager.version, version, 'pnpm metadata version mismatch');
  }
}
for (const group of ['dependencies','devDependencies']) {
  const expected = pkg[group] || {};
  const actual = lock[group] || {};
  assert.deepEqual(Object.keys(actual).sort(),Object.keys(expected).sort(), 'Lockfile '+group+' differ');
  for (const [name,spec] of Object.entries(expected)) assert.equal(actual[name].specifier,spec,'Lockfile mismatch: '+name);
}
const matcher = ignore().add(read('.easignore'));
for (const name of ['package.json','pnpm-lock.yaml','pnpm-workspace.yaml','patches/expo-modules-jsi@58.0.24.patch',
  'modules/marco-jvm/package.json','modules/marco-jvm/expo-module.config.json','modules/marco-jvm/src/index.ts',
  'scripts/jvm-probe/native/expo-module.config.json','scripts/prepare-jvm-eas.js','scripts/prepare-ios-cpython.js',
  'modules/marco-cpython/ios/vendor/python-3.15.2-iOS-XCframework.tar.gz']) {
  assert.ok(fs.existsSync(path.join(root,name)), 'Missing build input: '+name);
  assert.equal(matcher.ignores(name),false,'EAS excludes required input: '+name);
}
for (const name of ['package-lock.json','modules/marco-cpython/ios/vendor/Python.xcframework/build/utils.sh','.env','.workbuddy/test.json']) {
  assert.equal(matcher.ignores(name),true,'Unexpected archive input: '+name);
}
require('./verify-jvm-inputs').verifyPlaceholder();
require('./prepare-ios-cpython').inspectArchive();
console.log('OK: pnpm lock, archive rules, JVM placeholder and pinned CPython input verified.');
