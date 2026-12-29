package android.text;

import java.util.StringJoiner;

/** String-only Android helpers that have no platform dependencies. */
public final class TextUtils {
    private TextUtils() {}

    public static boolean isEmpty(CharSequence value) {
        return value == null || value.length() == 0;
    }

    public static boolean equals(CharSequence left, CharSequence right) {
        return left == right || (left != null && right != null && left.toString().contentEquals(right));
    }

    public static String join(CharSequence delimiter, Iterable<?> values) {
        var joined = new StringJoiner(delimiter);
        for (Object value : values) joined.add(String.valueOf(value));
        return joined.toString();
    }

    public static String join(CharSequence delimiter, Object[] values) {
        var joined = new StringJoiner(delimiter);
        for (Object value : values) joined.add(String.valueOf(value));
        return joined.toString();
    }
}
