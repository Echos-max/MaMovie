const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '../modules/marco-jvm');
const config = () => JSON.parse(fs.readFileSync(path.join(root,'expo-module.config.json'),'utf8'));
function verifyPlaceholder() {
  assert.equal(JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8')).name, 'marco-jvm');
  assert.deepEqual(config().platforms, [], 'Ordinary development build requires the non-native JVM placeholder.');
  assert.ok(fs.existsSync(path.join(root,'src/index.ts')), 'Missing JVM placeholder entry.');
}
function verifyJvm(target) {
  const c = config();
  assert.equal(JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8')).name, 'marco-jvm');
  assert.ok(c.platforms.includes('apple') && c.apple.modules.includes('MarcoJVMModule'), 'Missing generated JVM Apple registration.');
  for (const file of ['ios/MarcoJVM.podspec','ios/MarcoJVMModule.swift','ios/vendor/libMarcoJVM.a',
    'ios/vendor/MarcoJVMHome.bundle/JavaHost/host.jar','ios/vendor/MarcoJVMHome.bundle/lib/lib/modules']) {
    assert.ok(fs.statSync(path.join(root,file)).size > 0, 'Missing generated JVM input ' + file);
  }
  assert.equal(fs.readFileSync(path.join(root,'ios/vendor/target-platform.txt'),'utf8').trim(),target);
  console.log('OK: generated JVM inputs and target ' + target + ' (not a linked iOS binary).');
}
module.exports = { verifyPlaceholder, verifyJvm };
