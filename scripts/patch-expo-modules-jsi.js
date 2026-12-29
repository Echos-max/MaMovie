#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.resolve(process.env.MARCO_PROJECT_ROOT || path.resolve(__dirname, '..'));
const VERSION_PREFIX = 'expo-modules-jsi@58.0.24';
const RELATIVE_FILE = path.join(
  'apple', 'Sources', 'ExpoModulesJSI', 'Runtime', 'Values', 'JavaScriptObject.swift'
);
const CLEAN = process.argv.includes('--clean');


function warnAboutXcodeVersion() {
  try {
    const versionText = execFileSync('xcodebuild', ['-version'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    const match = versionText.match(/^Xcode\s+(\d+)\.(\d+)/m);
    if (!match) return;
    const major = Number(match[1]);
    const minor = Number(match[2]);
    if (major < 26 || (major === 26 && minor < 4)) {
      console.warn(`[MarcoMovie iOS] 警告：检测到 Xcode ${major}.${minor}。Expo SDK 58 官方要求 Xcode 26.4 或更高版本；当前继续使用 Swift 兼容补丁属于非官方兼容尝试。`);
    }
  } catch {
    console.warn('[MarcoMovie iOS] 未能读取 xcodebuild 版本；请确认已安装并选中正确的 Xcode。');
  }
}

function uniqueRealPaths(paths) {
  const seen = new Set();
  return paths.filter((candidate) => {
    try {
      const real = fs.realpathSync(candidate);
      if (seen.has(real)) return false;
      seen.add(real);
      return true;
    } catch {
      return false;
    }
  });
}

function findPackageFiles() {
  const candidates = [];
  const direct = path.join(ROOT, 'node_modules', 'expo-modules-jsi', RELATIVE_FILE);
  if (fs.existsSync(direct)) candidates.push(direct);

  const virtualStore = path.join(ROOT, 'node_modules', '.pnpm');
  if (fs.existsSync(virtualStore)) {
    for (const entry of fs.readdirSync(virtualStore)) {
      if (!entry.startsWith(VERSION_PREFIX)) continue;
      candidates.push(path.join(virtualStore, entry, 'node_modules', 'expo-modules-jsi', RELATIVE_FILE));
    }
  }
  return uniqueRealPaths(candidates);
}

function patchFile(file) {
  let source = fs.readFileSync(file, 'utf8');
  const addressDeclaration = 'let slotAddress = UInt(bitPattern: slot)';
  const pointerRebuild = 'let slot = UnsafeMutablePointer<facebook.jsi.Value>(bitPattern: slotAddress)!';

  const patchedCallPattern = /try JavaScriptActor\.assumeIsolated \{\r?\n\s*let slot = UnsafeMutablePointer<facebook\.jsi\.Value>\(bitPattern: slotAddress\)!\r?\n\s*try encode\(JavaScriptValue\.Slot\(slot\), runtime\)/;
  if (source.includes(addressDeclaration) && patchedCallPattern.test(source)) {
    return { changed: false, source };
  }

  const originalDeclaration = /^(\s*)nonisolated\(unsafe\) let slot = buffer\.baseAddress!$/m;
  const declarationMatch = source.match(originalDeclaration);
  if (!declarationMatch) {
    throw new Error(`源文件既不是未修复版本，也不是完整补丁版本：${file}`);
  }

  const declarationIndent = declarationMatch[1];
  source = source.replace(
    originalDeclaration,
    [
      `${declarationIndent}let slot = buffer.baseAddress!`,
      `${declarationIndent}// Pass the address as a plain integer so the isolated closure doesn't capture a non-Sendable pointer.`,
      `${declarationIndent}// The isolated closure below runs synchronously on this thread.`,
      `${declarationIndent}let slotAddress = UInt(bitPattern: slot)`,
    ].join('\n')
  );

  const closurePattern = /^(\s*)try JavaScriptActor\.assumeIsolated \{\r?\n(\s*)try encode\(JavaScriptValue\.Slot\(slot\), runtime\)$/m;
  if (!closurePattern.test(source)) {
    throw new Error(`找不到预期的 JavaScriptActor/encode 代码块，拒绝盲目修改：${file}`);
  }
  source = source.replace(
    closurePattern,
    (_match, outerIndent, innerIndent) =>
      `${outerIndent}try JavaScriptActor.assumeIsolated {\n` +
      `${innerIndent}${pointerRebuild}\n` +
      `${innerIndent}try encode(JavaScriptValue.Slot(slot), runtime)`
  );

  if (!source.includes(addressDeclaration) || !source.includes(pointerRebuild)) {
    throw new Error(`补丁写入后校验失败：${file}`);
  }

  fs.writeFileSync(file, source, 'utf8');
  return { changed: true, source };
}

function cleanBuildCaches(packageRoot) {
  const appleRoot = path.join(packageRoot, 'apple');
  for (const name of ['.DerivedData', '.build', '.swiftpm']) {
    fs.rmSync(path.join(appleRoot, name), { recursive: true, force: true });
  }
  const products = path.join(appleRoot, 'Products', 'ExpoModulesJSI.xcframework');
  if (fs.existsSync(products)) {
    const walk = (dir) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.name === '.build-hash') fs.rmSync(full, { force: true });
      }
    };
    walk(products);
  }
}

warnAboutXcodeVersion();

const files = findPackageFiles();
if (files.length === 0) {
  console.error(`[MarcoMovie iOS] 未找到 ${VERSION_PREFIX}。请先在项目根目录运行 pnpm install。`);
  process.exit(1);
}

let changedCount = 0;
for (const file of files) {
  const result = patchFile(file);
  if (result.changed) changedCount += 1;
  console.log(`[MarcoMovie iOS] ${result.changed ? '已修复' : '已验证'}: ${path.relative(ROOT, file)}`);
  const packageRoot = path.resolve(path.dirname(file), '../../../../../');
  if (CLEAN) {
    cleanBuildCaches(packageRoot);
    console.log(`[MarcoMovie iOS] 已清理 ExpoModulesJSI 缓存: ${path.relative(ROOT, packageRoot)}`);
  }
}

console.log(`[MarcoMovie iOS] 检查完成：${files.length} 个安装副本，${changedCount} 个需要写入补丁。`);
