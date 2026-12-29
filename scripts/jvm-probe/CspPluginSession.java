package com.marco.jvm;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Arrays;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.zip.ZipFile;

/** Owns an isolated spider and any JVM class archive produced for that session. */
final class CspPluginSession implements AutoCloseable {
    private final CatVodJarHost host;
    private final Path sessionDirectory;
    private boolean closed;

    private CspPluginSession(CatVodJarHost host, Path sessionDirectory) {
        this.host = host;
        this.sessionDirectory = sessionDirectory;
    }

    static CspPluginSession open(Path archive, String className, String extension) throws Exception {
        if (!Files.isRegularFile(archive) || Files.size(archive) > 16 * 1024 * 1024) {
            throw new IOException("Plugin archive is missing or too large");
        }
        byte[] prefix;
        try (var input = Files.newInputStream(archive)) { prefix = input.readNBytes(4); }
        boolean rawDex = Arrays.equals(prefix, new byte[] {'d', 'e', 'x', '\n'});
        boolean dexArchive = false;
        if (!rawDex) {
            try (var zip = new ZipFile(archive.toFile())) { dexArchive = zip.getEntry("classes.dex") != null; }
        }
        Path directory = Files.createTempDirectory("marco-csp-session-");
        try {
            Path candidate = archive;
            if (rawDex || dexArchive) {
                candidate = directory.resolve("plugin.jar");
                if (rawDex) DexFixtureConverter.convert(archive, candidate);
                else DexFixtureConverter.convertArchive(archive, candidate);
            }
            return new CspPluginSession(CatVodJarHost.open(candidate, className, extension, directory), directory);
        } catch (Exception | LinkageError failure) {
            try { removeSessionFiles(directory); } catch (IOException cleanup) { failure.addSuppressed(cleanup); }
            throw failure;
        }
    }

    synchronized String invoke(String operation, String first, String second, boolean flag,
                               HashMap<String, String> filters, List<String> values)
            throws ReflectiveOperationException {
        if (closed) throw new IllegalStateException("CSP session is closed");
        return switch (operation) {
            case "home" -> host.home(flag);
            case "recommendations" -> host.recommendations();
            case "category" -> host.category(first, second, flag, filters);
            case "search" -> host.search(first, flag, second);
            case "detail" -> host.detail(values);
            case "playback" -> host.playback(first, second, values);
            default -> throw new IllegalArgumentException("Unsupported media operation: " + operation);
        };
    }

    @Override
    public synchronized void close() throws IOException, ReflectiveOperationException {
        if (closed) return;
        closed = true;
        try (host) { /* Release the class loader before removing the archive. */ }
        finally { removeSessionFiles(sessionDirectory); }
    }

    private static void removeSessionFiles(Path directory) throws IOException {
        List<Path> paths;
        try (var tree = Files.walk(directory)) { paths = tree.sorted(Comparator.reverseOrder()).toList(); }
        for (Path path : paths) Files.deleteIfExists(path);
    }
}
