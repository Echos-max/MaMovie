package android.net;

import java.net.URI;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

/** The URL operations commonly used by ordinary CatVod catalog plugins. */
public final class Uri {
    private final String raw;
    private final URI value;
    private Uri(String raw) { this.raw = raw; value = URI.create(raw.replace(" ", "%20")); }
    public static Uri parse(String text) { return new Uri(text); }
    public String getScheme() { return value.getScheme(); }
    public String getHost() { return value.getHost(); }
    public String getAuthority() { return value.getAuthority(); }
    public int getPort() { return value.getPort(); }
    public String getPath() { return value.getPath(); }
    public String getEncodedPath() { return value.getRawPath(); }
    public String getQuery() { return value.getQuery(); }
    public String getEncodedQuery() { return value.getRawQuery(); }
    public String getFragment() { return value.getFragment(); }
    public boolean isAbsolute() { return value.isAbsolute(); }
    public String toString() { return raw; }
    public boolean equals(Object other) { return other instanceof Uri uri && uri.raw.equals(raw); }
    public int hashCode() { return raw.hashCode(); }
    public List<String> getPathSegments() {
        var segments = new ArrayList<String>();
        String path = value.getRawPath();
        if (path != null) for (String part : path.split("/")) if (!part.isEmpty()) segments.add(decode(part));
        return segments;
    }
    public String getLastPathSegment() {
        var parts = getPathSegments();
        return parts.isEmpty() ? null : parts.get(parts.size() - 1);
    }
    public Set<String> getQueryParameterNames() {
        var keys = new LinkedHashSet<String>();
        String query = value.getRawQuery();
        if (query != null) for (String pair : query.split("&")) keys.add(decode(pair.split("=", 2)[0]));
        return keys;
    }
    public List<String> getQueryParameters(String key) {
        var result = new ArrayList<String>();
        String query = value.getRawQuery();
        if (query != null) for (String pair : query.split("&")) {
            String[] parts = pair.split("=", 2);
            if (key.equals(decode(parts[0]))) result.add(parts.length == 1 ? "" : URLDecoder.decode(parts[1], StandardCharsets.UTF_8));
        }
        return result;
    }
    public String getQueryParameter(String key) {
        var values = getQueryParameters(key);
        return values.isEmpty() ? null : values.get(0);
    }
    public static String decode(String input) {
        return input == null ? null : URLDecoder.decode(input.replace("+", "%2B"), StandardCharsets.UTF_8);
    }
    public static String encode(String input) { return encode(input, ""); }
    public static String encode(String input, String allow) {
        if (input == null) return null;
        StringBuilder out = new StringBuilder();
        final String digits = "0123456789ABCDEF";
        for (byte raw : input.getBytes(StandardCharsets.UTF_8)) {
            int b = raw & 255;
            if (b < 128 && (Character.isLetterOrDigit(b) || "_-!.~'()*".indexOf(b) >= 0 || allow != null && allow.indexOf(b) >= 0)) {
                out.append((char)b);
            } else out.append('%').append(digits.charAt(b >> 4)).append(digits.charAt(b & 15));
        }
        return out.toString();
    }
    public Builder buildUpon() {
        Builder builder = new Builder();
        builder.scheme = value.getScheme();
        builder.authority = value.getRawAuthority();
        builder.path = value.getRawPath();
        builder.query = value.getRawQuery();
        builder.fragment = value.getRawFragment();
        return builder;
    }
    public static final class Builder {
        private String scheme, authority, path, query, fragment;
        public Builder scheme(String value) { scheme = value; return this; }
        public Builder authority(String value) { authority = value; return this; }
        public Builder path(String value) { path = encode(value, "/"); return this; }
        public Builder encodedPath(String value) { path = value; return this; }
        public Builder appendPath(String value) { return appendEncodedPath(encode(value)); }
        public Builder appendEncodedPath(String value) {
            path = (path == null || path.isEmpty() ? "/" : path.endsWith("/") ? path : path + "/") + value;
            return this;
        }
        public Builder clearQuery() { query = null; return this; }
        public Builder encodedQuery(String value) { query = value; return this; }
        public Builder appendQueryParameter(String key, String value) {
            query = (query == null || query.isEmpty() ? "" : query + "&") + encode(key) + "=" + encode(value);
            return this;
        }
        public Builder fragment(String value) { fragment = encode(value); return this; }
        public Uri build() { return Uri.parse(toString()); }
        public String toString() {
            return (scheme == null ? "" : scheme + ":") + (authority == null ? "" : "//" + authority)
                + (path == null ? "" : authority != null && !path.isEmpty() && !path.startsWith("/") ? "/" + path : path)
                + (query == null ? "" : "?" + query) + (fragment == null ? "" : "#" + fragment);
        }
    }
}
