# MarcoMovie 映匣运行时集成与 AI 交接说明

更新日期：2026-12-29

## 目标与边界

本项目是 Expo SDK 58 / React Native 0.88 的 iOS 优先影视应用。当前目标是尽量复用 MarcoMovie 已完成的页面、数据层和适配器体系，并在不修改界面的前提下，把映匣的插件运行方式接入现有系统。

- 不修改 src/app、页面组件、样式和导航。
- 不加入网盘、直播和音乐适配。音乐片源只保留在导入数据中，不作为可播放影视源支持。
- CSP 影视源统一走 MovieSourceAdapter / CspPortAdapter，页面不感知 JVM、DEX、SOC 或下载实现。
- 普通 JAR/DEX、订阅明文、订阅解析和模型转换不重复实现，继续使用项目已有服务。
- 目标链路是：添加 TVBox 订阅后解析 spider 与各 sites，合并下载插件归档，校验 MD5，检查入口类，建立本机可信绑定，首次请求时在嵌入 JVM 中加载 DEX 和 ARM64 Guard，返回影视数据并把播放地址交回现有播放器。

## 当前订阅和适配完成度

上传的真实配置 20261229110135.json 来自 https://9280.kstore.vip/newwex.json，包含 99 个原始站点。当前导入边界保留 84 个，排除 15 个网盘、直播及伪装网盘搜索入口。8 个音乐站点目前仍导入，但没有音乐适配。

85 个导入站点中：

- 17 个由现有内置 CSP 规则完整适配，均经历目录、搜索、详情、播放能力声明检查。
- 9 个具有可用的目录、搜索、详情和播放能力，包括 B 站合集、戏曲、歌曲、影视，独播库、爱看机器人、合马、动漫及儿童源。
- 部分能力源包括豆瓣（无播放）、韩小圈（目录和详情，播放依赖跨源）、红果（无搜索）、B 站教育（关闭搜索）。
- 67 个仍在能力声明层面待实现，其中去掉 8 个音乐后，影视业务范围内仍有约 59 个。现状统计不能替代逐台设备实测。

能力声明的主入口在 src/services/source-adapters/public-csp-ports.ts、csp-port-registry.ts 和 csp-adapter.ts。真实订阅的解析入口在 src/services/subscription-parser.ts，订阅写入、刷新和删除在 src/services/subscriptions.ts。

## jar 与 Guard 的实际作用

上传的 20261228201554spider.jar 包含 classes.dex、assets/wexguard_v7.so、assets/wexguard_v8.so 和 assets/wexshinidie.guard。它不是普通影视规则文件，而是 CatVod Spider 和 Android ARM64 本地保护代码的组合。

classes.dex 提供 Spider 类和网络、解析、详情及播放逻辑。Guard 库用于校验执行环境、保护参数或生成后续请求所需数据。仅在电脑上解密订阅不能得到一台 iPhone 可执行的结果。需要兼容 Android API 的 Java 宿主，还需要以解释方式执行 ARM64 ELF，因为 iOS 禁止动态代码生成，也不能直接 dlopen Android .so。

映匣采用的组合是：

1. OpenJDK Zero 作为不生成机器码的嵌入 JVM。
2. DEX 按需转换成 JVM 类，转换结果以归档 SHA-256 和宿主版本缓存。
3. Java 兼容层提供 android.*、com.github.catvod.*、网络、文件、SQL、Cookie 等宿主接口。
4. Unicorn 使用 QEMU TCI 解释器执行 ARM64，unidbg 提供 Android ELF 加载、符号和 JNI 映射。
5. Spider 与 Guard 在共享归档的运行实例中隔离加载，按请求超时和内存预算释放。

## 本次已落地的实现

### 订阅自动准备

src/services/source-adapters/csp-jvm-plugins.ts 新增插件准备队列、自动检查和延迟初始化。src/services/subscriptions.ts 在新增、刷新、替换地址或替换本地配置成功后启动后台准备。准备失败不会破坏已经写入的订阅，首次打开源时会再次尝试并返回具体错误。

同一归档及 MD5 在一次准备中只调用一次 inspectPlugin。原生层下载和读取不超过 16 MB 的文件，核对声明 MD5、计算 SHA-256、只读检查入口类，并把可信记录绑定到订阅 ID、源 ID、站点 key、类名、地址、校验值和扩展配置。只知道 JAR 地址不能执行它，配置或绑定改变后需要重新检查。审计入口仍是 MarcoJVMModule.inspectPlugin、enableTrustedPlugin、invokeTrustedPlugin。

csp-jvm-port.ts 对具备原生检查和启用能力的远程插件声明为“准备后可支持”。首次目录、搜索、详情或播放调用会等待准备完成，之后使用持久化的可信归档，因此页面无需增加按钮或状态组件。

