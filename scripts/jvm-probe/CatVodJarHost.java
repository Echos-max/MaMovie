package com.marco.jvm;

import android.content.Context;
import android.content.res.AssetManager;
import android.text.TextUtils;
import com.github.catvod.crawler.Spider;
import java.io.IOException;
import java.lang.reflect.Method;
import java.net.URL;
import java.net.URLClassLoader;
import java.nio.file.Path;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.jar.Attributes;
import java.util.jar.JarFile;

/** Host for plain JVM CatVod-style classes. Callers serialize each instance's operations. */
final class CatVodJarHost implements AutoCloseable {
    private static final ClassLoader ABI_LOADER = new ClassLoader(ClassLoader.getPlatformClassLoader()) {
        @Override
        protected Class<?> loadClass(String name, boolean resolve) throws ClassNotFoundException {
            if (name.equals(Context.class.getName())) return Context.class;
            if (name.equals(AssetManager.class.getName())) return AssetManager.class;
            if (name.equals(TextUtils.class.getName())) return TextUtils.class;
            if (name.equals(Spider.class.getName())) return Spider.class;
            if (name.startsWith("org.json.") || name.startsWith("org.jsoup.") || name.startsWith("com.google.gson.") ||
                name.startsWith("android.") || name.startsWith("com.github.catvod.crawler.")) {
                return CatVodJarHost.class.getClassLoader().loadClass(name);
            }
            return super.loadClass(name, resolve);
        }
    };
    private final URLClassLoader loader;
    private final Object spider;

    private CatVodJarHost(URLClassLoader loader, Object spider) {
        this.loader = loader;
        this.spider = spider;
    }

    static CatVodJarHost open(Path archive, String className, String extension, Path sessionDirectory) throws Exception {
        if (!className.matches("com\\.github\\.catvod\\.spider\\.[A-Za-z_$][A-Za-z0-9_$]*")) {
            throw new IllegalArgumentException("Invalid CatVod class name");
        }
        try (JarFile file = new JarFile(archive.toFile())) {
            var manifest = file.getManifest();
            if (manifest != null && manifest.getMainAttributes().containsKey(Attributes.Name.CLASS_PATH)) {
                throw new IOException("External JAR class paths are unsupported");
            }
            if (file.stream().anyMatch(entry -> entry.getName().matches("(?i)(?:.*/)?(?:[^/]+\\.dex|[^/]+\\.so)"))) {
                throw new IOException("The archive requires Android DEX or native libraries");
            }
            if (file.getJarEntry(className.replace('.', '/') + ".class") == null) {
                throw new IOException("CatVod class missing from the archive");
            }
        }

        var loader = new URLClassLoader(new URL[] { archive.toUri().toURL() }, ABI_LOADER);
        Thread thread = Thread.currentThread();
        ClassLoader previous = thread.getContextClassLoader();
        try {
            thread.setContextClassLoader(loader);
            Class<?> type = Class.forName(className, true, loader);
            var host = new CatVodJarHost(loader, type.getConstructor().newInstance());
            var context = new Context(sessionDirectory, loader, loader::findResource);
            try {
                implementation(type, "init", Context.class, String.class)
                    .invoke(host.spider, context, extension);
            } catch (NoSuchMethodException ignored) {
                var contextOnly = findContextInitializer(type);
                if (contextOnly != null) contextOnly.invoke(host.spider, context);
                else {
                    try { type.getMethod("init", String.class).invoke(host.spider, extension); }
                    catch (NoSuchMethodException alsoIgnored) {
                        try { type.getMethod("init").invoke(host.spider); }
                        catch (NoSuchMethodException optional) { if (!(host.spider instanceof Spider)) throw optional; }
                    }
                }
            }
            return host;
        } catch (Exception | LinkageError error) {
            try { loader.close(); } catch (IOException closeError) { error.addSuppressed(closeError); }
            throw error;
        } finally {
            thread.setContextClassLoader(previous);
        }
    }

