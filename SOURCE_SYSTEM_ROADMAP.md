# MarcoMovie 影视源系统开发路线

> 当前 2026-12-24 的源码基准、修复、实际测试、Windows 准备与剩余限制见 [本轮开发记录](./DEVELOPMENT_STATUS_2026-12-24.md)。下文的旧进度/构建环境描述为历史记录，如有冲突以本轮记录为准。

> 2026-12-19 的实现、验证结果和已知限制见 [开发与验证记录](./DEVELOPMENT_STATUS_2026-12-19.md)。下文保留此前的历史记录。

本文档记录当前确认的开发范围。目标是在 iPhone 本地完成请求、脚本运行、解析、订阅与播放，不依赖电脑常驻 Spider 服务。

## 明确不开发的内容

- M3U 导入
- TXT 导入
- AList 适配器
- iPhone 本地文件选择器
- 本地 `.js` / `.py` 文件选择导入

远程 JavaScript / Python Spider URL 加载属于计划范围。

## 阶段路线与当前进度

| 阶段 | 开发内容 | 当前状态 |
|---|---|---|
| 1 | 统一影视源底层架构 | 已完成核心整理；9 项自动化架构测试通过 |
| 2 | TVBox HTTP API 全面兼容 | 已实现 XML type 0、JSON type 1/2、type 4 的基础兼容；21 项模拟断言通过；待真实不同站点验收 |
| 3 | JavaScript Spider / QuickJS | 已实现经典全局脚本、`module.exports`、`__jsEvalReturn()`、内置 `require('catvod')`，并新增 QuickJS 原生静态/动态 ES Module 加载（HTTP(S) 入口、相对 HTTP(S) import、模块缓存、限额与请求头继承）；30 项适配断言通过，另有原生 C smoke test；裸模块名、`assets://` 资源和任意 npm 依赖仍不支持，待 iOS 原生联调 |
| 4 | Python Spider / CPython | 已实现独立 `.py` Spider、基础 `requests`/`self.net` 兼容和销毁流程；23 项本地 Python 兼容层断言通过；第三方库和内嵌 CPython 真机验证待完成 |
| 5 | CSP、Drpy 和特殊 Spider 兼容/移植 | 已新增 Drpy 独立规则适配器（22 项模拟断言通过）及按 `csp_类名` 注册 iOS 移植模块的注册表（30 项断言通过）；当前 Drpy 仅覆盖无 ESM 外部依赖的常见规则子集，不执行 `drpy2.min.js` 完整引擎；尚无具体 CSP 类完成移植，JAR/DEX 仍需逐个提取并移植 |
| 6 | TVBox JSON、普通 JSON、远程 JS/Python 脚本及特殊配置导入 | 已支持嵌套 `data.sites` / `config.sites`、远程 `.js` / `.mjs` / `.cjs` / `.py` 单源订阅、Base64 JSON、图片字节 + 标记 + Base64 JSON；18 项模拟断言通过；AES 加密配置不支持 |
| 7 | 订阅管理、刷新及错误处理 | 已加入订阅立即刷新、最近刷新时间和错误原因展示；刷新采用稳定 key UPSERT 保留仍存在站点的数据库 ID；10 项数据库层模拟断言通过，待 iPhone UI 回归 |
| 8 | 播放解析和线路兼容 | 已统一 JS/Python 常见播放结果 URL、`values`/`urls` 及 Header 提取，并保留 type 4 远程播放解析；仅支持最终 HTTP/HTTPS 直链，需解析页的结果明确拒绝 |
| 9 | 系统诊断及 iPhone 真机完整验收 | 诊断入口和适配器能力展示已具备；11 项 QuickJS、32 项 CPython 真机诊断用例数量已核对；真实 iOS Development Build、原生 QuickJS/CPython 联调与真机验收待完成 |

## 统一适配器契约

每个可执行影视源适配器遵循 `MovieSourceAdapter`：

- `supports(source)` 判断配置类型。
- `getCapabilities(source)` 逐项声明目录、搜索、详情、播放能力。
- `getCategories` / `getFilters` 提供可选分类及筛选定义。
- `getCatalog` / `search` / `getDetail` / `getPlayback` 实现对应操作。

运行时必须同时验证适配器已注册、源配置受支持、能力声明为 supported，且对应操作方法真实存在。诊断页面使用同一套能力判定。

## 当前兼容边界

