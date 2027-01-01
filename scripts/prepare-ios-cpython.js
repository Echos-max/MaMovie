// EAS pre-install: restore the complete pinned XCFramework before Expo autolinking.
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');

const vendor = path.resolve(__dirname, '../modules/marco-cpython/ios/vendor');
const archive = path.join(vendor, 'python-3.15.2-iOS-XCframework.tar.gz');
const expectedHash = '0f9fc7f61ceb8278a69fc7ec6089aad81789a96fa42f31cfe6d2f5f860d20a62';
const officialArchiveURL = 'https://www.python.org/ftp/python/3.15.2/python-3.15.2-iOS-XCframework.tar.gz';
const expectedBytes = 86187886;
function verifyArchiveHash(file) {
  if (fs.statSync(file).size !== expectedBytes || createHash('sha256').update(fs.readFileSync(file)).digest('hex') !== expectedHash) {
    throw new Error('CPython archive SHA-256 or size mismatch.');
  }
}
function ensureArchive() {
  if (fs.existsSync(archive)) return;
  if (process.env.EAS_BUILD_PLATFORM !== 'ios') throw new Error('Missing local CPython archive: ' + archive);
  fs.mkdirSync(vendor, { recursive: true });
  const staging = fs.mkdtempSync(path.join(vendor, '.python-download-'));
  const temporary = path.join(staging, 'archive.tar.gz');
  try {
    execFileSync('curl', ['--fail','--show-error','--silent','--location','--proto','=https','--proto-redir','=https','--retry','3','--connect-timeout','20','--max-time','300','--max-filesize',String(expectedBytes),'--output',temporary,officialArchiveURL], { stdio: 'inherit' });
    verifyArchiveHash(temporary);
    fs.renameSync(temporary, archive);
  } finally {
    fs.rmSync(temporary, { force: true });
    fs.rmdirSync(staging);
  }
}
const required = [
  'Info.plist', 'build/utils.sh', 'build/iOS-dylib-Info-template.plist',
  'lib/python3.15/encodings/__init__.py', 'lib/python3.15/ssl.py',
  'ios-arm64/Python.framework/Python', 'ios-arm64/Python.framework/Headers/Python.h',
  'ios-arm64_x86_64-simulator/Python.framework/Python',
];
const deviceDyn = 'ios-arm64/lib-arm64/python3.15/lib-dynload/';
const simulatorDyn = 'ios-arm64_x86_64-simulator/lib-arm64/python3.15/lib-dynload/';
function verifyFramework(framework) {
  for (const name of required) {
    if (!fs.existsSync(path.join(framework, name))) throw new Error('Incomplete CPython framework: ' + name);
  }
  for (const dir of [deviceDyn, simulatorDyn]) {
    if (!fs.existsSync(path.join(framework, dir)) || !fs.readdirSync(path.join(framework, dir)).some(n => /^_ssl\..+\.so$/.test(n))) {
      throw new Error('Incomplete CPython SSL slice: ' + dir);
    }
  }
}
function inspectArchive() {
  verifyArchiveHash(archive);
  const names = execFileSync('tar', ['-tzf', archive], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 })
    .split(/\r?\n/).filter(Boolean).map(n => n.replace(/^\.\//, ''));
  if (names.some(n => n && (!(n.startsWith('Python.xcframework/') || n.startsWith('testbed/')) || n.split('/').includes('..') || n.includes('\\')))) {
    throw new Error('Unexpected CPython archive path.');
  }
  for (const name of required) {
    if (!names.includes('Python.xcframework/' + name)) throw new Error('CPython archive missing ' + name);
  }
  for (const dir of [deviceDyn, simulatorDyn]) {
    if (!names.some(n => n.startsWith('Python.xcframework/' + dir + '_ssl.') && n.endsWith('.so'))) {
      throw new Error('CPython archive missing SSL slice ' + dir);
    }
  }
  console.log('OK: pinned CPython archive includes shared stdlib, build helpers and device/simulator slices.');
}
function preparePython() {
  const destination = path.join(vendor, 'Python.xcframework');
  if (fs.existsSync(destination)) {
    verifyFramework(destination); // Never replace an existing local framework silently.
    return;
  }
  ensureArchive();
  inspectArchive();
  const stage = fs.mkdtempSync(path.join(vendor, '.python-stage-'));
  try {
    execFileSync('tar', ['-xzf', archive, '-C', stage, './Python.xcframework'], { stdio: 'inherit' });
    const extracted = path.join(stage, 'Python.xcframework');
    verifyFramework(extracted);
    fs.renameSync(extracted, destination);
  } finally {
    if (path.dirname(stage) === vendor && path.basename(stage).startsWith('.python-stage-')) {
      fs.rmSync(stage, { recursive: true, force: true });
    }
  }
}
module.exports = { preparePython, inspectArchive, verifyFramework };
if (require.main === module) {
  if (process.argv.includes('--verify-only')) inspectArchive();
  else preparePython();
}
