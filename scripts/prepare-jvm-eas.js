const { execFileSync } = require('node:child_process');
const { existsSync, readFileSync } = require('node:fs');
const path = require('node:path');

if (process.env.EAS_BUILD_PLATFORM === 'ios') {
  require('./prepare-ios-cpython').preparePython();
  require('./prepare-ios-media')();
  if (process.env.MARCO_AETHER === '1') {
    const target = process.env.MARCO_JVM_TARGET === 'simulator' ? 'simulator' : 'device';
    execFileSync('bash', [path.join(__dirname, 'build-aether-ios.sh'), target], { stdio: 'inherit' });
  }
}

if (process.env.MARCO_CATPAW_NODE === '1' && process.env.EAS_BUILD_PLATFORM !== 'android') {
  require('./prepare-ios-catpaw')();
}

if (process.env.MARCO_JVM_SMOKE === '1') {
  if (process.env.EAS_BUILD_PLATFORM && process.env.EAS_BUILD_PLATFORM !== 'ios') {
    throw new Error('The JVM smoke build targets iOS.');
  }

  const script = path.join(__dirname, 'jvm-probe', 'build-yingxia-apple-module.sh');
  const simulator = process.env.MARCO_JVM_TARGET === 'simulator';
  const target = simulator ? 'ios-simulator' : 'ios';
  const modulePath = path.join(__dirname, '..', 'modules', 'marco-jvm', 'ios', 'vendor');
  const platformFile = path.join(modulePath, 'target-platform.txt');
  if (existsSync(platformFile)) {
    if (readFileSync(platformFile, 'utf8').trim() !== (simulator ? 'ios-simulator' : 'ios')) {
      throw new Error('The prepared JVM module targets a different iOS platform.');
    }
  } else {
    execFileSync('bash', [script, target, path.dirname(path.dirname(modulePath))], { stdio: 'inherit' });
  }
  require('./verify-jvm-inputs').verifyJvm(target);
} else if (process.env.EAS_BUILD_PLATFORM) {
  require('./verify-jvm-inputs').verifyPlaceholder();
}
