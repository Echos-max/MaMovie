package android.content;

import android.content.res.AssetManager;
import java.io.File;
import java.io.IOException;
import java.net.URL;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.function.Function;

/** Directory services for a CatVod host session. */
public final class Context {
    public static final int MODE_PRIVATE = 0;
    private final java.util.Map<String, SharedPreferences> preferences = new java.util.HashMap<>();
    private final File filesDir;
    private final File cacheDir;
    private final ClassLoader loader;
    private final AssetManager assets;

    public Context(Path directory, ClassLoader loader, Function<String, URL> findAsset) throws IOException {
        this.filesDir = Files.createDirectory(directory.resolve("files")).toFile();
        this.cacheDir = Files.createDirectory(directory.resolve("cache")).toFile();
        this.loader = loader;
        this.assets = new AssetManager(findAsset);
    }

    public Context getApplicationContext() { return this; }
    public String getPackageName() { return "com.guinn.marcomovie"; }
    public synchronized SharedPreferences getSharedPreferences(String name, int mode) {
        return preferences.computeIfAbsent(name, ignored -> new MemoryPreferences());
    }
    public File getExternalFilesDir(String type) { return filesDir; }
    public File getExternalCacheDir() { return cacheDir; }
    public File getDir(String name, int mode) {
        if (name == null || !name.matches("[A-Za-z0-9_.-]{1,128}")) throw new IllegalArgumentException("Invalid directory");
        File dir = new File(filesDir, "app_" + name);
        if (!dir.isDirectory() && !dir.mkdirs()) throw new IllegalStateException("Cannot create application directory");
        return dir;
    }
    public File getFilesDir() { return filesDir; }
    public File getCacheDir() { return cacheDir; }
    public ClassLoader getClassLoader() { return loader; }
    public AssetManager getAssets() { return assets; }
}
