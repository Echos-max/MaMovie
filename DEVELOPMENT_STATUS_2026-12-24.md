# Marco Movie — 2026-12-24 运行时兼容与开发构建准备

## 基准、约束及版本

唯一修改基准为上次完整交付的 `MarcoMovie-完整源码-2026-12-19-动态分类与片源修复版.zip`。保留已实现的动态一级分类、XBPQ 基础端口、TVBox HTTP、订阅、原生播放器、观看记录及原有页面。参考项目仍为用户上传的 tvbox-silicon 与 MarcoMovie 两个原始源码包。本轮没有用参考项目覆盖用户工程，也未请求/执行第三方真实媒体。

用户电脑为 Windows，设备为 iPhone 14。用户在 Windows 端曾尝试更新 Expo 配套依赖，但这些更新后的本地完整 package.json、pnpm-lock 和源码未同步至本工作区。本交付继续使用上次实际源码基准的锁定依赖；没有主动升级/降级依赖。执行本地 pnpm 命令时当前工具版本曾自动重算传递依赖的 peer resolution；交付前已从基准 ZIP 字节级恢复原 pnpm-lock.yaml，并核对 package.json 中 dependencies/devDependencies 与基准一致。早期检查与 iOS 导出使用基准已安装依赖；后续 lint/typecheck、配置检查在本地环境中复验。未做一份全新的冻结依赖安装验收。若用户本地已有更新后的 package.json 和 pnpm-lock，应作为一对保留并重新验收，不要混用两份锁文件。保留 expo-modules-jsi@58.0.24 patch。本轮不启动 EAS、不编译 IPA、不修改 App/NativeTabs 配置、页面、组件、样式、素材或导航。没有新增直播、网盘、下载、字幕/音轨选择、独立收藏页面。

## 这次实际修改

| 能力 | 本轮修改与结果 | 剩余限制 |
| --- | --- | --- |
| QuickJS | 修复带查询参数/片段的模块入口相对导入（忽略查询参数里的斜线）、根路径入口、协议相对 URL 和末尾斜线处理；真实 C 测试增加对应断言。 | 需重新编译原生包；没有 iOS SDK，未验证 Swift 与 Apple 原生链接。不是完整浏览器/Node。依赖自身重定向后的相对导入尚不保证。 |
| JS Spider / TVBox 宿主 / 内置模块 | JS、Python、Drpy 共享入口脚本下载校验；BOM、HTTP 错误、误返回 HTML、空脚本、超时、真实 UTF-8 字节数及最终脚本 URL 校验。已有内置模块完整保留。 | React Native 的 response.text() 可能先缓冲整个响应，Content-Length 缺失时不是流式硬限制。宿主接口和内置库仍非完整映匣实现。 |
| Drpy | 删除阻止 cheerio ES Module 的旧检查（之前已经存在内置模块）；使用实际重定向 URL 执行 engine/ext；支持紧凑的 import/export 写法；引擎文件上限和原生一致。真实 QuickJS 测试执行 cheerio CSS 选取。 | 仍是常见规则兼容子集；并非 drpy-node 全功能、所有引擎版本或所有规则。 |
| Python Spider | 缓存已下载脚本及最终 URL；串行执行阶段包括脚本下载；继承 base.spider 的 getCache/setCache/delCache 数据可在同源操作的 Session 之间复原。64 个键、64 KiB JSON 上限，24 源 LRU 上限，失败不提交新缓存。 | 仅当前进程内的 JSON 兼容缓存，并非 SQLite、跨重启持久化，也不保证任意 Spider 实例状态或 Cookie 跨 Session。其他 Python 包与 iOS CPython 3.15 真机待验证。 |
| Yingxia CSP 动态移植脚本 | 缺少 QuickJS 时，若同一 CSP 有已声明支持的独立适配（如基础 XBPQ），在执行前选择独立实现；保留无可用实现的 pending；绝对端口 URL 不依赖订阅基准，拒绝带账号密码的端口 URL。 | 有 QuickJS 时仍使用远程端口；已使用远程端口产生的分类/影片/剧集 ID 不在请求中途自动切换为另一适配，避免数据错配。没有通用 Android JAR/DEX 回退。 |
| 片源隔离 | SourceCache 使用 DB ID、订阅 ID、siteKey、API、配置、订阅 URL/更新时间作为键，读取更新 LRU 顺序。 | 缓存是有界进程内对象，历史数据淘汰遵守容量设置。 |
| CSP 独立适配 | 已有 XBPQ、配置型 HTTP 和公共端口保留；加入旧安装包缺少 QuickJS 时的选择测试。 | 未新增未知 Guard 类的虚构实现，未移植完整 JavaHost/JVM。 |
| 构建准备 | 根目录旧 npm 锁改名为 package-lock.json.legacy.bak（保留原字节）；pnpm-lock 与依赖声明不变。lint 改用 eslint src，tsconfig 排除独立旧实验工程与备份目录。原生预检增加 Python ARM64 Mach-O 文件头、标准库、SSL 扩展、模拟器库和构建工具输入检查。 | 未进行真实 CocoaPods 链接、Xcode 编译、EAS 签名、真机安装。用户本地 Expo Doctor 的依赖推荐版本问题需在实际本地版本上重查，不宣称已修复。 |

