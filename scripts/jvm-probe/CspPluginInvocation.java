package com.marco.jvm;

import java.lang.reflect.InvocationTargetException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HashMap;

/** One CatVod call through JNI. Base64 fields preserve Unicode and embedded newlines. */
final class CspPluginInvocation {
    private CspPluginInvocation() {}

    static String dispatch(String request) {
        try {
            if (request.length() > 128 * 1024) throw new IllegalArgumentException("CSP request is too large");
            String[] fields = request.split("\n", -1);
            if (fields.length < 9) throw new IllegalArgumentException("Incomplete CSP request");
            for (int i = 0; i < fields.length; i++) {
                fields[i] = new String(Base64.getDecoder().decode(fields[i]), StandardCharsets.UTF_8);
            }
            int filterCount = readCount(fields[7]);
            int valueCountIndex = 8 + filterCount * 2;
            if (valueCountIndex >= fields.length) throw new IllegalArgumentException("Missing CSP arguments");
            int valueCount = readCount(fields[valueCountIndex]);
            int end = valueCountIndex + 1 + valueCount;
            if (fields.length != end && fields.length != end + 1) throw new IllegalArgumentException("Invalid CSP arguments");
            var scope = fields.length == end ? "" : fields[end];

            var filters = new HashMap<String, String>();
            for (int i = 8; i < valueCountIndex; i += 2) filters.put(fields[i], fields[i + 1]);
            var values = new ArrayList<String>(valueCount);
            for (int i = valueCountIndex + 1; i < end; i++) values.add(fields[i]);
            Path path = Path.of(fields[0]);
            String result = switch (fields[3]) {
                case "inspect" -> CspPluginInspector.inspect(path);
                case "release" -> { CspSessionCache.release(scope); yield "ok"; }
                default -> CspSessionCache.call(path, fields, filters, values, scope);
            };
            byte[] response = result.getBytes(StandardCharsets.UTF_8);
            if (response.length > 2 * 1024 * 1024) throw new IllegalArgumentException("CSP response is too large");
            return "ok:" + Base64.getEncoder().encodeToString(response);
        } catch (Exception | LinkageError error) {
            Throwable cause = error instanceof InvocationTargetException invocation && invocation.getCause() != null
                ? invocation.getCause() : error;
            String message = cause.getMessage();
            return encode("error:", cause.getClass().getSimpleName() + (message == null ? "" : ": " + message));
        }
    }

    private static int readCount(String value) {
        int count = Integer.parseInt(value);
        if (count < 0 || count > 256) throw new IllegalArgumentException("Invalid CSP argument count");
        return count;
    }

    private static String encode(String status, String value) {
        return status + Base64.getEncoder().encodeToString(value.getBytes(StandardCharsets.UTF_8));
    }
}
