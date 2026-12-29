// EAS pre-install runs before npm dependencies are available. Keep this file
// self-contained and verify every input before extracting or compiling it.
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const release = 'libmpv-xcframeworks_v0.6.0_ios-universal-video-default';
const inputs = [
  ['marco-vod-mpv-0.6.0-ios-default.tar.gz',
    `https://github.com/media-kit/libmpv-darwin-build/releases/download/v0.6.0/${release}.tar.gz`,
    'a95bc18508af26136b8a408341c05b5585d644ec013f00ac07db09d2e28d36ae'],
  ['marco-mpv-0360-client.h','https://raw.githubusercontent.com/mpv-player/mpv/v0.36.0/libmpv/client.h',
    '287181025de368777fa30f6f636c1915e77cc551ffe132993528f08ff4a64ae4'],
  ['marco-mpv-0360-render.h','https://raw.githubusercontent.com/mpv-player/mpv/v0.36.0/libmpv/render.h',
    '0a93aa38bd3994f96860c1d68adafeba87c97b174456d13ec0b18a855180bd19'],
];

function verifiedFile([name, url, expected]) {
  const target = path.join(os.tmpdir(), name);
  const matches = file => fs.existsSync(file) && createHash('sha256').update(fs.readFileSync(file)).digest('hex') === expected;
  if (!matches(target)) {
    const temp = target + '.' + process.pid;
    execFileSync('curl', ['-fsSL', '--proto', '=https', '--retry', '4', '--connect-timeout', '20',
      '--max-time', '240', '-o', temp, url], { stdio: 'inherit' });
    if (!matches(temp)) throw new Error('Invalid SHA-256 for ' + name);
    fs.renameSync(temp, target);
  }
  return target;
}

function prepareMedia(verifyOnly = false) {
  const [archive, client, render] = inputs.map(verifiedFile);
  const listing = execFileSync('tar', ['-tzf', archive], { encoding: 'utf8' }).trim().split(/\r?\n/);
  if (!listing.every(name => name.startsWith(release + '/') && !name.split('/').includes('..'))) {
    throw new Error('Unexpected media runtime archive layout');
  }
  const frameworks = listing.filter(name => /\/[^/]+\.xcframework\/Info.plist$/.test(name));
  if (frameworks.length < 10 || !listing.includes(`${release}/Mpv.xcframework/ios-arm64/Mpv.framework/Mpv`)) {
    throw new Error('Missing Apple arm64 mpv framework');
  }
  console.log(`Verified mpv 0.36.0 headers and ${frameworks.length} iOS media frameworks.`);
  if (verifyOnly) return;
  const vendor = path.resolve(__dirname, '../modules/marco-avplayer/ios/vendor/mpv');
  fs.mkdirSync(path.join(vendor, 'include'), { recursive: true });
  execFileSync('tar', ['-xzf', archive, '--strip-components', '1', '-C', vendor], { stdio: 'inherit' });
  fs.copyFileSync(client, path.join(vendor, 'include/client.h'));
  fs.copyFileSync(render, path.join(vendor, 'include/render.h'));
  fs.writeFileSync(path.join(vendor, 'marco-media-ca.crt'), require('node:tls').rootCertificates.join('\n') + '\n');
  for (const file of frameworks) {
    if (!fs.existsSync(path.join(vendor, file.slice(release.length + 1)))) throw new Error('Missing ' + file);
  }
}
module.exports = prepareMedia;
if (require.main === module) prepareMedia(process.argv.includes('--verify-only'));
