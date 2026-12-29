import hashlib
import json
from pathlib import Path
import re
from shutil import copyfile
import sys
from urllib.parse import urlsplit
from zipfile import BadZipFile, ZipFile


MAX_ARCHIVE_BYTES = 16 * 1024 * 1024
MAX_RAW_DEX_BYTES = MAX_ARCHIVE_BYTES


def validate_archive(archive, class_name):
    with archive.open("rb") as stream:
        magic = stream.read(4)
    if magic == b"dex\n":
        if not 112 <= archive.stat().st_size <= MAX_RAW_DEX_BYTES:
            raise ValueError(f"Raw CSP DEX is outside the supported size range: {archive.name}")
        return

    with ZipFile(archive) as container:
        entries = [entry for entry in container.infolist() if not entry.is_dir()]
        names = {entry.filename for entry in entries}
        if any(name.lower().endswith(".so") for name in names):
            raise ValueError(f"CSP archive requires Android native libraries: {archive.name}")
        dex = {name for name in names if name.lower().endswith(".dex")}
        if dex:
            if any(re.fullmatch(r"META-INF/[^/]+\.(?:SF|RSA|DSA|EC)", name, re.I) for name in names):
                raise ValueError(f"CSP archive contains a signed Android DEX package: {archive.name}")
            if "classes.dex" not in dex or len(dex) > 16 or any(
                not re.fullmatch(r"classes(?:[2-9]|[1-9][0-9]+)?\.dex", name) for name in dex
            ):
                raise ValueError(f"Unsupported CSP archive DEX layout: {archive.name}")
            if any(name.endswith(".class") for name in names):
                raise ValueError(f"CSP archive mixes DEX and JVM classes: {archive.name}")
            if len(entries) != len(names) or sum(entry.file_size for entry in entries) > MAX_ARCHIVE_BYTES:
                raise ValueError(f"CSP archive has duplicate or oversized DEX contents: {archive.name}")
        elif class_name.replace(".", "/") + ".class" not in names:
            raise ValueError(f"CSP class is missing from the JAR: {class_name}")


def validate(directory):
    if directory.is_symlink():
        raise ValueError("CSP plugin directory must be local to the build")
    manifest = directory / "manifest.json"
    if manifest.is_symlink():
        raise ValueError("CSP plugin manifest must be a regular file")
    entries = json.loads(manifest.read_text(encoding="utf-8"))
    if not isinstance(entries, list):
        raise ValueError("CSP plugin manifest must contain an array")
    seen = set()
    files = {manifest}
    for entry in entries:
        name = entry["className"]
        address = entry["archiveUrl"]
        file = entry["file"]
        checksum = entry.get("expectedMd5")
        if not re.fullmatch(r"com\.github\.catvod\.spider\.[A-Za-z_$][A-Za-z0-9_$]*", name):
            raise ValueError(f"Invalid CSP class name: {name}")
        url = urlsplit(address)
        if url.scheme not in ("https", "http") or not url.hostname or url.username is not None or url.fragment:
            raise ValueError(f"Invalid CSP archive URL for {name}")
        if (name, address) in seen:
            raise ValueError(f"Duplicate CSP plugin: {name}")
        seen.add((name, address))
        if not re.fullmatch(r"[A-Za-z0-9_-][A-Za-z0-9_.-]*\.(jar|dex)", file):
            raise ValueError(f"Invalid CSP archive filename: {file}")
        archive = directory / file
        if archive.is_symlink() or not archive.is_file() or not 0 < archive.stat().st_size <= MAX_ARCHIVE_BYTES:
            raise ValueError(f"CSP archive missing or invalid size: {file}")
        if checksum is not None:
            if not re.fullmatch(r"[0-9a-fA-F]{32}", checksum):
                raise ValueError(f"Invalid CSP archive MD5: {file}")
            if hashlib.md5(archive.read_bytes()).hexdigest() != checksum.lower():
                raise ValueError(f"CSP archive MD5 mismatch: {file}")
        validate_archive(archive, name)
        files.add(archive)
    return files


if __name__ == "__main__":
    try:
        files = validate(Path(sys.argv[1]))
        if len(sys.argv) == 3:
            destination = Path(sys.argv[2])
            destination.mkdir()
            for file in files:
                copyfile(file, destination / file.name)
    except (OSError, ValueError, TypeError, KeyError, BadZipFile) as error:
        sys.exit(f"[MarcoJVM] {error}")
