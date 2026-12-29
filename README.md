# MarcoMovie

> 当前 2026-12-24 的源码基准、修复、实际测试、Windows 准备与剩余限制见 [本轮开发记录](./DEVELOPMENT_STATUS_2026-12-24.md)。下文的旧进度/构建环境描述为历史记录，如有冲突以本轮记录为准。

MarcoMovie 是基于 Expo Router / React Native 的移动端影视客户端项目。页面源码位于 `src/app`，自定义原生模块位于 `modules/`。

## 通用点播导入

在“添加订阅”粘贴 TVBox 订阅地址或标准 TVBox/MacCMS 的 JSON/XML 点播接口地址。标准接口会按返回格式识别，并复用分类、搜索、详情、分集和播放处理。支持的远程 JS/Python Spider 也可以直接导入。

当订阅使用自定义 `csp_` 类名时，可以在该站点的 `ext` 中显式声明标准 HTTP 点播接口。例如 `{"protocol":"tvbox","api":"./provide/vod","type":1}`。相对地址基于订阅最终地址解析。类型 0 对应 XML，1 和 2 对应现有 TVBox JSON 请求格式。受保护的插件仍需要相应的兼容实现。直播列表和显式直播源不参与点播导入。

## iOS CSP JVM 开发版

`development-jvm` 是面向 iOS 17 及以上真机的构建配置。EAS 在安装依赖前编译 OpenJDK Zero，Expo 在预构建时链接生成的 `MarcoJVM`。

将有权使用且信任的 CatVod 插件及 `manifest.json` 放入 `scripts/jvm-probe/bundled-plugins/`。清单是数组，每项包含 `className`（如 `com.github.catvod.spider.Example`）、`archiveUrl`（订阅解析后的归档 URL）、`file`（目录内的 JAR 或 DEX 文件名）。如果订阅声明了 `;md5;` 校验值，清单也要填写同一个 `expectedMd5`。归档和清单随原生开发版一起打包。已有订阅可在 App 内刷新，让顶层 `spider` 地址重新写入影视源记录。

JVM 路径处理普通类 JAR、原始 DEX 和包含 `classes*.dex` 的归档。DEX 通过 dex2jar 转换。Java 宿主提供部分 CatVod 和 Android API，依赖 Android 原生库或其他 Android 框架 API 的 Spider 仍需单独移植。

## 开发环境

请使用 Node.js 22.13 或更高版本、pnpm，以及与当前 Expo SDK 匹配的 Xcode。详细 iOS 环境要求和此项目的 Xcode 26.3 兼容说明见 [`IOS_BUILD_NOTES.md`](./IOS_BUILD_NOTES.md)。

## 安装和运行

```sh
# 复制环境变量模板，并填入自己的 TMDB 凭据
cp .env.example .env

# 安装锁文件中固定的依赖
pnpm install --frozen-lockfile

# 启动当前已开机的 iOS 模拟器并编译安装
pnpm run ios

# 启动 Metro（不做原生编译）
pnpm start
```

`pnpm run ios` 会在原生编译前检查并修复 `expo-modules-jsi@58.0.24` 的 Xcode/Swift 并发兼容补丁。不要用 `npm install` 混装依赖。

## 自定义原生模块

- `modules/marco-avplayer`：AVPlayer 原生播放模块
- `modules/marco-quickjs`：QuickJS 运行时模块
- `modules/marco-cpython`：CPython 运行时模块

## 其他检查

```sh
pnpm exec expo-doctor
pnpm exec tsc --noEmit
pnpm run lint
pnpm run test:source-architecture
pnpm run test:tvbox-http
```

## 影视源系统

当前影视源采用统一的 `MovieSourceAdapter` 契约，适配器能力和运行状态可在设置页的“影视源运行诊断”中查看。

开发范围和兼容边界见 [`SOURCE_SYSTEM_ROADMAP.md`](./SOURCE_SYSTEM_ROADMAP.md)。当前阶段以 TVBox HTTP API、远程经典 JavaScript Spider、远程 Python Spider 为主要适配方向；CSP 和 Android JAR/DEX 插件需要按具体实现移植，不能直接在 iOS 上执行 Android 字节码。
