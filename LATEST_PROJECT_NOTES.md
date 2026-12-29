# MarcoMovie 最新完整项目说明

> 最新点播兼容、界面恢复和真机验收范围见 [2026-12-28 开发记录](./DEVELOPMENT_STATUS_2026-12-28.md)。

> 2026-12-24 的源码基准、修复、实际测试、Windows 准备与剩余限制见 [本轮开发记录](./DEVELOPMENT_STATUS_2026-12-24.md)。下文的旧进度/构建环境描述为历史记录，如有冲突以本轮记录为准。

> 2026-12-19 的实现、验证结果和已知限制见 [开发与验证记录](./DEVELOPMENT_STATUS_2026-12-19.md)。下文保留此前的历史记录。

## 项目来源

本轮开发的唯一当前基准为用户最新上传的 `MarcoMovie_副本.zip`。此前项目中已存在的 CPython、QuickJS、影视源适配和 UI 均从该压缩包继承；本轮在此基准上继续迭代，不以旧版本压缩包覆盖当前源码。此前历史合并记录如下：

- `MarcoMovie-drpy-csp-phase1-patch.zip`：Drpy 基础规则适配器、CSP 单源移植注册框架、能力诊断状态、阶段 5 测试与 package scripts。
- `MarcoMovie-source-diagnostics-import-fix.zip`：将 `src/app/source-diagnostics.tsx` 的服务导入改为相对路径，修复 Metro 无法解析 `@/services/source-library` 的问题。
- 更新后的阶段 1 架构回归测试和完整测试套件执行列表。

## 已执行的检查

- 阶段 1 架构测试：9/9
- 阶段 2 TVBox HTTP 测试：21 项断言
- 阶段 3 JavaScript Spider 测试：当前 30 项断言（含经典脚本、ESM、MJS/CJS 能力识别）
- 阶段 4 Python Spider 测试：23 项断言
- 阶段 5 特殊 Spider 状态测试：8 项断言
- Drpy 适配器测试：22 项断言
- CSP 移植注册表测试：30 项断言
- 阶段 6 订阅导入测试：当前 18 项断言（含远程 JS/MJS/CJS/PY）
- 阶段 7 订阅刷新测试：10 项断言
- 阶段 9 诊断静态检查：11 项 QuickJS、32 项 CPython 用例
- 当前完整测试命令：`node .development-tests/run-source-system-tests.cjs`，12 个测试套件全部通过。
- 已修改 TS/TSX 文件语法转换检查通过；诊断页相对导入文件存在且可解析。

## 当前能力边界

- Drpy：已实现常见独立规则对象的基础兼容子集，不等同于完整 Drpy2 ESM 引擎；外部模块、Cheerio 及加密依赖仍有边界。
- CSP：已建立按 `csp_类名` 注册独立 iOS 移植实现的框架；本项目目前没有自动执行任意 Android CSP JAR/DEX 的通用引擎，也不代表 9280 配置中的各个 CSP 类已经移植。
- JAR/DEX：不能在 iOS 上直接执行，需要逐个提取可移植逻辑后实现 iOS 适配器。
- 历史合并阶段没有修改 Swift/C 原生模块，也没有增加 npm 依赖；本轮 2026-12-16 后续开发已新增 QuickJS 原生模块加载器，详见文末进度记录。

## 安装

在项目根目录执行：

```bash
pnpm install --frozen-lockfile
```

开发服务器：

```bash
pnpm start --clear
```

回归测试：

```bash
node .development-tests/run-source-system-tests.cjs
```


## 2026-12-16：Yingxia 移植声明接入（进行中）

基于用户本轮上传的 `MarcoMovie_副本.zip` 进行修改，并以用户提供的 Yingxia 官方源码核实协议。

