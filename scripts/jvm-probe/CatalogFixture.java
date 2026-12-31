package com.github.catvod.spider;

import android.content.Context;
import android.text.TextUtils;
import com.github.catvod.crawler.Spider;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

public final class CatalogFixture extends Spider {
    private static final String ROUTE_PROBE = "route-probe";
    private static final String MOVIE = "{\"vod_id\":\"probe-movie\",\"vod_name\":\"CSP route probe\"}";
    private Context context;
    private Path state;

    public void init(Context context, String extension) throws IOException {
        checkClassLoader();
        if (context.getApplicationContext() != context || !context.getCacheDir().isDirectory()
                || context.getClassLoader() != getClass().getClassLoader()) {
            throw new IOException("Invalid CatVod context");
        }
        this.context = context;
        var prefs = context.getSharedPreferences("test", Context.MODE_PRIVATE);
        prefs.edit().putString("instance", extension).putInt("calls", 0).apply();
        String encoded = android.util.Base64.encodeToString(extension.getBytes(java.nio.charset.StandardCharsets.UTF_8), 2);
        var url = android.net.Uri.parse("https://example.test/media").buildUpon()
            .appendQueryParameter("title", extension + "+中文").build();
        if (!extension.equals(new String(android.util.Base64.decode(encoded, 2), java.nio.charset.StandardCharsets.UTF_8)) ||
                !(extension + "+中文").equals(url.getQueryParameter("title"))) throw new IOException("Android utilities failed");
        state = context.getFilesDir().toPath().resolve("instance.txt");
        Files.writeString(state, extension);
    }

    private String tag() throws IOException {
        checkClassLoader();
        return Files.readString(state);
    }

    private void checkClassLoader() throws IOException {
        if (Thread.currentThread().getContextClassLoader() != getClass().getClassLoader()) {
            throw new IOException("Invalid plugin thread class loader");
        }
    }

    public void destroy() throws IOException { checkClassLoader(); }

    public String homeContent(boolean filters) throws IOException {
        String extension = tag();
        if (extension.equals(ROUTE_PROBE)) {
            if (!filters) throw new IOException("Route probe expects category filters");
            return "{\"class\":[{\"type_id\":\"films\",\"type_name\":\"Movies\"}],\"filters\":{\"films\":[{\"key\":\"year\",\"name\":\"Year\",\"value\":[{\"n\":\"2026\",\"v\":\"2026\"}]}]}}";
        }
        return TextUtils.join(":", List.of(extension, CatalogFixtureSupport.label(context), filters));
    }

    public String homeVideoContent() throws IOException { return tag() + ":recommendations"; }

    @Override
    public String categoryContent(String id, String page, boolean filters, HashMap<String, String> values) throws IOException {
        return categoryContent(id, page, filters, (Map<String, String>) values);
    }

    public String categoryContent(String id, String page, boolean filters, Map<String, String> values) throws IOException {
        String extension = tag();
        if (extension.equals(ROUTE_PROBE)) {
            if (!id.equals("films") || !page.equals("2") || !filters || !"2026".equals(values.get("year"))) {
                throw new IOException("Unexpected route probe category arguments");
            }
            return "{\"list\":[" + MOVIE + "],\"pagecount\":3}";
        }
        return extension + ":category:" + id + ":" + page + ":" + filters + ":" + values.get("year");
    }

    public String searchContent(String query, boolean quick, String page) throws IOException {
        if (query.equals("fail-fixture")) throw new IOException("search fixture failed");
        String extension = tag();
        if (extension.equals(ROUTE_PROBE)) {
            if (!query.equals("probe keyword") || quick || !page.equals("1")) throw new IOException("Unexpected route probe search arguments");
            return "{\"list\":[" + MOVIE + "]}";
        }
        return extension + ":search:" + query + ":" + quick + ":" + page;
    }

    public String detailContent(List<String> ids) throws IOException {
        String extension = tag();
        if (extension.equals(ROUTE_PROBE)) {
            if (!ids.equals(List.of("probe-movie"))) throw new IOException("Unexpected route probe detail arguments");
            return "{\"list\":[{\"vod_id\":\"probe-movie\",\"vod_name\":\"CSP route detail\",\"vod_play_from\":\"main\",\"vod_play_url\":\"Trailer$opaque-episode\"}]}";
        }
        return extension + ":detail:" + ids.get(0);
    }

    public String playerContent(String flag, String id, List<String> flags) throws IOException {
        String extension = tag();
        if (extension.equals(ROUTE_PROBE)) {
            if (!flag.equals("main") || !id.equals("opaque-episode") || !flags.isEmpty()) throw new IOException("Unexpected route probe playback arguments");
            return "{\"url\":\"https://marco-csp-probe.example/trailer.m3u8\",\"header\":{\"Referer\":\"https://marco-csp-probe.example/\"}}";
        }
        return extension + ":play:" + flag + ":" + id + ":" + flags.get(0);
    }
}
