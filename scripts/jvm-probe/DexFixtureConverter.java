package com.marco.jvm;

import com.googlecode.d2j.dex.Dex2jar;
import com.googlecode.d2j.dex.BaseDexExceptionHandler;
import com.googlecode.d2j.Method;
import com.googlecode.d2j.node.DexMethodNode;
import org.objectweb.asm.MethodVisitor;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.HashSet;
import java.util.Set;
import java.util.jar.JarFile;
import java.util.jar.JarOutputStream;
import java.util.zip.ZipEntry;

final class DexFixtureConverter {
    private static final long MAX_ARCHIVE_BYTES = 16 * 1024 * 1024;
    private DexFixtureConverter() {}

    static void convert(Path input, Path output) throws IOException {
        long size = Files.size(input);
        if (size < 112 || size > MAX_ARCHIVE_BYTES) throw new IOException("Invalid DEX size");
        translate(input, output);
    }

    static void convertArchive(Path input, Path output) throws IOException {
        if (Files.size(input) > MAX_ARCHIVE_BYTES) throw new IOException("DEX archive is too large");
        Path scratch = Files.createTempDirectory(output.toAbsolutePath().getParent(), "dex-classes-");
        Path classes = scratch.resolve("classes.jar");
        Path merged = scratch.resolve("merged.jar");
        try (var archive = new JarFile(input.toFile())) {
            Set<String> entries = new HashSet<>();
            long total = 0;
            int dexCount = 0;
            for (var it = archive.entries(); it.hasMoreElements();) {
                var entry = it.nextElement();
                if (entry.isDirectory()) continue;
                String name = entry.getName();
                if (!entries.add(name) || !isSafeName(name)) throw new IOException("Invalid entry in DEX archive: " + name);
                if (name.matches("(?i).+\\.so$")) throw new IOException("The archive requires Android native libraries");
                if (name.matches("(?i)META-INF/[^/]+\\.(?:SF|RSA|DSA|EC)")) {
                    throw new IOException("Signed archives require signature-preserving handling");
                }
                if (isDex(name)) dexCount++;
                if (name.endsWith(".class")) throw new IOException("Mixed DEX and JVM class archives are unsupported");
                if (entry.getSize() < 0 || entry.getSize() > MAX_ARCHIVE_BYTES - total) {
                    throw new IOException("DEX archive contents are too large");
                }
                total += entry.getSize();
            }
            if (dexCount == 0 || dexCount > 16 || !entries.contains("classes.dex")) {
                throw new IOException("Invalid DEX file layout");
            }

            try (var jar = new JarOutputStream(Files.newOutputStream(merged))) {
                Set<String> outputEntries = new HashSet<>();
                long outputSize = 0;
                for (String name : entries.stream().filter(DexFixtureConverter::isDex).sorted().toList()) {
                    try (var stream = archive.getInputStream(archive.getJarEntry(name))) {
                        byte[] payload = stream.readNBytes((int)MAX_ARCHIVE_BYTES + 1);
                        if (payload.length > MAX_ARCHIVE_BYTES) throw new IOException("DEX entry is too large");
                        translate(payload, classes);
                    }
                    try (var translated = new JarFile(classes.toFile())) {
                        outputSize = copyEntries(translated, jar, outputEntries, true, outputSize);
                    }
                    Files.delete(classes);
                }
                if (outputEntries.isEmpty()) throw new IOException("DEX conversion yielded no JVM classes");
                copyEntries(archive, jar, outputEntries, false, outputSize);
            }
            Files.move(merged, output);
        } finally {
            Files.deleteIfExists(merged);
            Files.deleteIfExists(classes);
            Files.deleteIfExists(scratch);
        }
    }

    private static boolean isDex(String name) {
        return name.matches("classes(?:[2-9]|[1-9][0-9]+)?\\.dex");
    }

    private static boolean isSafeName(String name) {
        if (name.isEmpty() || name.startsWith("/") || name.contains("\\") || name.contains(":")) return false;
        for (String segment : name.split("/", -1)) {
            if (segment.isEmpty() || segment.equals(".") || segment.equals("..")) return false;
        }
        return !name.endsWith(".dex") || isDex(name);
    }

    private static long copyEntries(JarFile input, JarOutputStream output, Set<String> names, boolean classesOnly, long total) throws IOException {
        for (var it = input.entries(); it.hasMoreElements();) {
            var entry = it.nextElement();
            String name = entry.getName();
            if (entry.isDirectory() || isDex(name) || (classesOnly && !name.endsWith(".class"))) continue;
            if (!isSafeName(name) || !names.add(name)) throw new IOException("Invalid or duplicate converted entry: " + name);
            try (var stream = input.getInputStream(entry)) {
                byte[] bytes = stream.readNBytes((int)(MAX_ARCHIVE_BYTES - total + 1));
                total += bytes.length;
                if (total > MAX_ARCHIVE_BYTES) throw new IOException("Converted JAR contents are too large");
                output.putNextEntry(new ZipEntry(name));
                output.write(bytes);
                output.closeEntry();
            }
        }
        return total;
    }

    private static void translate(Path input, Path output) throws IOException {
        translate(Files.readAllBytes(input), output);
    }

    private static void translate(byte[] input, Path output) throws IOException {
        if (input.length < 112) throw new IOException("Invalid DEX file size");
        Dex2jar.from(input)
            .withExceptionHandler(new BaseDexExceptionHandler() {
                @Override
                public void handleFileException(Exception cause) {
                    throw new IllegalStateException("DEX fixture translation failed", cause);
                }

                @Override
                public void handleMethodTranslateException(Method method, DexMethodNode node,
                                                           MethodVisitor visitor, Exception cause) {
                    throw new IllegalStateException("DEX fixture method translation failed", cause);
                }
            })
            .computeFrames(true)
            .to(output);
    }
}
