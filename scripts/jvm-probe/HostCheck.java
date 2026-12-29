package com.marco.jvm;

import java.nio.file.Path;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
import java.util.Arrays;
import java.util.stream.Collectors;
import org.json.JSONObject;

public final class HostCheck {
    private static String send(Path archive, String... args) {
        String request = Base64.getEncoder().encodeToString(archive.toString().getBytes(StandardCharsets.UTF_8)) + "\n" +
            Arrays.stream(args).map(s -> Base64.getEncoder().encodeToString(s.getBytes(StandardCharsets.UTF_8)))
                  .collect(Collectors.joining("\n"));
        String response = CspPluginInvocation.dispatch(request);
        int i = response.indexOf(':') + 1;
        return response.substring(0, i) + new String(Base64.getDecoder().decode(response.substring(i)), StandardCharsets.UTF_8);
    }

    private static void check(boolean success, String label) {
        if (!success) throw new AssertionError(label);
    }

    private static void catalog(Path path) {
        String name = "com.github.catvod.spider.MarcoCatalog";
        String config = """
            {"limit":1,"list":[
              {"id":"1","title":"测试长剧","type_id":"series","vod_year":"2026","vod_content":"<p>测试<b>内容</b></p>","episodes":[
                {"name":"第1集","url":"https://example.test/episode1.m3u8"},
                {"name":"第2集","url":"https://example.test/episode2.m3u8","header":{"Referer":"https://example.test/"}},
                {"line":"备用","name":"第2集","url":"https://example.test/episode2.mp4"}]},
              {"id":"2","title":"第二部","type_id":"series","year":"2024","vod_play_url":"正片$https://example.test/video.mp4"}
            ]}
            """;
        String home = send(path, name, config, "home", "", "", "true", "0", "0", "a");
        check(home.startsWith("ok:") && home.contains("series") && home.contains("filters"), "home: " + home);
        String page = send(path, name, config, "category", "series", "2", "true", "0", "0", "a");
        check(page.contains("第二部") && !page.contains("测试长剧"), "pagination: " + page);
        String filter = send(path, name, config, "category", "series", "1", "true", "1", "year", "2024", "0", "a");
        check(filter.contains("第二部"), "filter: " + filter);
        String search = send(path, name, config, "search", "长剧", "1", "false", "0", "0", "a");
        check(search.contains("测试长剧"), "search: " + search);
        String detail = send(path, name, config, "detail", "", "", "false", "0", "1", "1", "a");
        check(detail.contains("第2集$m0e1") && detail.contains("备用"), "detail: " + detail);
        check(detail.contains("测试内容") && !detail.contains("<p>"), "JSoup in plugin: " + detail);
        String player = send(path, name, config, "playback", "默认", "m0e1", "false", "0", "0", "a");
        check(player.contains("episode2.m3u8") && player.contains("Referer"), "playback: " + player);
        check(send(path, name, config, "playback", "默认", "invalid", "false", "0", "0", "a").startsWith("error:"), "unknown id");
        check(send(path, name, config, "release", "", "", "false", "0", "0", "a").equals("ok:ok"), "release");
        System.out.println("Verified full catalog pipeline: " + path.getFileName());
    }

    public static void main(String[] args) throws Exception {
        Path resources = Path.of(args[0]);
        check(StartupFixture.run(-42) == 42, "Startup");
        check(java.nio.charset.Charset.isSupported("GB18030") && java.nio.charset.Charset.isSupported("Big5"), "CJK charsets");
        for (String file : new String[]{"catalog-fixture.jar","catalog-fixture.dex","catalog-multidex-fixture.jar"}) {
            var path = resources.resolve(file);
            var info = send(path, "", "", "inspect", "", "", "false", "0", "0");
            check(info.startsWith("ok:") && info.contains("com.github.catvod.spider.CatalogFixture"), file + ": " + info);
            System.out.println("Verified " + new JSONObject(info.substring(3)).getString("format") + " entry points");
        }
        String nativeInfo = send(resources.resolve("native-only.jar"), "", "", "inspect", "", "", "false", "0", "0");
        check(nativeInfo.startsWith("error:") && nativeInfo.contains(".so"), "Reject native plugin");
        catalog(resources.resolve("marco-catalog.jar"));
        catalog(resources.resolve("marco-catalog.dex"));
        CspSessionCache.release("");
        System.out.println("CatVod host and static inspection passed");
    }
}
