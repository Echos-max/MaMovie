package android.util;

import java.nio.charset.StandardCharsets;
import java.util.Arrays;

public final class Base64 {
    public static final int DEFAULT = 0, NO_PADDING = 1, NO_WRAP = 2, CRLF = 4, URL_SAFE = 8, NO_CLOSE = 16;
    private Base64() {}
    public static byte[] decode(String value, int flags) {
        var decoder = (flags & URL_SAFE) != 0 ? java.util.Base64.getUrlDecoder() : java.util.Base64.getDecoder();
        return decoder.decode(value.replaceAll("[\\r\\n\\t ]", ""));
    }
    public static byte[] decode(byte[] input, int flags) { return decode(input, 0, input.length, flags); }
    public static byte[] decode(byte[] input, int offset, int len, int flags) {
        return decode(new String(input, offset, len, StandardCharsets.US_ASCII), flags);
    }
    public static byte[] encode(byte[] input, int flags) { return encode(input, 0, input.length, flags); }
    public static byte[] encode(byte[] input, int offset, int len, int flags) {
        return encodeToString(input, offset, len, flags).getBytes(StandardCharsets.US_ASCII);
    }
    public static String encodeToString(byte[] input, int flags) { return encodeToString(input, 0, input.length, flags); }
    public static String encodeToString(byte[] input, int offset, int len, int flags) {
        java.util.Objects.checkFromIndexSize(offset, len, input.length);
        var encoder = (flags & URL_SAFE) != 0 ? java.util.Base64.getUrlEncoder() : java.util.Base64.getEncoder();
        if ((flags & NO_PADDING) != 0) encoder = encoder.withoutPadding();
        String result = encoder.encodeToString(Arrays.copyOfRange(input, offset, offset + len));
        if ((flags & NO_WRAP) != 0 || result.isEmpty()) return result;
        String separator = (flags & CRLF) == 0 ? "\n" : "\r\n";
        StringBuilder wrapped = new StringBuilder();
        for (int i = 0; i < result.length(); i += 76) {
            wrapped.append(result, i, Math.min(result.length(), i + 76)).append(separator);
        }
        return wrapped.toString();
    }
}
