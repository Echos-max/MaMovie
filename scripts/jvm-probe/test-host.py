"""Build first-party CatVod fixtures from source, without loading third-party spiders."""
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile, ZIP_DEFLATED
import argparse
import hashlib
import os
import subprocess
import urllib.request
import shutil

ROOT = Path(__file__).resolve().parent

def archive(target, classes):
    with ZipFile(target, 'w', ZIP_DEFLATED) as jar:
        for path in sorted(classes.rglob('*')):
            if path.is_file():
                jar.write(path, path.relative_to(classes).as_posix())

def test(jdk, cache, root):
    java, javac = str(jdk / 'bin/java'), str(jdk / 'bin/javac')
    def run(*args):
        subprocess.run([str(a) for a in args], check=True)

    for folder in ['context', 'fixture', 'host', 'resources/dex-libs', 'single', 'multi', 'check']:
        (root / folder).mkdir(parents=True, exist_ok=True)
    resources = root / 'resources'
    libs = str(resources / 'dex-libs/*')
    for line in (ROOT / 'dex-tools.lock').read_text().splitlines():
        digest, url = line.split()
        name = url.rsplit('/', 1)[-1]
        relative = Path(name) if name == 'r8lib.jar' else Path('resources/dex-libs') / name
        local = cache / relative
        if not local.exists():
            local.parent.mkdir(exist_ok=True, parents=True)
            urllib.request.urlretrieve(url, local)
        if hashlib.sha256(local.read_bytes()).hexdigest() != digest:
            raise ValueError('Invalid build input ' + str(local))
        shutil.copyfile(local, root / relative)

    compiler = [javac, '--release', '17', '-encoding', 'UTF-8']
    abi = sorted((ROOT / 'android').rglob('*.java')) + sorted((ROOT / 'com').rglob('*.java'))
    run(*compiler, '-d', root / 'context', *abi)
    archive(root / 'context-api.jar', root / 'context')
    run(*compiler, '-classpath', root / 'context-api.jar', '-d', root / 'fixture',
        ROOT / 'CatalogFixture.java', ROOT / 'CatalogFixtureSupport.java', ROOT / 'LegacyCatalogFixture.java')
    (root / 'fixture/assets').mkdir()
    shutil.copyfile(ROOT / 'catalog-fixture-resource.txt', root / 'fixture/assets/catalog.txt')
    archive(resources / 'catalog-fixture.jar', root / 'fixture')
    d8 = [java, '-cp', root / 'r8lib.jar', 'com.android.tools.r8.D8', '--min-api', '21', '--classpath', root / 'context-api.jar']
    run(*d8, '--output', root / 'single', resources / 'catalog-fixture.jar')
    shutil.copyfile(root / 'single/classes.dex', resources / 'catalog-fixture.dex')
    run(*d8, '--file-per-class-file', '--output', root / 'multi', resources / 'catalog-fixture.jar')
    with ZipFile(resources / 'catalog-multidex-fixture.jar', 'w', ZIP_DEFLATED) as jar:
        for number, name in enumerate(['CatalogFixture','CatalogFixtureSupport','LegacyCatalogFixture'],1):
            jar.write(root / 'multi/com/github/catvod/spider' / (name + '.dex'), f"classes{number if number > 1 else ''}.dex")
        jar.write(ROOT / 'catalog-fixture-resource.txt', 'assets/catalog.txt')
    with ZipFile(resources / 'native-only.jar', 'w') as jar:
        jar.writestr('assets/unsupported.so', b'not executable')
    host = [ROOT / (name + '.java') for name in ['StartupFixture', 'CatVodJarHost', 'DexFixtureConverter',
            'CspPluginSession', 'CspPluginInvocation', 'CspSessionCache', 'CspPluginInspector']]
    run(*compiler, '-classpath', libs, '-d', root / 'host', *host, *abi)
    archive(resources / 'startup-fixture.jar', root / 'host')
    if (ROOT / 'MarcoCatalog.java').exists():
        run(*compiler, '-cp', os.pathsep.join([str(root / 'context-api.jar'), libs]), '-d', root / 'catalog', ROOT / 'MarcoCatalog.java')
        archive(resources / 'marco-catalog.jar', root / 'catalog')
        (root / 'catalog-dex').mkdir()
        run(*d8, '--output', root / 'catalog-dex', resources / 'marco-catalog.jar')
        shutil.copyfile(root / 'catalog-dex/classes.dex', resources / 'marco-catalog.dex')
    cp = os.pathsep.join([str(resources / 'startup-fixture.jar'), libs, str(root / 'check')])
    run(*compiler, '-cp', cp, '-d', root / 'check', ROOT / 'HostCheck.java')
    modules = (ROOT / 'runtime-modules.txt').read_text(encoding='ascii').strip()
    run(java, '--limit-modules', modules, '-Xmx128m', '-cp', cp, 'com.marco.jvm.HostCheck', resources)

if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--java-home', type=Path, required=True)
    parser.add_argument('--cache', type=Path, required=True)
    args = parser.parse_args()
    with TemporaryDirectory(prefix='marco-jvm-test-') as scratch:
        test(args.java_home, args.cache, Path(scratch))