## 实际验证

- 17 个 .development-tests/run-source-system-tests.cjs 套件全部通过（含已有真实 SQLite 测试、播放器事件模拟、订阅、动态分类、XBPQ、JS/Python/Drpy 兼容及新增脚本下载测试）。
- 真实 QuickJS-NG 本地 C 编译，静态、动态及相对导入、运行时 namespace 和 Header、Yingxia 端口、Drpy ESM/Cheerio / classic 全链路 fixture 测试通过。
- 真实 CPython C 桥接在本地 Linux CPython 3.12.16 测试通过（初始化、两个 Session、隔离、异常、超时、超时后恢复、stderr、销毁）。不是 iOS CPython 3.15.2 的原生测试。
- 全项目 TypeScript 无错误；ESLint 检查 src、modules、scripts、.development-tests 通过。
- Expo iOS autolinking resolve 与生成 ModulesProvider 确认三类原生 Module 各注册一次；Python device framework 的 Mach-O ARM64 文件头与标准库相关构建输入存在。
- Expo config --type public 和 iOS JavaScript/Hermes Bundle 导出通过。
- 未重新请求在线 TVBox 配置，未下载影片，未使用 EAS 次数，未在 iPhone 上运行。不能把合成 fixture 结果等价为线上源的实际可播放率。

## 构建与真机前核验（Windows）

本包为完整源码、非 IPA。请解压到新目录（不要覆盖你当前已调整的项目），在项目根目录使用 pnpm。旧 npm 锁保留为 .bak，根目录只有 pnpm-lock.yaml 是活跃锁文件。归档不包含 node_modules 或本地生成的 .expo 缓存/设备记录；Expo 会按需重新生成。

```powershell
pnpm install --frozen-lockfile
pnpm exec tsc --noEmit
pnpm run lint
pnpm run test:source-system
pnpm run verify:native-autolinking
pnpm exec expo config --type public
```

检查用户当前本地版本时先备份；不要为了消除提示而删除 pnpm 锁、Expo JSI patch 或执行 npm audit fix。不要确认未知生命周期脚本。原生预检不证明 iPhone 中的 App 已包含对应 Module。QuickJS C 有变化，需要重新构建 Development Build 才能运行新代码；旧的 Dev Client 热更新不会改变原生模块。用户未明确授权启动 EAS 构建，本轮未执行。

## 与映匣的差距及下一步

映匣完整的 on-device Android Java Spider 兼容使用 OpenJDK Zero、DEX 转 JVM Class、JavaHost 和 Android 宿主层；现有 Marco 工程没有这些组件或经过验证的 Apple arm64 运行时二进制。参考 ZIP 内提供脚本和源码但欠缺完整 Apple Runtime 构建产物。不能声称仅靠 QuickJS、CPython 支持所有 csp_ 源。需要在有 iOS SDK 的构建环境准备和验证完整 JVM、JavaHost、DEX 转换及桥接，避免将未经实测的 Guard 类标为已支持，并审核 GPL-3.0 和各依赖许可。不能将实时配置数量、fixture 结果换算成真实兼容百分比。

后续真机顺序：先确认 CPython 与 QuickJS 两个 Module 确实可加载并运行现有诊断，再选择合法可测试的 HTTP、JS/ESM、Drpy、Python、XBPQ 和明确声明的 Yingxia port，每种分别验证分类、分页、搜索、详情、播放和进度恢复。如果实测仍出现未支持的 CSP 类，应提供具体源配置 api/ext 或相关错误日志，定位相应适配，而不是用旧开发包结果推断新源码。

注意：远程 Spider 在应用内执行，只应从可信来源导入代码；本项目不是运行任意不可信代码的安全沙箱。
