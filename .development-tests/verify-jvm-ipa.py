"""Inspect our development-jvm build. Only use --java-home with a trusted, pinned build."""
import argparse
import hashlib
import io
import json
import os
from pathlib import Path
import plistlib
import re
import struct
import subprocess
from tempfile import TemporaryDirectory
from zipfile import ZipFile

JVM = Path(__file__).resolve().parents[1] / 'scripts/jvm-probe'
MODULES = (JVM / 'runtime-modules.txt').read_text(encoding='ascii').strip()

def require(ok, message):
    if not ok:
        raise RuntimeError(message)

def sha(data):
    return hashlib.sha256(data).hexdigest()

def inspect(ipa, jdk, expected):
    fingerprint = sha(ipa.read_bytes())
    if expected:
        require(fingerprint == expected.lower(), 'IPA checksum differs from pinned archive')
    elif jdk:
        raise ValueError('Check the archive origin and supply --sha256 before running packaged Java code')
    print('IPA SHA256', fingerprint)
    with ZipFile(ipa) as bundle, TemporaryDirectory(prefix='marco-app-test-') as scratch:
        require(bundle.testzip() is None, 'Invalid ZIP member')
        root, = [x[:-10] for x in bundle.namelist() if re.fullmatch(r'Payload/[^/]+\.app/Info\.plist', x)]
        files = {x[len(root):] for x in bundle.namelist() if x.startswith(root)}
        def read(name):
            return bundle.read(root + name)
        info = plistlib.loads(read('Info.plist'))
        require(info['CFBundleIdentifier'] == 'com.guinn.marcomovie', 'Incorrect app id')
        require('audio' in info.get('UIBackgroundModes', []), 'Missing background audio mode')
        require('iPhoneOS' in info.get('CFBundleSupportedPlatforms', []), 'Expected a device build')
        binary = read(info['CFBundleExecutable'])
        require(struct.unpack_from('<II', binary) == (0xfeedfacf, 0x0100000c), 'Expected arm64')
        require('_CodeSignature/CodeResources' in files, 'Missing signing resources')
        raw = read('embedded.mobileprovision')
        profile = plistlib.loads(raw[raw.index(b'<?xml '):raw.index(b'</plist>') + 8])
        count = len(profile.get('ProvisionedDevices', []))
        require(count and profile['Entitlements']['application-identifier'].endswith('.' + info['CFBundleIdentifier']), 'Ad hoc profile mismatch')
        print('arm64 device package, minimum iOS', info['MinimumOSVersion'], 'provisioned devices', count)
        for symbol in ('DevLauncherController','MarcoAVPlayer','MarcoRoutePicker','MarcoCPython','MarcoQuickJS',
                       'MarcoJVM','MarcoMPVPlayback','mpv_render_context_render','trustedPluginFingerprint',
                       'ExpoSecureStore','ExpoCrypto','ExpoSQLite','ExpoDocumentPicker','ExpoScreenOrientation'):
            require(symbol.encode() in binary, 'Missing binary symbol ' + symbol)
        require(read('marco-media-ca.crt').count(b'BEGIN CERTIFICATE') > 50, 'Missing CA bundle')
        frameworks = set()
        for name in ('Mpv', 'Python', '_ssl'):
            file = f'Frameworks/{name}.framework/{name}'
            require(file in files, 'Missing ' + name)
        def visit(name):
            if name in frameworks:
                return
            frameworks.add(name)
            lib = read('Frameworks/' + name)
            for dep in re.findall(rb'@rpath/([A-Za-z0-9_.+-]+\.framework/[A-Za-z0-9_.+-]+)\x00', lib):
                visit(dep.decode('ascii'))
        visit('Mpv.framework/Mpv')
        print('MPV dependency closure', len(frameworks), 'frameworks. Python, SSL and native modules present.')
        image = read('lib/lib/modules')
        for module in MODULES.split(','):
            require(module.encode() in image, 'Missing JVM module ' + module)
        require(len(read('lib/lib/security/cacerts')) > 1024, 'Missing JVM CA roots')
        temp = Path(scratch)
        (temp / 'dex-libs').mkdir()
        for line in (JVM / 'dex-tools.lock').read_text().splitlines():
            digest,url = line.split()
            name = url.split('/')[-1]
            if name == 'r8lib.jar':
                continue
            data = read('lib/dex-libs/' + name)
            require(sha(data) == digest, 'Library checksum mismatch: ' + name)
            (temp / 'dex-libs' / name).write_bytes(data)
        plugins = json.loads(read('lib/plugins/manifest.json'))
        for name in ['marco-catalog.jar', 'marco-catalog.dex']:
            require(any(x['file'] == name and x['className'] == 'com.github.catvod.spider.MarcoCatalog'
                for x in plugins), 'Missing built-in catalog plugin ' + name)
            (temp / name).write_bytes(read('lib/plugins/' + name))
        for name in ['startup-fixture.jar','catalog-fixture.jar','catalog-fixture.dex','catalog-multidex-fixture.jar']:
            (temp / name).write_bytes(read('lib/' + name))
        with ZipFile(io.BytesIO(read('lib/startup-fixture.jar'))) as host:
            require('com/marco/jvm/CspPluginInspector.class' in host.namelist(), 'Missing plugin inspector')
        print('JVM image, classes, pinned libraries and JAR/DEX catalog manifest verified.')
        if jdk:
            with ZipFile(temp / 'native-only.jar', 'w') as jar:
                jar.writestr('assets/unsupported.so', b'not executable')
            cp = os.pathsep.join([str(temp / 'startup-fixture.jar'),str(temp / 'dex-libs/*'),str(temp)])
            subprocess.run([jdk / 'bin/javac','--release','17','-encoding','UTF-8','-cp',cp,
                '-d',temp,JVM / 'HostCheck.java'],check=True,cwd=temp,timeout=60)
            subprocess.run([jdk / 'bin/java','--limit-modules',MODULES,'-Xmx128m','-cp',cp,
                'com.marco.jvm.HostCheck',temp],check=True,cwd=temp,timeout=90)

if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('ipa',type=Path)
    parser.add_argument('--sha256')
    parser.add_argument('--java-home',type=Path)
    args = parser.parse_args()
    inspect(args.ipa, args.java_home, args.sha256)
