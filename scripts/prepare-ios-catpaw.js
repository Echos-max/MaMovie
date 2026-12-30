const { execFileSync } = require('node:child_process');
const { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync } = require('node:fs');
const path = require('node:path');

const release = 'v26.13.0-tvbox.2';
const base = `https://github.com/jo32/nodejs-mobile/releases/download/${release}`;
const archive = 'nodejs-mobile-v26.13.0-apple.zip';
const assetHash = '1cefe7a6d9ab7216236b733456e70067a488e0d2cc80e37aa85c56a7f9b0d667';
const licenseHash = '12d632aa78f637d8c899f19d4549538c477b6df3836fe86731cd821f750abac8';

function download(directory, asset, expected) {
  const file = path.join(directory, asset);
  execFileSync('curl', ['-fsSL', '--retry', '2', '--connect-timeout', '20', '--max-time', '360', '-o', file, `${base}/${asset}`], { stdio: 'inherit' });
  const digest = execFileSync('shasum', ['-a', '256', file], { encoding: 'utf8' }).split(/\s+/)[0];
  if (digest !== expected) throw new Error(`NodeMobile ${asset} does not match its pinned SHA-256.`);
  return file;
}

function prepare() {
  const parent = path.resolve(__dirname, '..', 'modules/marco-avplayer/ios/vendor');
  const destination = path.join(parent, 'node');
  if (existsSync(path.join(destination, 'NodeMobile.xcframework/Info.plist'))) return;
  mkdirSync(parent, { recursive: true });
  const staging = mkdtempSync(path.join(parent, '.node-'));
  try {
    const framework = download(staging, archive, assetHash);
    const license = download(staging, 'LICENSE', licenseHash);
    const prepared = path.join(staging, 'prepared');
    mkdirSync(prepared);
    execFileSync('unzip', ['-q', framework, 'NodeMobile.xcframework/*', '-d', prepared]);
    renameSync(license, path.join(prepared, 'LICENSE.node'));
    renameSync(prepared, destination);
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

module.exports = prepare;
if (require.main === module) prepare();