同时移除了旧检查器对 .so 的无条件拒绝。包含 classes.dex 和 Guard 库的包仍会被识别，.so 不会在 iOS 中被直接加载。

### 映匣兼容原生运行时

scripts/jvm-probe/native/ios/MarcoJVMModule.swift 已改为通过 TVAppleRuntimeRequest 调用映匣的单一 JVM 入口。请求会传入归档路径、类名、扩展值、源绑定、转换缓存、运行缓存、会话目录和操作参数。目录、搜索、详情、播放分别转换为宿主协议中的首页、t/pg、wd/pg、ids 和 flag/play。搜索、播放和其他请求使用独立超时。

检查操作通过 {"command":"inspect","jar":"..."} 进入只读检查器，不创建 Spider，也不触发 Guard。原 MarcoPluginInspector 已公开检查入口；构建脚本把它加入映匣 JavaHost，并在 AppleBootstrap 分发前截获该命令。

绑定新增可选 subscriptionOrigin，用于让依赖当前订阅地址的 Spider 通过兼容数据库读取真实地址。旧的本机绑定缺少该字段时会因绑定内容变化重新准备。

scripts/jvm-probe/build-yingxia-apple-module.sh 固定到提交 5a0a044fcc0fd1ab618978a0d1b8aa06907caaf5，在 Apple Silicon 上取得完整映匣源码，构建 JavaHost、OpenJDK Zero、Unicorn TCI、unidbg、静态 JNI 和资源，再组装成 Expo 原生模块。最终模块包含 libMarcoJVM.a、MarcoJVMHome.bundle/JavaHost/host.jar 和 MarcoJVMHome.bundle/lib/lib/modules。

MarcoJVM.podspec 只编译 Swift 桥接，链接合并后的静态库，并保留 -force_load、-Wl,-export_dynamic、C++、zlib、iconv、Security 和 CoreGraphics 链接设置。应用配置脚本把运行资源复制到应用 lib/ 目录，与映匣资源根的布局一致。

package.json 和 pnpm-lock.yaml 已登记本地 marco-jvm 模块。源代码树中的模块占位包不启用 Apple 原生目标，普通 Windows 安装仍可执行。创建 development-jvm 构建时，预安装脚本会用真正的原生模块替换占位包。

## 文件清单

本次集成直接相关：

- src/services/source-adapters/csp-jvm-plugins.ts：自动准备、串行队列、准备状态与可信绑定。
- src/services/source-adapters/csp-jvm-port.ts：首次调用等待准备、能力预测。
- src/services/subscriptions.ts：新增、刷新和替换后的后台准备。
- scripts/jvm-probe/CspPluginInspector.java：只读 DEX/JAR 检查及宿主命令入口，允许归档带 .so。
- scripts/jvm-probe/native/ios/MarcoJVMModule.swift：映匣 JVM 请求和响应映射。
- scripts/jvm-probe/native/ios/MarcoPluginStore.swift：订阅地址绑定字段。
- scripts/jvm-probe/native/ios/MarcoJVM.podspec：单一静态库和系统依赖。
- scripts/jvm-probe/build-yingxia-apple-module.sh：固定版本构建与 Expo 模块组装。
- scripts/jvm-probe/install-java-home.sh：复制完整 JavaHost 与 JVM 资源。
- scripts/prepare-jvm-eas.js、app.config.js、eas.json：预安装、资源复制和 iOS 构建配置。
- .development-tests/phase-5-csp-jvm.test.cjs：同一归档只检查一次、后台准备和首次调用自动准备的测试。

以前已经完成但继续生效的文件：subscription-parser.ts、source-capabilities.ts、source-adapter-runtime.ts、source-adapters.ts、csp-adapter.ts、csp-archive.ts、公共源端口及 QuickJS、CPython 模块。

## 构建与验证

Windows 环境没有 Xcode、Apple Silicon clang 或 Objective-C 运行时，无法编译并链接 iOS 静态 JVM。Windows 侧已完成的行为验证是：

- phase-5-csp-jvm.test.cjs 通过，包括显式检查、同归档合并准备、首次操作自动准备和后续可信调用。
- phase-6-import.test.cjs 与 public-ports.test.cjs 通过。
- pnpm exec tsc --noEmit 通过。
- 受影响 TypeScript 文件的 ESLint 通过。
- prepare-jvm-eas.js 和 app.config.js 通过 Node 语法检查。

完整源码测试脚本仍会因 Windows 没有宿主 Python 在早期环境检查阶段停止，这与本次 JVM 改动无关。

在 Apple Silicon Mac 上需要 Xcode、JDK 19 或更高版本、Maven、CMake、autoconf、git 和 Python 3。准备设备模块：

    export MARCO_JVM_SMOKE=1
    node scripts/prepare-jvm-eas.js
    pnpm install
    npx expo prebuild --platform ios

