package com.marco.jvm;

import java.nio.file.Path;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;

/** Keep stateful spiders alive between home, detail and player calls. */
final class CspSessionCache {
    private static final int LIMIT = 4;
    private record Key(Path path, String name, String extension, String scope) {}
    private static final class Entry {
        final CspPluginSession session;
        int users;
        boolean retired;
        Entry(CspPluginSession session) { this.session = session; }
    }
    private static final LinkedHashMap<Key, Entry> active = new LinkedHashMap<>(8, .75f, true);
    private CspSessionCache() {}

    private static void retire(Entry entry) {
        entry.retired = true;
        if (entry.users == 0) {
            try { entry.session.close(); }
            catch (Exception | LinkageError ignored) { /* Never mask a failed plugin operation. */ }
        }
    }

    static synchronized void release(String scope) {
        var iterator = active.entrySet().iterator();
        while (iterator.hasNext()) {
            var pair = iterator.next();
            if (scope.isEmpty() || pair.getKey().scope().equals(scope)) {
                iterator.remove();
                retire(pair.getValue());
            }
        }
    }

    private static synchronized Entry acquire(Key key) throws Exception {
        Entry entry = active.get(key);
        if (entry == null) {
            var iterator = active.entrySet().iterator();
            while (active.size() >= LIMIT && iterator.hasNext()) {
                Entry oldest = iterator.next().getValue();
                if (oldest.users == 0) {
                    iterator.remove();
                    retire(oldest);
                }
            }
            if (active.size() >= LIMIT) throw new IllegalStateException("JVM 正在处理其他片源，请稍后重试");
            entry = new Entry(CspPluginSession.open(key.path(), key.name(), key.extension()));
            active.put(key, entry);
        }
        entry.users++;
        return entry;
    }

    private static synchronized void finish(Key key, Entry entry, boolean completed) {
        entry.users--;
        if (!completed) {
            active.remove(key, entry);
            retire(entry);
        } else if (entry.retired && entry.users == 0) retire(entry);
    }

    static String call(Path path, String[] fields, HashMap<String, String> filters,
                       List<String> values, String scope) throws Exception {
        Key key = new Key(path, fields[1], fields[2], scope);
        Entry entry = acquire(key);
        boolean completed = false;
        try {
            String result = entry.session.invoke(fields[3], fields[4], fields[5], Boolean.parseBoolean(fields[6]), filters, values);
            completed = true;
            return result;
        } finally { finish(key, entry, completed); }
    }
}
