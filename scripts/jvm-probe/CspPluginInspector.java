package com.marco.jvm;

import com.googlecode.d2j.reader.DexFileReader;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Arrays;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.jar.Attributes;
import java.util.jar.JarFile;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONObject;

/** Read archive directory entries and DEX type tables without loading any plugin class. */
public final class CspPluginInspector {
    private static final int MAX_BYTES = 16 * 1024 * 1024;
    private static final Pattern SPIDER = Pattern.compile("com/github/catvod/spider/[A-Za-z_$][A-Za-z0-9_$]{0,191}");
    private CspPluginInspector() {}

    private static void add(Set<String> classes, String name) throws IOException {
        if (SPIDER.matcher(name).matches()) classes.add(name.replace('/', '.'));
        if (classes.size() > 4096) throw new IOException("CSP 类数量超过上限");
    }

    private static void dexClasses(Set<String> classes, byte[] bytes) throws IOException {
        if (bytes.length < 112 || bytes.length > MAX_BYTES) throw new IOException("DEX 大小无效");
        for (String name : new DexFileReader(bytes).getClassNames()) {
            if (name.startsWith("L") && name.endsWith(";")) add(classes, name.substring(1, name.length() - 1));
        }
    }

    static String inspect(Path path) throws IOException {
        if (!Files.isRegularFile(path) || Files.size(path) > MAX_BYTES) throw new IOException("插件不存在或超过 16 MB");
        var classes = new TreeSet<String>();
        int androidNativeEntries = 0;
        String format;
        byte[] magic;
        try (var stream = Files.newInputStream(path)) { magic = stream.readNBytes(4); }
        if (Arrays.equals(magic, new byte[]{'d','e','x','\n'})) {
            format = "DEX";
            dexClasses(classes, Files.readAllBytes(path));
        } else {
            try (var jar = new JarFile(path.toFile())) {
                var seen = new HashSet<String>();
                List<String> dex = new ArrayList<>();
                boolean signed = false;
                boolean java = false;
                long size = 0;
                for (var it = jar.entries(); it.hasMoreElements();) {
                    var item = it.nextElement();
                    if (item.isDirectory()) continue;
                    String name = item.getName();
                    if (!seen.add(name) || seen.size() > 20000 || name.contains("\\") || name.startsWith("/")
                            || name.contains(":") || Arrays.asList(name.split("/", -1)).stream()
                            .anyMatch(part -> part.equals("..") || part.equals(".") || part.isEmpty())) {
                        throw new IOException("插件目录包含不支持的文件名或重复条目");
                    }
                    if (item.getSize() < 0 || item.getSize() > MAX_BYTES - size) throw new IOException("解压内容超过 16 MB");
                    size += item.getSize();
                    if (name.toLowerCase(Locale.ROOT).endsWith(".so")) androidNativeEntries++;
                    if (name.matches("(?i)META-INF/[^/]+\\.(?:SF|RSA|DSA|EC)")) signed = true;
                    if (name.endsWith(".dex")) {
                        if (!name.matches("classes(?:[2-9]|[1-9][0-9]+)?\\.dex")) throw new IOException("不支持该 DEX 文件布局");
                        dex.add(name);
                    }
                    if (name.endsWith(".class")) {
                        java = true;
                        add(classes, name.substring(0, name.length() - 6));
                    }
                }
                var manifest = jar.getManifest();
                if (manifest != null && manifest.getMainAttributes().containsKey(Attributes.Name.CLASS_PATH)) {
                    throw new IOException("不支持通过 JAR 清单引用外部程序包");
                }
                if (dex.isEmpty()) format = "JAR";
                else {
                    if (signed || java || dex.size() > 16 || !dex.contains("classes.dex")) {
                        throw new IOException("不支持签名 DEX、混合字节码或非标准多 DEX 包");
                    }
                    format = dex.size() == 1 ? "JAR / DEX" : "MultiDEX";
                    for (String name : dex) {
                        try (var stream = jar.getInputStream(jar.getJarEntry(name))) {
                            dexClasses(classes, stream.readNBytes(MAX_BYTES + 1));
                        }
                    }
                }
            }
        }
        if (classes.isEmpty()) throw new IOException("没有找到 com.github.catvod.spider 下的兼容类");
        return new JSONObject(Map.of("format", format, "classes", new JSONArray(classes),
                "androidNativeEntries", androidNativeEntries)).toString();
    }

    /** Request adapter for Yingxia's single-entry Apple JVM host. */
    public static String response(String input) {
        try {
            Path archive = Path.of(new JSONObject(input).getString("jar"));
            return new JSONObject().put("result", inspect(archive)).toString();
        } catch (Exception | LinkageError error) {
            String message = error.getMessage();
            return new JSONObject(Map.of(
                "error", "Plugin inspection failed",
                "detail", error.getClass().getSimpleName() + (message == null ? "" : ": " + message)
            )).toString();
        }
    }
}
