package android.content.res;

import java.io.FileNotFoundException;
import java.io.IOException;
import java.io.InputStream;
import java.net.URL;
import java.util.function.Function;

/** Read-only access to the plugin archive's assets directory. */
public final class AssetManager {
    public static final int ACCESS_UNKNOWN = 0;
    public static final int ACCESS_RANDOM = 1;
    public static final int ACCESS_STREAMING = 2;
    public static final int ACCESS_BUFFER = 3;

    private final Function<String, URL> findResource;

    public AssetManager(Function<String, URL> findResource) {
        this.findResource = findResource;
    }

    public InputStream open(String fileName) throws IOException {
        return open(fileName, ACCESS_STREAMING);
    }

    public InputStream open(String fileName, int accessMode) throws IOException {
        if (fileName.indexOf('\\') >= 0) throw new FileNotFoundException(fileName);
        for (String segment : fileName.split("/", -1)) {
            if (segment.isEmpty() || segment.equals(".") || segment.equals("..")) {
                throw new FileNotFoundException(fileName);
            }
        }
        URL resource = findResource.apply("assets/" + fileName);
        if (resource == null) throw new FileNotFoundException(fileName);
        var connection = resource.openConnection();
        connection.setUseCaches(false);
        return connection.getInputStream();
    }
}
