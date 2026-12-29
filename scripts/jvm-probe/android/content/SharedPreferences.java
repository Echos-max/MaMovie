package android.content;

import java.util.HashMap;
import java.util.Map;
import java.util.Set;
import java.util.LinkedHashSet;

public interface SharedPreferences {
    Map<String, ?> getAll();
    boolean contains(String key);
    String getString(String key, String fallback);
    Set<String> getStringSet(String key, Set<String> fallback);
    int getInt(String key, int fallback);
    long getLong(String key, long fallback);
    boolean getBoolean(String key, boolean fallback);
    float getFloat(String key, float fallback);
    Editor edit();
    interface Editor {
        Editor putString(String key, String value);
        Editor putStringSet(String key, Set<String> value);
        Editor putInt(String key, int value);
        Editor putLong(String key, long value);
        Editor putFloat(String key, float value);
        Editor putBoolean(String key, boolean value);
        Editor clear();
        Editor remove(String key);
        void apply();
        boolean commit();
    }
}

/** Data belongs to one active source session. No files or credentials are shared. */
final class MemoryPreferences implements SharedPreferences {
    private final Map<String, Object> values = new HashMap<>();
    public synchronized Map<String, ?> getAll() { return new HashMap<>(values); }
    public synchronized boolean contains(String key) { return values.containsKey(key); }
    public synchronized String getString(String k, String def) { return (String)values.getOrDefault(k, def); }
    public synchronized int getInt(String k, int def) { return (Integer)values.getOrDefault(k, def); }
    public synchronized long getLong(String k, long def) { return (Long)values.getOrDefault(k, def); }
    public synchronized float getFloat(String k, float def) { return (Float)values.getOrDefault(k, def); }
    public synchronized boolean getBoolean(String k, boolean def) { return (Boolean)values.getOrDefault(k, def); }
    @SuppressWarnings("unchecked")
    public synchronized Set<String> getStringSet(String key, Set<String> fallback) {
        var set = (Set<String>)values.get(key);
        return set == null ? fallback : new LinkedHashSet<>(set);
    }
    public Editor edit() { return new Changes(); }
    private final class Changes implements Editor {
        private boolean clear;
        private final Map<String, Object> pending = new HashMap<>();
        public Editor putString(String key, String value) { pending.put(key, value); return this; }
        public Editor putStringSet(String key, Set<String> value) {
            pending.put(key, value == null ? null : Set.copyOf(value)); return this;
        }
        public Editor putInt(String key, int value) { pending.put(key, value); return this; }
        public Editor putLong(String key, long value) { pending.put(key, value); return this; }
        public Editor putFloat(String key, float value) { pending.put(key, value); return this; }
        public Editor putBoolean(String key, boolean value) { pending.put(key, value); return this; }
        public Editor clear() { clear = true; return this; }
        public Editor remove(String key) { pending.put(key, null); return this; }
        public boolean commit() {
            synchronized (MemoryPreferences.this) {
                if (clear) values.clear();
                for (var item : pending.entrySet()) {
                    if (item.getValue() == null) values.remove(item.getKey());
                    else values.put(item.getKey(), item.getValue());
                }
            }
            clear = false;
            pending.clear();
            return true;
        }
        public void apply() { commit(); }
    }
}
