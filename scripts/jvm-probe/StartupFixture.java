package com.marco.jvm;

import java.nio.file.Path;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;

public final class StartupFixture {
    private StartupFixture() {}

    public static int run(int input) throws Exception {
        Path home = Path.of(StartupFixture.class.getProtectionDomain().getCodeSource().getLocation().toURI()).getParent();
        ClassLoader callerLoader = Thread.currentThread().getContextClassLoader();
        checkCatalog(home.resolve("catalog-fixture.jar"));

        checkRawDex(home.resolve("catalog-fixture.dex"));
        checkCatalog(home.resolve("catalog-multidex-fixture.jar"));
        for (String archive : List.of("catalog-fixture.jar", "catalog-fixture.dex", "catalog-multidex-fixture.jar")) {
            checkLegacyMethods(home.resolve(archive));
        }
        checkDispatchRecovery(home.resolve("catalog-fixture.jar"));
        CspSessionCache.release("");
        if (Thread.currentThread().getContextClassLoader() != callerLoader) {
            throw new IllegalStateException("Host thread class loader was not restored");
        }
        return Math.abs(input);
    }

    private static void checkDispatchRecovery(Path archive) {
        assertResponse("error:IOException: search fixture failed", searchThroughDispatch(archive, "fail-fixture"));
        assertResponse("ok:dispatch:search:星际:false:2", searchThroughDispatch(archive, "星际"));
    }

    private static String searchThroughDispatch(Path archive, String keyword) {
        List<String> fields = List.of(archive.toString(), "com.github.catvod.spider.CatalogFixture", "dispatch",
            "search", keyword, "2", "false", "0", "0");
        String request = fields.stream().map(field -> Base64.getEncoder().encodeToString(field.getBytes(StandardCharsets.UTF_8)))
            .collect(Collectors.joining("\n"));
        String response = CspPluginInvocation.dispatch(request);
        int separator = response.indexOf(':') + 1;
        return response.substring(0, separator) + new String(
            Base64.getDecoder().decode(response.substring(separator)), StandardCharsets.UTF_8);
    }

    private static void checkRawDex(Path archive) throws Exception {
        try (var session = CspPluginSession.open(archive, "com.github.catvod.spider.CatalogFixture", "single")) {
            checkOperations(session, "single");
        }
    }

    private static void checkLegacyMethods(Path archive) throws Exception {
        try (var session = CspPluginSession.open(archive, "com.github.catvod.spider.LegacyCatalogFixture", "")) {
            assertResponse("legacy-home", session.invoke("home", null, null, true, null, null));
            assertResponse("legacy-search:movie", session.invoke("search", "movie", "1", false, null, null));
            assertResponse("legacy-detail:movie", session.invoke("detail", null, null, false, null, List.of("movie")));
            assertResponse("legacy-play:line:episode", session.invoke("playback", "line", "episode", false, null, List.of()));
            try {
                session.invoke("search", "movie", "2", false, null, null);
                throw new IllegalStateException("Legacy search repeated the first page");
            } catch (NoSuchMethodException expected) { /* No paged search signature. */ }
        }
    }

    private static void checkCatalog(Path archive) throws Exception {
        String className = "com.github.catvod.spider.CatalogFixture";
        try (var first = CspPluginSession.open(archive, className, "first");
             var second = CspPluginSession.open(archive, className, "second")) {
            assertResponse("first:home:true", first.invoke("home", null, null, true, null, null));
            assertResponse("second:home:false", second.invoke("home", null, null, false, null, null));
            assertResponse("first:recommendations", first.invoke("recommendations", null, null, false, null, null));
            checkOperations(first, "first");
        }
    }

    private static void checkOperations(CspPluginSession session, String tag) throws Exception {
        assertResponse(tag + ":category:films:2:true:2026",
            session.invoke("category", "films", "2", true, new HashMap<>(Map.of("year", "2026")), null));
        assertResponse(tag + ":search:星际:false:2", session.invoke("search", "星际", "2", false, null, null));
        assertResponse(tag + ":detail:movie", session.invoke("detail", null, null, false, null, List.of("movie")));
        assertResponse(tag + ":play:line:episode:line", session.invoke("playback", "line", "episode", false, null, List.of("line")));
    }

    private static void assertResponse(String expected, String actual) {
        if (!expected.equals(actual)) throw new IllegalStateException("Unexpected fixture response: " + actual);
    }
}
