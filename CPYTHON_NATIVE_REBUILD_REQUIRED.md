# CPython 原生模块重建要求

## 已定位的问题

当前开发源码中的 `marco-cpython` 接口已经统一为三个参数：

- TypeScript：`evaluate(sessionId, source, timeoutMs)`
- Swift Expo Module：`AsyncFunction("evaluate") { (sessionID: String, source: String, timeoutMs: Int) ... }`
- C Bridge：`mc_python_evaluate(session_id, source, timeout_ms, output, error_message)`

如果运行中的 iOS App 仍加载旧版原生模块（`evaluate(sessionID, source)`，只有两个参数），JavaScript 调用会报：

`Received 3 arguments, but 2 was expected`

这不是 Python 脚本语法或标准库的问题，而是运行中的 iOS 原生 Development Build 与项目源代码版本不一致。

## 必须执行

1. 使用本项目源码重新构建 iOS Development Build，确保重新编译 `modules/marco-cpython/ios/MarcoCPythonModule.swift` 和 `MarcoCPythonBridge.c`。
2. 卸载/替换旧的 MarcoMovie Development Build，安装新构建产物。
3. 重新启动 Expo/Metro 后再运行 CPython 诊断。

仅执行 `pnpm install`、清除 Metro 缓存、Fast Refresh 或重新加载 JS Bundle，都不会更新已经安装在 App 中的 Swift 原生模块。

## 本次诊断脚本修正

- `expectRejected` 现在校验具体异常类型，避免把原生参数数量错误误判为 Python 异常测试通过。
- 5 轮 Session 压力测试每轮都在 `finally` 中销毁临时 Session。
- 最终兜底清理后增加独立的 Session 清理确认。

请先完成 iOS 原生重建，再以 CPython 诊断结果判断 Python 运行时本身是否还有剩余问题。

## 2026-12-19 用户报告：Cannot find native module 'MarcoCPython'

此错误发生在查找 Expo 原生模块阶段，早于 CPython 初始化和脚本执行。
本轮使用已锁定的 Expo Autolinking 真正生成针对 iOS 的 ModulesProvider，确认 MarcoCPython、MarcoQuickJS、MarcoAVPlayer 三个 Pod 对应类均出现在注册表中。本地检查命令：项目根目录执行 `node scripts/verify-native-autolinking.js`，不消耗 EAS 次数。

如果当前 iPhone Development Build 没有包含 CPython，下载本项目源码或刷新 Metro 不能补装原生模块。需要日后重新编译、覆盖安装并运行 CPython 诊断。如果安装包确实由当前源码重新编译但依然找不到模块，应检查该次 Xcode/EAS 的 Pods 链接、生成的 ExpoModulesProvider 以及所安装包的实际版本。没有真机和构建日志，不能确定是哪一种情况。

初见影视的历史 Python 路径目前使用独立 CJYS TypeScript 适配器，不经过 CPython；它能播放不能证明 CPython 已安装。本轮改为检测原生模块是否存在，缺失时不再把通用 Python、QuickJS 源标为已接入可执行，也不会将它们错误回退到初见影视。
