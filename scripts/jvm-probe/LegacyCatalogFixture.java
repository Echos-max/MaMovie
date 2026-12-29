package com.github.catvod.spider;

import com.github.catvod.crawler.Spider;

public final class LegacyCatalogFixture extends Spider {
    public String homeContent() { return "legacy-home"; }

    public String searchContent(String keyword) { return "legacy-search:" + keyword; }

    public String detailContent(String id) { return "legacy-detail:" + id; }

    public String playerContent(String line, String id) { return "legacy-play:" + line + ":" + id; }
}