模拟器需要同时设置 MARCO_JVM_TARGET=simulator 后再执行相同命令。EAS 已提供 development-jvm 和 development-jvm-simulator 两个 profile：

    npx eas-cli@latest build --profile development-jvm --platform ios
    npx eas-cli@latest build --profile development-jvm-simulator --platform ios

设备构建首次会下载并编译 OpenJDK、Unicorn 和多个绑定库，耗时长且需要较大磁盘。modules/marco-jvm/ios/vendor/ 是生成目录，不应作为源码手工修补。

### 2026-12-29 云端构建尝试记录

原始项目归档约 100 MB，Windows 上传停在进度末尾且未创建构建记录。提交 e33ee56 新增 `.easignore`，仅从云端设备构建副本排除开发测试产物、Python 的模拟器二进制以及未被 xcframework 切片使用的根目录标准库副本，本地源码和模拟器文件完整保留。精简归档为 55.9 MB，随后在 8 分 01 秒内上传成功。

EAS 在上传后、创建任务前拒绝了本次构建：账户 `guinn` 的免费套餐本月 iOS 构建额度已用完，提示将在 2027-01-01（UTC）重置。因此本次没有新的 build ID、IPA、云端编译日志或真机安装包；已有 2026-12-27 的两个 development-jvm 成品属于旧提交，不能作为本次映匣集成成功的证据。下一步需要在额度恢复后重新运行相同命令，或使用具有可用额度的 Expo 账户。若在 Apple Silicon Mac 上构建，则可绕过 EAS 云端额度。

实机验收顺序应为：使用真实订阅添加源，确认归档下载和 MD5 通过；查看 MarcoJVMModule.inspectPlugin 是否识别 com.github.catvod.spider.WexAppV7Guard 等入口；打开目标源触发首次转换；分别验证目录、搜索、详情和播放；杀进程后确认转换缓存与信任绑定仍可用。首次转换可能很慢，冷启动不能以 1 秒作为验收标准。

## 尚未完成或尚未证实的部分

本次没有在 Apple Silicon 上实际完成链接，也没有把上传的 wexguard_v8.so 跑过一遍。因此当前状态是“源码链路已接入、TS 行为已验证、Apple 原生构建与实机 Guard 兼容待验证”，不能宣称真实订阅的全部源已经可播放。

映匣公开说明证实 FishGuard、ftyguard 等 Guard 通过 ARM64 解释执行，也给出了容量、首次转换和真机数据。上传的 Guard 文件名符合通用扫描和 ELF 规则，但映匣源码中没有专门提到 wexguard 或 wexshinidie。通用兼容路径可能工作，仍可能遇到特定 JNI、签名参数、线程、系统调用或反调试检查。

JavaHost 只模拟所需 Android 能力。依赖完整 Android UI、未覆盖的 JNI、独立 Go 进程、网盘登录或特殊原生库的 Spider 仍可能失败。韩小圈播放的跨源回退、豆瓣无播放、红果无搜索和 B 站教育关闭搜索属于现有适配策略，不能算作天然补齐。

MarcoPluginStore 先把自动选中的归档保存为绑定。当前没有对应的源列表状态文案，因为不能改 UI；失败会在打开源时以原错误通道显示。后台准备和前台刷新若并发，会按队列与绑定校验串行处理。

## 许可与来源

本项目根目录是 MIT 模板许可。映匣是 GPL-3.0，本次构建脚本从固定提交取得其 AppleRuntime、JavaHost 和构建配方，并在生成模块中复制其许可与第三方声明。若发布包含该运行时的应用，需要处理 GPL 对应的源代码、构建方式和分发义务，不能只保留根目录 MIT 文件。若未来选择更宽松实现，可替换构建后端，同时保持 MarcoJVM 的 TypeScript 接口不变。

参考链接：

- MarcoMovie：https://github.com/Pilipala9919/MarcoMovie
- 映匣：https://github.com/jo32/tvbox-silicon
- 真实测试订阅：https://9280.kstore.vip/newwex.json

## 建议的下一步

1. 在 Mac 上用设备 profile 构建一次，保留 embedded-jvm.log、链接报告和实际生成的运行资源清单。
2. 用上传的真实配置选择 WexAppV7Guard 执行目录冷启动，再测搜索、详情和播放，记录首次转换秒数、RSS、Guard 错误和缓存命中后的耗时。
3. 若特定 Guard 失败，先收集失败 ELF 的导入符号、JNI 调用和回溯，再扩展示范宿主；不要直接放宽 .so 直接加载或签名校验。
4. 确定是否从订阅中隐藏 8 个音乐源，并为剩余影视、动漫、儿童、体育类源逐项补充非 UI 的规则或运行时能力。
5. 给自动准备增加持久化诊断记录，记录归档摘要、入口类、阶段、耗时和脱敏错误，供后续页面或测试读取。
