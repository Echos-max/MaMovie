# MarcoMovie iOS 本地构建说明

> 当前 2026-12-24 的源码基准、修复、实际测试、Windows 准备与剩余限制见 [本轮开发记录](./DEVELOPMENT_STATUS_2026-12-24.md)。下文的旧进度/构建环境描述为历史记录，如有冲突以本轮记录为准。

## 项目版本

- Expo SDK：58.x（当前锁文件为 expo 58.1.3）
- React Native：0.88.2
- `expo-modules-jsi`：58.0.24（通过 pnpm patch 固定 Swift 并发兼容补丁）
- 当前 iOS 构建命令：`pnpm run ios`

## 首次安装

1. 在项目根目录复制 `.env.example` 为 `.env`，填入自己的 TMDB Token / API Key。
2. 安装依赖：

   ```sh
   pnpm install --frozen-lockfile
   ```

3. 确认目标模拟器已经启动：

   ```sh
   xcrun simctl list devices booted
   ```

4. 启动 iOS 开发构建：

   ```sh
   pnpm run ios
   ```

`pnpm run ios` 会先执行 `scripts/patch-expo-modules-jsi.js`，扫描 pnpm 虚拟仓库中所有 `expo-modules-jsi@58.0.24` 安装副本，验证或补上 Swift 6.2 的 `slot` 指针隔离补丁，然后才启动 Expo。请优先使用这个命令，不要绕过脚本直接执行 `expo run:ios`。

## 之前的 JSI 编译错误

错误：`sending 'slot' risks causing data races`，位置为 `JavaScriptObject.swift` 的 `withEncodedValue`。项目内的 `patches/expo-modules-jsi@58.0.24.patch` 保存了修复，`pnpm-workspace.yaml` 和 `pnpm-lock.yaml` 已登记该 patch。构建前脚本是额外的防护，避免实际安装目录未应用 patch 时继续编译旧源码。

如之前已有失败构建缓存，可运行一次：

```sh
pnpm run ios:clean-jsi
pnpm run ios
```

清理命令只移除 ExpoModulesJSI 的 SwiftPM / DerivedData 缓存和 slice hash；不会删除项目源码或 Pods。

## 重要：Xcode 与 SDK 支持范围

Expo 官方 SDK 58 版本表要求 **Xcode 26.4 或更高版本**。你目前的环境是 macOS Sequoia 15.8.2 + Xcode 26.3，因此低于 SDK 58 的官方最低 Xcode 版本。Apple 的 Xcode 26.4 发布说明又要求 macOS Tahoe 26.2 或更高版本。

因此，本项目保留 SDK 58 并提供 Xcode 26.3 的社区兼容补丁，但这不是 Expo 官方支持的工具链组合，也不能保证后续没有其他 Swift 6.2 编译问题。长期稳定方案二选一：

- 将虚拟机升级到 macOS Tahoe 26.2+，再使用 Xcode 26.4+，保留 SDK 58；或
- 保留 macOS Sequoia 15.8.2 + Xcode 26.3，将项目迁移到官方支持 Xcode 26.2+ 的 Expo SDK 55，并同步调整配套依赖。SDK 降级涉及 API 和原生模块迁移，不应仅修改 `package.json` 的 Expo 版本号。

## 日志

Expo / Xcode 构建日志通常写入 `.expo/xcodebuild.log`。发生错误时，请提供该日志中第一条 Swift / Clang error 前后约 30 行。
