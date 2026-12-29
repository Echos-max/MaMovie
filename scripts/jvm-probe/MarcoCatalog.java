package com.github.catvod.spider;

import android.content.Context;
import com.github.catvod.crawler.Spider;
import java.net.URI;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.TreeSet;
import org.json.JSONArray;
import org.json.JSONObject;
import org.jsoup.Jsoup;

/** A data-only, user-supplied VOD catalog. No built-in provider or credentials. */
public final class MarcoCatalog extends Spider {
    private final Map<String, JSONObject> movies = new LinkedHashMap<>();
    private final Map<String, String> categories = new LinkedHashMap<>();
    private final Map<String, JSONObject> streams = new HashMap<>();
    private int pageSize = 24;

    @Override public void init(Context context, String config) {
        JSONObject root = new JSONObject(config);
        pageSize = Math.min(100, Math.max(1, root.optInt("limit", 24)));
        JSONArray groups = root.optJSONArray("class");
        if (groups != null) for (int i = 0; i < groups.length(); i++) {
            JSONObject group = groups.optJSONObject(i);
            if (group != null && !group.optString("type_id").isEmpty()) {
                categories.put(group.optString("type_id"), group.optString("type_name", group.optString("type_id")));
            }
        }
        JSONArray list = root.getJSONArray("list");
        for (int i = 0; i < list.length(); i++) {
            JSONObject row = list.optJSONObject(i);
            if (row == null) continue;
            String id = row.optString("vod_id", row.optString("id", String.valueOf(i + 1)));
            String title = row.optString("vod_name", row.optString("title"));
            if (title.trim().isEmpty() || id.isEmpty()) continue;
            if (movies.containsKey(id)) throw new IllegalArgumentException("重复影片编号 " + id);
            String group = row.optString("type_id", "all");
            if (!categories.containsKey(group)) categories.put(group, row.optString("type_name", "点播"));
            row.put("type_id", group).put("vod_id", id).put("vod_name", title);
            String description = row.optString("vod_content", row.optString("description"));
            if (!description.isBlank()) {
                row.put("vod_content", description.indexOf('<') < 0 ? description :
                    Jsoup.parseBodyFragment(description).text());
            }
            if (!row.has("vod_pic") && row.has("poster")) row.put("vod_pic", row.optString("poster"));
            JSONArray eps = row.optJSONArray("episodes");
            JSONObject headers = row.optJSONObject("header");
            if (headers == null) headers = root.optJSONObject("header");
            if (eps != null) {
                Map<String,StringBuilder> lines = new LinkedHashMap<>();
                for (int j = 0; j < eps.length(); j++) {
                    JSONObject ep = eps.optJSONObject(j);
                    if (ep == null) continue;
                    String url = ep.optString("url");
                    if (!web(url)) continue;
                    String line = safe(ep.optString("line", "默认"));
                    String label = safe(ep.optString("name", "第" + (j + 1) + "集"));
                    String token = "m" + i + "e" + j;
                    JSONObject stream = new JSONObject().put("parse", 0).put("url", url);
                    stream.put("header", ep.has("header") ? ep.optJSONObject("header") : headers);
                    streams.put(token, stream);
                    if (!lines.containsKey(line)) lines.put(line, new StringBuilder());
                    StringBuilder entries = lines.get(line);
                    if (entries.length() != 0) entries.append('#');
                    entries.append(label).append('$').append(token);
                }
                row.remove("episodes");
                row.put("vod_play_from", String.join("$$$", lines.keySet()));
                row.put("vod_play_url", String.join("$$$", lines.values()));
            } else {
                String play = row.optString("vod_play_url");
                for (String line : play.split("\\$\\$\\$")) for (String entry : line.split("#")) {
                    String url = entry.substring(entry.indexOf('$') + 1).trim();
                    if (web(url)) streams.put(url, new JSONObject().put("parse", 0).put("url", url).put("header", headers));
                }
            }
            if (!row.optString("vod_play_url").isEmpty()) movies.put(id, row);
        }
        if (movies.isEmpty()) throw new IllegalArgumentException("点播清单中没有可播放的剧集。");
    }

    private static String safe(String value) { return value.replace('#', '＃').replace('$', '＄'); }
    private static boolean web(String raw) {
        try {
            URI uri = URI.create(raw);
            return ("https".equalsIgnoreCase(uri.getScheme()) || "http".equalsIgnoreCase(uri.getScheme()))
                && uri.getHost() != null && uri.getUserInfo() == null;
        } catch (IllegalArgumentException invalid) { return false; }
    }

    @Override public String homeContent(boolean filter) {
        JSONArray types = new JSONArray();
        JSONObject filters = new JSONObject();
        for (Map.Entry<String,String> group : categories.entrySet()) {
            types.put(new JSONObject().put("type_id", group.getKey()).put("type_name", group.getValue()));
            if (!filter) continue;
            TreeSet<String> years = new TreeSet<>();
            for (JSONObject movie : movies.values()) {
                String year = movie.optString("vod_year", movie.optString("year"));
                if (!year.isEmpty() && group.getKey().equals(movie.optString("type_id"))) years.add(year);
            }
            if (!years.isEmpty()) {
                JSONArray options = new JSONArray().put(new JSONObject().put("n","全部").put("v",""));
                for (String year : years.descendingSet()) options.put(new JSONObject().put("n",year).put("v",year));
                filters.put(group.getKey(), new JSONArray().put(new JSONObject()
                    .put("key","year").put("name","年份").put("value",options)));
            }
        }
        return new JSONObject().put("class",types).put("filters",filters).toString();
    }

    private String page(String group, String search, String year, String number) {
        int page = Math.max(1, Integer.parseInt(number));
        int matches = 0;
        JSONArray rows = new JSONArray();
        for (JSONObject movie : movies.values()) {
            if (!group.isEmpty() && !group.equals(movie.optString("type_id"))) continue;
            if (!year.isEmpty() && !year.equals(movie.optString("vod_year", movie.optString("year")))) continue;
            String titles = movie.getString("vod_name") + " " + movie.optString("vod_sub");
            if (!titles.toLowerCase(Locale.ROOT).contains(search.toLowerCase(Locale.ROOT))) continue;
            if (matches++ / pageSize == page - 1) {
                JSONObject item = new JSONObject(movie.toString());
                item.remove("vod_play_url");
                item.remove("header");
                rows.put(item);
            }
        }
        return new JSONObject().put("page",page).put("limit",pageSize).put("pagecount",(matches + pageSize - 1) / pageSize)
            .put("total",matches).put("list",rows).toString();
    }
    @Override public String homeVideoContent() { return page("", "", "", "1"); }
    @Override public String categoryContent(String group, String number, boolean filter, HashMap<String,String> values) {
        return page(group, "", values.getOrDefault("year", ""), number);
    }
    @Override public String searchContent(String word, boolean quick, String number) { return page("", word, "", number); }
    @Override public String detailContent(List<String> ids) {
        JSONArray rows = new JSONArray();
        for (String id : ids) if (movies.containsKey(id)) rows.put(movies.get(id));
        return new JSONObject().put("list",rows).toString();
    }
    @Override public String playerContent(String flag, String id, List<String> flags) {
        if (!streams.containsKey(id)) throw new IllegalArgumentException("此播放地址不属于当前点播清单。");
        return streams.get(id).toString();
    }
}