    private static Method implementation(Class<?> type, String name, Class<?>... parameters) throws NoSuchMethodException {
        Method method = type.getMethod(name, parameters);
        if (method.getDeclaringClass() == Spider.class) throw new NoSuchMethodException(name);
        return method;
    }

    private static Method findContextInitializer(Class<?> type) {
        try { return implementation(type, "init", Context.class); }
        catch (NoSuchMethodException ignored) { return null; }
    }

    private Object invoke(String name, Class<?>[] types, Object... arguments) throws ReflectiveOperationException {
        Thread thread = Thread.currentThread();
        ClassLoader previous = thread.getContextClassLoader();
        try {
            thread.setContextClassLoader(loader);
            return implementation(spider.getClass(), name, types).invoke(spider, arguments);
        } finally {
            thread.setContextClassLoader(previous);
        }
    }

    private String call(String name, Class<?>[] types, Object... arguments) throws ReflectiveOperationException {
        Object result = invoke(name, types, arguments);
        if (result instanceof org.json.JSONObject || result instanceof org.json.JSONArray) return result.toString();
        if (result instanceof Map<?, ?> map) return new org.json.JSONObject(map).toString();
        if (result instanceof String text && !text.isBlank()) return text;
        throw new IllegalStateException("Empty response from " + name);
    }

    String home(boolean filters) throws ReflectiveOperationException {
        try {
            return call("homeContent", new Class<?>[] { boolean.class }, filters);
        } catch (NoSuchMethodException unavailable) {
            return call("homeContent", new Class<?>[0]);
        }
    }

    String recommendations() throws ReflectiveOperationException {
        try {
            return call("homeVideoContent", new Class<?>[0]);
        } catch (NoSuchMethodException unavailable) {
            return "{}";
        }
    }

    String category(String id, String page, boolean filters, HashMap<String, String> values) throws ReflectiveOperationException {
        try {
            return call("categoryContent", new Class<?>[] { String.class, String.class, boolean.class, HashMap.class }, id, page, filters, values);
        } catch (NoSuchMethodException unavailable) {
            return call("categoryContent", new Class<?>[] { String.class, String.class, boolean.class, Map.class }, id, page, filters, values);
        }
    }

    String search(String query, boolean quick, String page) throws ReflectiveOperationException {
        try {
            return call("searchContent", new Class<?>[] { String.class, boolean.class, String.class }, query, quick, page);
        } catch (NoSuchMethodException error) {
            try {
                return call("searchContent", new Class<?>[] { String.class, String.class }, query, page);
            } catch (NoSuchMethodException unavailable) {
                if (!"1".equals(page)) throw error;
                try {
                    return call("searchContent", new Class<?>[] { String.class, boolean.class }, query, quick);
                } catch (NoSuchMethodException legacyUnavailable) {
                    return call("searchContent", new Class<?>[] { String.class }, query);
                }
            }
        }
    }

    String detail(List<String> ids) throws ReflectiveOperationException {
        try {
            return call("detailContent", new Class<?>[] { List.class }, ids);
        } catch (NoSuchMethodException unavailable) {
            if (ids.size() != 1) throw unavailable;
            return call("detailContent", new Class<?>[] { String.class }, ids.get(0));
        }
    }

    String playback(String flag, String id, List<String> flags) throws ReflectiveOperationException {
        try {
            return call("playerContent", new Class<?>[] { String.class, String.class, List.class }, flag, id, flags);
        } catch (NoSuchMethodException unavailable) {
            return call("playerContent", new Class<?>[] { String.class, String.class }, flag, id);
        }
    }

    @Override
    public void close() throws IOException, ReflectiveOperationException {
        try (loader) {
            try { invoke("destroy", new Class<?>[0]); }
            catch (NoSuchMethodException ignored) { /* Optional lifecycle callback. */ }
        }
    }
}
