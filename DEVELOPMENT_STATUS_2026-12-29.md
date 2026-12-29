# 2026-12-29 适配器兼容补强记录

本轮只修改影视源适配器与对应离线回归测试，未改动任何页面、组件、样式、导航或原生模块。

## 输入材料

- 真实订阅：`https://9280.kstore.vip/newwex.json`（2026-12-29 拉取，正文 99 个站点）。
- 用户上传的解密结果 JSON（与直接拉取内容一致）及 TVBox 本地包 `tvbox_local_20261228_201559.zip`
  （`config.json` + `ext/*.txt` + `jar/8c3038c1…jpg`）和 `spider.jar`。
- 解析过滤后入库 91 个影视源，其中 17 个有目录适配（豆瓣 2、哔哩 8、韩小圈、独播、爱看、
  红果、河马、魔都、兔兔）；其余 74 个为未移植的 `csp_*Guard` class。
- `spider.jar` 只有 `classes.dex` + 加密的 `assets/wexshinidie.guard` + Android 原生库
  `wexguard_v7/v8.so`。这些 Guard 的脚本载荷和关键逻辑依赖 Android `.so`，iOS 无法直接运行，
  本轮没有尝试解密或绕过保护。仍按“未移植”显示，不虚报可用。

## 本轮改动

| 适配器 | 改动 | 说明 |
| --- | --- | --- |
| iKanBot（`csp_WexAiIkanBotGuard` 等） | 新增原生播放线路：详情页读取 `#current_id` / `#mtype`，请求站内公开接口 `/api/getResN`，解析 `resData` 中的「名称$m3u8 地址」并按来源拆分为线路与分集；播放返回直链 + `Referer: https://www.ikanbot.com/`。接口失败或无线路时保留原来的网页选集回退。 | 能力状态 playback 改为 supported。此前爱看自身只有网页选集，依赖跨源匹配。 |
| 河马漫剧（`csp_ManJuAiHeMaGuard`） | 新增搜索：POST `https://www.kuaikaw.cn/seo/video/6007`，JSON `{sourceType:1, keyword, index}`，读取 `data.bookList` 与 `totalSize` 计算 hasMore；目录与搜索共用条目映射。 | 能力状态 search 按 `searchable` 判定；此前固定 unsupported。 |
| iKanBot 请求头 | 页面与接口请求补上移动端 User-Agent（接口沿用页面的 Referer 与 Accept）。 | 避免部分网络环境下因缺少 UA 被拒绝。 |
| 订阅容器解包（对照官方 iOS `ConfigDecoder`） | 新增 `src/services/config-crypto.ts`：纯 JS AES-128-CBC（FIPS 197/PKCS7）、TVBox `2423...2324`（`$#...#$`）Hex AES 订阅解密、字面量 `$#...#$` 形式、`**` 尾部 Base64（不再限定 8 位前缀）、`data:...;base64,` 与纯 Base64、gzip/zlib 解压（复用内置 pako 资源）。`subscription-parser.ts` 的远程/本地配置解析都走这套顺序。 | 官方 iOS `unpackConfigText` / `decodeConfigDocument` 的对应能力；GBK/Big5 文本回退和 ZIP 包尚未移植。 |

## 验证

- `node .development-tests/run-source-system-tests.cjs`：26 个套件全部通过（`public-ports.test.cjs`
  增加爱看 getResN 原生线路/回退、河马搜索的离线断言）。
- 改动文件的 TypeScript 检查无错误（当前工作区 node_modules 的 pnpm 符号链接在 Linux 挂载下失效，
  全量 tsc / eslint 无法在本环境干净运行，未据此声称全量通过）。
- 在线只读抽测（真实订阅）：独播、魔都正常；爱看现在能返回站内原生 m3u8 线路（沙箱内部分 CDN
  不可达，是网络限制；校验脚本的主机白名单也只覆盖独播域名）；河马的分类、目录、搜索、详情、
  线路均通过，只在在线脚本的媒体域名白名单处停止计数；哔哩接口返回 HTTP 412（站点限流）；
  韩小圈、兔兔、红果的列表本身只有单页或搜索结果有限，在线脚本要求第二页的断言不适用。

## 后续补充：导入边界

- 导入过滤补充排除网盘搜索 `SoAi*` / `SoKaKa`、配置工具 `PushGuard`。真实上传配置 99 项中
  导入 85 项、排除 14 项（配置中心、个人网盘、115 分享、直播、Emby/WebDAV、网盘搜索、推送）。
  已导入的旧订阅刷新后按新规则替换源列表。
- 音乐适配不在本项目范围内，未加入音乐源适配器。
- 回归：阶段 6 导入、公开端口、阶段 1 架构测试通过；`tsc --noEmit` 和改动文件 ESLint 通过。
  完整运行器在阶段 4 因本机无可用宿主 Python 停在 `testBootstrapOnHostPython`，与本次修改无关。
