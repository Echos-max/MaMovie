/* Static check only: does not compile, sign, install or start an EAS build. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname,'..');
const pkg = require.resolve('expo-modules-autolinking/package.json',{paths:[require.resolve('expo/package.json',{paths:[root]})]});
const cli = path.resolve(path.dirname(pkg),require(pkg).bin['expo-modules-autolinking']);
const wanted = [
  ['marco-avplayer','MarcoAVPlayer','MarcoAVPlayerModule'],
  ['marco-avplayer','MarcoAVPlayer','MarcoRoutePickerModule'],
  ['marco-avplayer','MarcoAVPlayer','MarcoWebMediaModule'],
  ['marco-avplayer','MarcoAVPlayer','MarcoCatPawModule'],
  ['marco-cpython','MarcoCPython','MarcoCPythonModule'],
  ['marco-quickjs','MarcoQuickJS','MarcoQuickJSModule'],
];
const run = args => execFileSync(process.execPath,[cli,...args],{cwd:root,encoding:'utf8'});
const resolved=JSON.parse(run(['resolve','--platform','apple','--json']));
const jvm = require('./verify-jvm-inputs');
const actualJvm = resolved.modules.some(module => module.packageName === 'marco-jvm');
if (actualJvm || process.argv.includes('--require-jvm') || process.env.MARCO_JVM_SMOKE === '1') {
  jvm.verifyJvm(process.env.MARCO_JVM_TARGET === 'simulator' ? 'ios-simulator' : 'ios');
  wanted.push(['marco-jvm','MarcoJVM','MarcoJVMModule']);
} else {
  jvm.verifyPlaceholder();
  console.log('OK: ordinary build uses JVM placeholder; native JVM registration requires development-jvm.');
}
for(const [name,pod,klass] of wanted){
  const matches=resolved.modules.filter(module=>module.packageName===name);
  assert.equal(matches.length,1,`Expected exactly one autolinked module: ${name}`);
  assert.ok(matches[0].pods.some(p=>p.podName===pod),`Missing pod ${pod}`);
  assert.ok(matches[0].modules.some(m=>m.class===klass),`Missing module class ${klass}`);
  assert.ok(matches[0].pods.some(p=>path.resolve(p.podspecDir)===path.join(root,'modules',name,'ios')),`Unexpected module directory: ${name}`);
  console.log(`OK: ${name} => ${pod} / ${klass}`);
}
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'marco-native-'));
try{
  const target=path.join(tmp,'ExpoModulesProvider.swift');
  const packages = [...new Set(wanted.map(([name]) => name))];
  run(['generate-modules-provider','--platform','apple','--target-platform','ios','--target',target,'--packages',...packages]);
  const content=fs.readFileSync(target,'utf8');
  for(const [,pod,klass] of wanted){
    assert.ok(content.includes(`import ${pod}`),`Provider missing import ${pod}`);
    assert.ok(content.includes(`${klass}.self`),`Provider missing registration ${klass}`);
  }
  const framework = path.join(root, 'modules/marco-cpython/ios/vendor/Python.xcframework');
  for (const name of [
    'Info.plist',
    'build/utils.sh',
    'build/iOS-dylib-Info-template.plist',
    'lib/python3.15/encodings/__init__.py',
    'lib/python3.15/ssl.py',
    'ios-arm64/Python.framework/Python',
    'ios-arm64/Python.framework/Headers/Python.h',
    'ios-arm64_x86_64-simulator/Python.framework/Python',
  ]) {
    assert.ok(fs.existsSync(path.join(framework, name)), `Missing CPython build input: ${name}`);
  }
  const dir = path.join(framework, 'ios-arm64/lib-arm64/python3.15/lib-dynload');
  const extensions = fs.readdirSync(dir);
  assert.ok(extensions.some(name => /^_ssl\..+\.so$/.test(name)), 'Missing ARM64 CPython SSL extension');
  const deviceBinary = fs.openSync(path.join(framework, 'ios-arm64/Python.framework/Python'), 'r');
  try {
    const header = Buffer.alloc(8);
    assert.equal(fs.readSync(deviceBinary, header, 0, header.length, 0), 8, 'Invalid CPython device framework');
    assert.equal(header.readUInt32LE(0), 0xfeedfacf, 'CPython device library is not 64-bit Mach-O');
    assert.equal(header.readUInt32LE(4), 0x0100000c, 'CPython device library is not ARM64');
  } finally { fs.closeSync(deviceBinary); }
  console.log('OK: CPython ARM64 Mach-O header, standard library, SSL extension, simulator binary and build utility present.');
  console.log('OK: iOS ExpoModulesProvider includes all requested native module classes.');
  console.log('Static configuration verified. This does NOT prove the installed iPhone binary contains the modules.');
}finally{fs.rmSync(tmp,{recursive:true,force:true});}