- **TVBox HTTP**：支持 type 0 XML RSS、type 1 JSON（包括结构化筛选 `f`）、type 2 JSON 兼容模式、type 4 Base64 `ext` 与 `play/flag` 请求。缺失 `type` 时为兼容 MarcoMovie 原订阅，暂按 type 1 处理；每个第三方站点仍需单独实测。
- **JavaScript**：支持远程独立经典 `.js` 与默认导出的 ESM Spider；提供基本 CatVod `Spider`/`net`、同步 `req` 与 Promise `fetch`、`require('catvod')` 兼容。原生模块加载器支持静态/动态 HTTP(S) import；裸模块名、`assets://` 本地资源、任意 npm 包、浏览器 DOM 及完整 CatVod helper 集合尚未支持。
- **Python**：支持远程独立 `.py`；提供 `base.spider.Spider`、基础 `requests` / `requests.Session` 和 `self.net`。不是完整 Chaquopy/CatVod 环境；第三方库、依赖安装机制和部分高级接口仍需逐项实现。
- **Drpy**：其配置常用 `drpy2.min.js` 作为运行引擎、`ext` 指向独立站点规则文件。当前 iOS 适配器从远程 `ext` 读取规则，并以 QuickJS 实现常见规则对象的分类、列表、搜索、详情、剧集及直链 lazy 子集；它尚未加载/执行完整 `drpy2.min.js`，不支持规则文件的静态 ESM import/export、完整 Cheerio、任意 npm 依赖及 Drpy 全量扩展。诊断状态只能表示此子集已接入，具体规则仍需实测。
- **CSP / Android JAR/DEX**：已有 `csp_类名` 静态移植注册表和统一委派适配器；现已解析并持久化订阅顶层 `yingxiaPorts`，按映匣已核实的规则，以无 `csp_` 前缀的类名精确匹配，基于订阅最终响应 URL 解析 HTTP(S) 相对/绝对脚本地址，并排除 `ext` 本身指向 `.js`/`.py` 的规则。该能力目前只完成声明与映射，已具备 QuickJS 原生 ES Module 加载基础（静态/动态 HTTP(S) import），但尚未实现 Yingxia 所需 `assets://` 资源模块、完整 TVBox `prelude.js` 等价宿主、完整 spider 初始化/调用和失败回退语义；诊断仍明确显示移植脚本尚未成为可运行 CSP 源，不会虚报可用。当前 Marco Movie 没有 iOS JAR/DEX 执行环境，因此也不能承诺移植失败后回退运行原始 JAR。
- **特殊配置**：支持 JSON 外壳、Base64 JSON、图片字节 + 8 字符标记 + `**` + Base64 JSON。需要 AES 密钥的加密配置、未知二进制格式目前拒绝导入。
- **播放**：适配器统一输出 HTTP/HTTPS URL 和请求头；网页解析、DRM、专有协议及非直链播放器结果不承诺支持。

## 自动化测试

在已安装项目依赖的环境中运行：

```bash
pnpm test:drpy
pnpm test:csp-ports
pnpm test:source-special-types
```

该命令运行阶段 1、2、3、4、5、6、7、9 的本地自动化测试；播放链路（阶段 8）由 HTTP、JavaScript 和 Python 适配器测试共同覆盖。这些测试是架构、适配器和兼容层模拟/静态测试，不代替 iPhone 原生模块编译与真机测试。

## 验收原则

1. 每阶段完成源码静态检查和可执行的自动化测试。
2. 不以“配置能导入”代替“影视源能工作”。目录、搜索、详情、播放分别验收。
3. 标记为 supported 的能力必须有对应方法和测试样本。
4. iOS 原生模块变化必须重新生成包含原生模块的 Development Build。
5. 最终完成必须由用户在 iPhone 真机上完成不同类型源的测试。


## 2026-12-16 开发记录

- 新增 `yingxia_ports_json` 与 `config_origin_url` 订阅字段，并为已有数据库增加兼容迁移。
- 订阅新增、改址编辑和刷新时同步保存 `yingxiaPorts` 声明及最终响应 URL；刷新失败时保留原有源数据和移植声明。
- 影视源查询通过订阅关联读取移植声明，避免把订阅级元数据错误复制到每个源记录。
- 新增 `yingxia-port-manifest.ts`，按上游真实规则解析 CSP 类映射、相对地址、HTTP(S) 限制、type 3 限制及脚本 ext 排除。
- 新增 1 个自动化测试套件，完整影视源测试套件由 10 个增加到 11 个。
- 当时状态记录：该阶段仅完成移植声明和映射，模块运行器尚未接入；后续进度见本文件追加的 QuickJS ES Module 运行器记录。


## 2026-12-16：QuickJS ES Module 运行器（进行中）

已完成：
- QuickJS-NG 原生注册静态模块规范化/加载器，入口模块按 HTTP(S) URL 解析相对依赖。
- 新增动态 `import()` 加载回调，并通过 QuickJS Promise 完成机制返回模块结果。
- 模块入口执行后将 module namespace 暴露为 `globalThis.__marcoModuleNamespace`，供 Spider 适配层读取默认导出或命名导出。
- 模块请求继承 Spider 配置的默认请求头；限制单模块 2 MiB、模块总量 8 MiB、模块数 128，并受当前 JS 执行 deadline 约束。
- 新增 Swift/TypeScript `evaluateModule` API；经典脚本路径保持原样。
- JavaScript Spider 适配器可按 ESM 入口执行默认导出 Spider，且模块相对地址使用最终响应 URL。
- 新增 C 原生 smoke test，实际编译 QuickJS-NG 并验证嵌套静态 import、动态 import、namespace 和请求头继承。

验证：
- QuickJS C 源码 `clang -fsyntax-only` 通过。
- Swift 文件 `swiftc -parse` 通过。
- 原生 C smoke test 通过。
- JavaScript Spider 适配测试由 25 项增加到 28 项。

仍未完成：
- bare module specifier（例如 `cheerio`）、`assets://` 本地资源模块和 npm 包解析。
- Yingxia TVBox 预置宿主（编码/解码、HTTP/本地存储/加密/压缩/HTML 选择等）及 `__tvbox` API。
- CSP Spider 的完整业务调用和映匣的移植失败回退/冷却语义。
- iOS Pod 原生编译、真实网络模块下载与真机验收。
