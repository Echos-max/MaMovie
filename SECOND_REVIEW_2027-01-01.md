# MarcoMovie 第二轮功能复核与完善（2027-01-01）

基于用户 Windows 最新工作区，在 P0/P1/P2 修复后继续开发。未重置原有未提交改动、未修改 UI、未运行 EAS。

## 新发现与修复
- QuickJS/Drpy 远程 CommonJS：原来只能直接请求给定路径。新增省略扩展名 .js/.cjs/.json、目录 index、package.json main/exports require 入口、require.resolve 返回实际重定向地址；同会话缓存、循环依赖安全清理。只在 404/410 时尝试下一个候选，403/传输错误不绕过；96 次请求、48 个模块、单文件 2 MiB / 总 8 MiB。
- 网络与诊断：TVBox HTTP、XBPQ、声明式及旧版 MacCMS、多个独立 CSP 及 Spider 网关补齐取消和截止时间；网络流按 UTF-8 字节/实际响应体限制，避免无 Content-Length 或多字节文本绕过大小上限。公开 Bili 请求按操作隔离未完成请求且取消排队，保留并发限制、冷却和完成结果缓存。
- 缓存：声明式规则的取消不再共享给另一个独立请求；诊断记录版本纳入源启用、搜索开关、网关不含凭据的持久版本号、扩展包版本与 JVM 插件指纹；不把旧版本的成功记录误当成当前片源已验证。源列表版本包含搜索、详情等能力变化。
- 观看记录：无效 NaN 时间不覆盖有效进度；已知时长时限制到实际范围；后续 progress 不含海报/年份时保留原资料；无效的继续观看数量使用默认值。
- 新增/扩充真实 SQLite、HTTP 字节和取消、网关版本、原生 QuickJS 包入口测试。

## 验证
- 29 套影视源自动化测试完整通过。
- Windows 原生 QuickJS C 测试通过（实际本地 HTTP：扩展名、目录、包 exports、require.resolve、缓存、403 不回退；ESM、Drpy 通过）。
- TypeScript、ESLint、git diff --check、verify:build-inputs、verify:native-autolinking 通过。
- 本地 Expo public config 检查：development 16.4；development-jvm / JVM simulator / aether 17.0；Bundle ID 均为 com.guinn.marcomovie。

## 仍不能宣称完成的部分
- 无 Apple SDK/Xcode 和最新 iPhone 安装包，尚不能验证 QuickJS/CPython/JVM/CatPaw 的 iOS 原生编译与注册、Guard 实际执行、所有真实片源、播放器长时间/前后台/不同媒体编码。
- 复杂脚本仍不是完整 Node.js/PyPI/Android API 生态；不能承诺任意 npm 包、二进制 Python 扩展、Android 原生保护插件。当前完善范围是经测试的兼容能力，非绕过保护。
- 原生 JVM/Node/CPython 阻塞操作仍受其原生超时和取消支持约束；本轮发出信号并阻止后续操作，不虚报所有原生线程即时停止。
- 下一步：在用户明确授权后准备新的 development-jvm iOS 开发包，逐源真机验收与修复实际失败案例。