已完成：
- 解析订阅顶层 `yingxiaPorts` 字符串映射；类名不带 `csp_` 前缀。
- 记录订阅最终响应 URL，作为相对脚本地址的解析基准。
- SQLite `subscriptions` 增加 `yingxia_ports_json`、`config_origin_url`，旧数据库自动补列。
- 新增、改址编辑、刷新时保存移植声明；刷新失败保留旧声明和源数据。
- `listMovieSources` 通过订阅关联读取移植声明，不重复写入每条影视源记录。
- 新增 `yingxia-port-manifest.ts`，执行 type 3、精确类名、HTTP(S) URL 和 `ext` 脚本排除规则。
- CSP 诊断在找到声明但缺少可执行模块运行器时明确显示待接入，不把“有 URL”误报为“可运行”。

测试：
- 原 10 个影视源测试套件 + 新增 Yingxia manifest 测试 = 11 个测试套件全部通过。
- 针对本次修改的 TypeScript 文件，使用 ES2022 / strict 的定向类型检查通过。
- 全项目 `tsc --noEmit` 未能作为有效验收：本次解压工作区没有 `node_modules`，因此 Expo/React Native 依赖类型缺失，出现大量模块解析错误；不能据此判断项目全局类型检查失败或通过。

未完成且不得误报：
- QuickJS ES Module 模块加载器。
- Yingxia TVBox `prelude.js` 等宿主兼容层。
- 动态移植脚本的 init/home/category/search/detail/play 完整调用。
- 真实 CSP Port 网络源验收。
- iOS 原生编译和真机测试。
- 原始 Android JAR/DEX 不可在当前 iOS runtime 直接执行；当前项目没有 JAR fallback runtime。


## 2026-12-16：QuickJS ES Module 运行器（进行中）

本轮在前述 Yingxia 移植声明接入基础上，继续实现 QuickJS 原生模块执行：
- 新增 HTTP(S) ES Module 入口执行 API；QuickJS-NG 静态模块加载器支持相对 import。
- 新增动态 `import()` 回调，模块 namespace 可通过 `globalThis.__marcoModuleNamespace` 读取。
- 模块请求继承 Spider 默认 Header，并限制模块数量、单文件/总下载体积及执行时间。
- JavaScript Spider 适配器现在可执行默认导出的 ESM Spider；原经典脚本路径不变。
- 新增原生 C smoke test，已真实编译 QuickJS-NG 并通过嵌套静态 import、动态 import、namespace 和 Header 测试。

本轮验证：QuickJS C 语法检查通过；Swift `swiftc -parse` 通过；ESM 原生 smoke test 通过；JavaScript Spider 测试 28 项通过。

仍然不能宣称 Yingxia CSP 已可运行：其 `assets://` 预置模块、TVBox host/prelude 等价实现、Spider init/home/category/search/detail/play 端到端调用以及 fallback/cooldown 语义仍未完成。`assets://` 和裸模块名目前明确拒绝，不能当成已经兼容。原生 iOS Pod 编译及真机测试也尚未执行。


## 2026-12-16：远程 JavaScript 模块扩展

- 远程独立脚本导入现在识别 `.mjs`（强制按 ES Module 执行）和 `.cjs`（经典 CommonJS/全局兼容执行），原 `.js` 自动识别经典脚本或 ESM。
- JavaScript Spider 适配器能力识别同步接受 `.js/.mjs/.cjs`。
- 阶段 3 测试增至 30 项；阶段 6 远程导入测试增至 18 项，覆盖 MJS/CJS 分类。

QuickJS 原生 ES Module smoke test（需要本机 Clang）：

```bash
clang -std=c11 -D_GNU_SOURCE -Imodules/marco-quickjs/ios -Imodules/marco-quickjs/ios/quickjs-ng .development-tests/quickjs-module-loader-smoke.c modules/marco-quickjs/ios/QuickJSRuntime.c modules/marco-quickjs/ios/quickjs-ng/quickjs.c modules/marco-quickjs/ios/quickjs-ng/dtoa.c modules/marco-quickjs/ios/quickjs-ng/libregexp.c modules/marco-quickjs/ios/quickjs-ng/libunicode.c -lm -o quickjs-module-loader-smoke
./quickjs-module-loader-smoke
```
