# Marco Movie 开发与验证记录 · 2026-12-19

基准为 MarcoMovie-完整源码-2026-12-16-更新版.zip。两个参考项目仅用于核对接口、调用语义和本地适配方式。对三份源码做了文件清点和关键调用检索，人工核查集中在影视源、订阅、数据库、播放和对应原生桥接。未逐行审计参考项目全部平台或第三方依赖。

## 9280 真实配置

测试地址为 https://9280.kstore.vip/newwex.json 。本次获取返回 HTTP 200，正文 33,620 字节。验证时将获取的正文交给项目导入函数与 SQLite，再用同一份数据执行刷新。未把外部订阅写成应用预设，未随包分发第三方配置或下载执行其中的 Android 插件。

| 项目 | 结果 |
|---|---|
| 原始配置 | 97 个站点，均为 type 3 CSP。没有 yingxiaPorts |
| 入库 | 原有排除规则过滤 2 条，95 条记录，83 个不同类名。刷新后 95 个 ID 保持不变 |
| 豆瓣 | 2 条 NewDouBanGuard 映射到公开榜单。电影热门接口 HTTP 200，实际响应解析出 20 项。详情使用列表已有简介，未提供播放线路 |
| 哔哩哔哩 | 1 条 BiliYsGuard 和 7 条 BiliGuard 接入适配器。其中 4 条开启搜索。搜索实测 HTTP 412。模拟数据覆盖搜索、分集、播放直链和 Referer，真实播放未通过验收 |
| 其他 | 85 条记录没有可用的对应类实现，保持待移植。包含项目范围以外的条目，未开放相关业务 |

适配器的 supported 表示已实现操作，连通性和内容可用性仍取决于服务端。此配置下没有完成真实视频从搜索到出画的验证。不会用其他站点的结果冒充该源，也不会直接执行 JAR 或 DEX。

## 功能状态

| 模块 | 状态 | 范围与边界 |
|---|---|---|
| 订阅解析 | 已实现列出的格式 | JSON 的 sites、data.sites、config.sites，base64://、常见裸 Base64、带标记图片封装，HTTP(S) 单脚本 js、mjs、cjs、py。支持重定向后相对路径。未实现任意加密配置 |
| 订阅管理 | 已实现，单源改名部分实现 | 重复订阅检查、按 siteKey 更新、同订阅并发刷新合并、改址后忽略过期响应、刷新失败保留旧源。刷新保留用户订阅名。setMovieSourceName 提供持久化及重置，未新增页面入口 |
| HTTP 与初见影视 | 部分验证 | type 0 XML 包含 CDATA，type 1/2 JSON、type 4 及筛选、分页、播放解析走现有契约。测试覆盖本地响应。保留初见影视专用适配，未做外站播放验收 |
| QuickJS 与 JavaScript | 部分实现 | 全局、CommonJS、ESM、动态和相对导入。提供 catvod 和 assets://js/lib/cat.js 部分导出、请求、表单、Base64、相对 URL 与按源限额的内存 local。HTTP 会话按 QuickJS 会话隔离。没有完整浏览器、任意 npm、通用 assets 目录或完整映匣 prelude |
| 映匣 CSP | 部分实现 | 本地注册优先，其次匹配订阅声明的远程模块，再尝试内置公开接口实现。测试覆盖 __jsEvalReturn、初始化、推荐、分类筛选、翻页、搜索、详情、播放、销毁。远程规则依赖的具体宿主能力需逐个验证 |
| Drpy | 部分实现 | 分类映射、filter、filter_def、fyfilter、规则对象、部分 ESM、直链 lazy 及清理。未覆盖全部模板、Cheerio、复杂扩展及所有 drpy2 引擎版本 |
| Python Spider | 部分实现 | 独立脚本、基础 requests 和 Spider，串行执行兼容层并恢复共享模块映射。测试在宿主 Python 与模拟原生桥上运行。没有任意第三方包，未验证 iOS 内嵌解释器。远程脚本应来自可信提供者 |
| 首页与分类搜索 | 已实现，待真机 | 保留 NativeTabs 和按源展示，最多 6 个并发任务，首页分批接收结果，重新聚焦读取历史与订阅变化，分页去重并丢弃过期搜索响应 |
| 播放器与历史 | 业务代码已实现，待真机 | 按源、影片、线路、剧集保存，旧数据事务迁移。暂停、后台、退出、完播保存。原有上集和下集按钮在当前线路内切换，选集返回详情。未增加自动连播。特定网络错误在前台延迟 1.5 秒、3 秒各重试一次，手动重试重建播放器。保留原 95% 完播阈值。既有视频规格文字仍为占位 |
| 原生环境 | 未验证 | Linux 没有 Xcode、iOS 模拟器、已安装的开发包或连接的 iPhone。未执行 Swift/Pod 编译、签名、安装、EAS 构建或发布 |

## 检查记录

本次使用 Node 24.24.0、pnpm 11.25.0、锁定的 Expo 58.1.3、React Native 0.88.2、TypeScript 6.0.3。pnpm 安装时使用冻结锁文件。包内 package.json、两个锁文件、app.json、eas.json 与原压缩包一致。项目保留已有 Xcode 补丁。ESLint 识别 Node 测试和脚本全局变量，跳过随包 CPython 厂商目录。五个修改业务逻辑的页面 StyleSheet 定义与基准逐字节一致，未进行真机视觉比对。

以下命令在项目根目录运行。原生 QuickJS 检查需要 macOS 或 Linux、C11 编译器。常规套件使用 Node 内置 SQLite 和 python3。

```sh
pnpm install --frozen-lockfile
node_modules/.bin/tsc --noEmit
node_modules/.bin/eslint . --max-warnings=0
node_modules/.bin/expo lint
node_modules/.bin/expo config --type prebuild --json
node .development-tests/run-source-system-tests.cjs
sh .development-tests/run-native-quickjs.sh
node_modules/.bin/expo export --platform ios --output-dir ../ios-export
```

以上检查均通过。15 个常规套件包括真实 SQLite、真实 XML 解析器、模拟播放器事件等。原生 C 测试编译项目自带的 QuickJS-NG，分别验证模块加载与映匣、Drpy ESM 的适配流程。网络使用测试响应。Metro 导出生成了约 3.9 MB 的 iOS Hermes 包，不能代替 Xcode 编译。

## 真机验收

本次修改了 QuickJS C、Swift 网络会话和 AVPlayer 原生事件。旧 Development Build 无法通过热更新取得这些原生改动。需要在有 Xcode 的环境用当前源码重新编译开发包。未使用 EAS 配额。

1. 备份旧数据库，覆盖安装后验证旧历史和多线路同名分集，停用订阅时历史应暂时隐藏，重新启用应恢复。
2. 检查三个自定义模块是否注册，运行应用现有的 QuickJS、CPython 诊断，核实脚本导入、超时、销毁及再次初始化。
3. 使用可信点播源验证首页、分类、筛选、第二页、搜索、详情和真实播放。分别验证直链与依赖请求头的播放。
4. 验证暂停、切后台、退出、重启、上下集、断网恢复和完播。复查横竖屏切换、音画同步与内存释放。
