package com.github.catvod.spider;

import android.content.Context;
import android.content.res.AssetManager;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.nio.charset.StandardCharsets;

public final class CatalogFixtureSupport {
    private CatalogFixtureSupport() {}

    static String label(Context context) throws IOException {
        var assets = context.getAssets();
        try (var unexpected = assets.open("../com/github/catvod/spider/CatalogFixture.class")) {
            throw new IOException("Asset lookup escaped its directory");
        } catch (FileNotFoundException expected) {
            try (var input = assets.open("catalog.txt", AssetManager.ACCESS_STREAMING)) {
                return new String(input.readAllBytes(), StandardCharsets.UTF_8).trim();
            }
        }
    }
}
