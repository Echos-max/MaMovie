package com.github.catvod.crawler;

import android.content.Context;
import java.util.HashMap;
import java.util.List;

/** JVM-side ABI for the ordinary CatVod media operations. */
public abstract class Spider {
    public void init(Context context) throws Exception {}
    public void init(Context context, String extend) throws Exception { init(context); }
    public void destroy() throws Exception {}

    public String homeContent(boolean filter) throws Exception { return "{}"; }
    public String homeVideoContent() throws Exception { return "{}"; }
    public String categoryContent(String id, String page, boolean filter, HashMap<String, String> values) throws Exception { return "{}"; }
    public String searchContent(String keyword, boolean quick) throws Exception { return "{}"; }
    public String searchContent(String keyword, boolean quick, String page) throws Exception { return searchContent(keyword, quick); }
    public String detailContent(List<String> ids) throws Exception { return "{}"; }
    public String playerContent(String flag, String id, List<String> flags) throws Exception { return "{}"; }
}
