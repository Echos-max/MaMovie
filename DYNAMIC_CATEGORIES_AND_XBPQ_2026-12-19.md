# 2026-12-19 真机反馈修复记录

基准：MarcoMovie-完整源码-2026-12-19-运行时增强版.zip。仅修改影视源适配、运行时可用性诊断及用户明确要求的动态一级分类，不改变其他页面的布局、颜色、字体、圆角、间距、NativeTabs、依赖、锁文件、构建配置；分类区原有样式保留，新增横向滚动以支持较多实际分类。没有启动 EAS 或 iOS 签名/编译。

## CPython 模块缺失

原生包内的 Swift 名称为 MarcoCPython，Expo config 注册类为 MarcoCPythonModule，Pod 名称为 MarcoCPython。使用锁定的 Expo Autolinking resolve 与 generate-modules-provider 针对 iOS 验证，三个本地原生模块均被发现且出现在生成的注册表。新增 Windows/macOS/Linux 均可执行的 `node scripts/verify-native-autolinking.js` 静态核查命令。

应用层统一直接定位本工程 CPython 模块源码，检测原生模块存在性，模块缺失时展示需要新的 Development Build 的确切原因；通用 Python/JS/Drpy 与 Yingxia 动态脚本能力会根据原生模块存在性调整。既有 Development Build 若未编译这些模块，不能使用 Metro 热更新补装。尚未收到用户安装包版本、构建日志，不能确证根因是旧包还是其构建遗漏。初见影视走已有 TypeScript 专用适配，不经过 CPython，仍保留其播放逻辑。

## 一级分类

- 影视源适配器使用源实际返回的 ID、名称、顺序，不再将不同一级分类强行归并到五个固定分类。保留旧 categoryKey 语义别名仅用于既有调用兼容；分类页使用实际 categoryId。
- 使用 TVBox HTTP XML/JSON、JavaScript、Python、Drpy、CSP 移植脚本返回的 class 和 filters。
- 初见影视读取真实首页 MacCMS 类导航地址；Bili 已有适配读取配置主题；豆瓣的已有独立榜单接口只有电影和剧集业务，保留其实际适配的两个入口，不代表通用固定标签。
- 相同分类名称、不同 ID 可以保留，重复 ID 去重；切换源将清空旧分类、筛选、分页，丢弃旧异步结果。无分类的源显示首页目录而非伪造分类。
- 未进行 iPhone 视觉对照或真实网站分类验收。

## XBPQ 独立适配

新增 csp_XBPQ 基础 JSON 规则解释器，不依赖 QuickJS、CPython 或 JAR：
- 内联 ext 对象、JSON 字符串、HTTP(S) 远程 JSON 地址，解析相对 URL。
- 分类名称和真实 ID，分类url 模板、分页、显式 filters、搜索url。
- 基础 && 区间截取、* 通配、+ 拼接；列表字段、详情简介、多播放线路、直接视频链接、普通未加密 MacCMS player JSON。
- 仅限普通 HTTP(S) URL；不执行 Java/DEX 或复杂 JS，不支持任意规则替换修饰、复杂加密、嗅探、需要外部解析器的地址、POST 搜索等。
- 与用户真实 csp_XBPQ 规则兼容性尚未验证，需要其具体 ext。测试以合成 HTTP fixture 覆盖完整业务且验证错误分支，未将示例站点作为真实可播放来源。

## 为什么映匣能运行更多 CSP

已重新核对用户提供的 tvbox-silicon-main 中 Docs/on-device-runtime-status.md、Docs/DEVELOPMENT.md、Scripts/package-apple-runtime.sh、Runtime/JavaHost 与 Sources/TVCore/EmbeddedJarHost.swift。映匣 iOS 使用 OpenJDK Zero（解释执行、无 JIT）、Java 宿主、DEX 到 JVM 类转换、Android 原生兼容层。不是简单的 JavaScript 移植清单。

当前 Marco Movie 只有 QuickJS/CPython/独立 CSP 端口，没有上述通用 JVM 运行时。参考源码提供运行时构建脚本，但未带 package-apple-runtime.sh 生成的 build/AppleRuntime/iphoneos/lib/libTVAppleRuntime.a 与完整 JDK/JavaHost resources。Linux 当前环境没有 Xcode / iOS SDK，无法构建、链接或验证这种 Apple ARM64 运行环境。不能凭类名将剩余专有 Guard 源宣称可执行。本次没有引入未验证的 JVM 原生桥，也没有绕过插件保护机制。通用 CSP 兼容需另行完成真实 JVM 构建与桥接、资源打包、隔离、内存控制、超时、设备测试；发布也需核对参考项目 GPL 与各依赖许可。未授权 EAS 不会调用。

上轮缓存的 9280 真实配置为 97 条 type 3 CSP，0 条 csp_XBPQ、无 yingxiaPorts。本轮没有重新获取线上配置，因此无法用上轮缓存验证用户本次所述 XBPQ 的真实规则。请提供实际测试订阅 URL 或完整 source JSON 的 api/ext，必要时附配置加载错误日志。

## 验证

16 个常规测试套件；QuickJS-NG C 层及端到端脚本合成测试；TypeScript、ESLint（零警告）、Expo lint、iOS JS Bundle 导出；本地原生模块静态自动链接和 iOS provider 生成均通过。本轮没有 iOS 原生构建、没有 iPhone 真机验证、没有 EAS 消耗。XBPQ 和分类调整为 JS/TS 业务层，可以在符合当前 SDK 的既有开发包上通过 Metro 测试，但缺失 CPython/QuickJS 的旧原生包仍不能运行这些运行时。

