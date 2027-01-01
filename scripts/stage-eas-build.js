const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const requireFromLint = require('node:module').createRequire(require.resolve('eslint/package.json'));
const ignore = requireFromLint('ignore');
const root = path.resolve(__dirname, '..');
const matcher = ignore().add(fs.readFileSync(path.join(root, '.easignore'), 'utf8'));
const remotePython = process.argv.includes('--remote-cpython');
const pythonArchive = 'modules/marco-cpython/ios/vendor/python-3.15.2-iOS-XCframework.tar.gz';
if (remotePython) require('./prepare-ios-cpython').inspectArchive();
const dest = fs.mkdtempSync(path.join(os.tmpdir(), 'marco-eas-clean-'));
const dirs = ['assets', 'modules', 'patches', 'scripts', 'src', 'examples'];
const files = ['.easignore', '.gitignore', '.gitattributes', '.env.example', 'app.config.js', 'app.json', 'eas.json', 'eslint.config.js', 'package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'tsconfig.json', 'LICENSE', 'README.md'];
let count = 0, bytes = 0;
function copy(rel) {
  const source = path.join(root, rel), target = path.join(dest, rel);
  if (!fs.existsSync(source)) return;
  const stat = fs.lstatSync(source);
  const normalized = rel.split(path.sep).join('/') + (stat.isDirectory() ? '/' : '');
  if (matcher.ignores(normalized) || (remotePython && normalized === pythonArchive)) return;
  if (stat.isSymbolicLink()) throw new Error('Unexpected link in EAS inputs: ' + rel);
  if (stat.isDirectory()) {
    fs.mkdirSync(target, { recursive: true });
    for (const name of fs.readdirSync(source)) copy(path.join(rel, name));
  } else {
    assert.ok(stat.isFile(), 'Unexpected file type: ' + rel);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const nativeText = /\.(?:sh|bash|command|patch|mk)$/.test(rel) || path.basename(rel) === 'Makefile';
    if (nativeText) {
      const data = fs.readFileSync(source);
      const normalized = data.toString('utf8').replace(/\r\n/g, '\n');
      assert.ok(!normalized.includes('\r'), 'Unexpected CR in native build input: ' + rel);
      fs.writeFileSync(target, normalized); bytes += Buffer.byteLength(normalized);
    } else { fs.copyFileSync(source, target); bytes += stat.size; }
    count++;
  }
}
for (const entry of [...dirs, ...files]) copy(entry);
for (const entry of ['package.json','app.config.js','eas.json','pnpm-lock.yaml','pnpm-workspace.yaml','src','assets','scripts/prepare-jvm-eas.js',...(remotePython ? [] : [pythonArchive]),'modules/marco-jvm/expo-module.config.json','patches/expo-modules-jsi@58.0.24.patch']) assert.ok(fs.existsSync(path.join(dest,entry)), 'Missing staged input: '+entry);
for (const entry of ['.git','.env','.development-backups','.development-tests','package-lock.json','modules/marco-cpython/ios/vendor/Python.xcframework','modules/marco-cpython/ios/vendor/testbed','modules/marco-jvm/ios/vendor']) assert.ok(!fs.existsSync(path.join(dest,entry)), 'Unsafe staged input: '+entry);
if (remotePython) assert.ok(!fs.existsSync(path.join(dest, pythonArchive)), 'Remote CPython archive must not be staged');
// The CLI needs Expo config plugins to resolve locally; its archive always ignores node_modules.
fs.symlinkSync(path.join(root, 'node_modules'), path.join(dest, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
console.error(`Staged ${count} files, ${(bytes/1048576).toFixed(1)} MiB; no Git history, backups or local environment files.`);
console.log(dest);
