# 2027-01-01 iOS development-jvm 构建验收

- Windows EAS CLI 28.5.0 实际归档检查发现：直接从 Git checkout 复制时，有些 `.easignore` 目录规则没有排除本地备份、展开的 Python 框架等内容。
- 新增 `scripts/stage-eas-build.js`，将必要的构建源文件按 POSIX 路径匹配规则复制到独立临时目录，保留原项目及未提交改动；只在暂存目录创建本地 `node_modules` junction 用于 Expo 配置解析。
- 通过 `EAS_NO_VCS=1` 和 `EAS_PROJECT_ROOT` 指向该暂存目录运行 `eas build:inspect -p ios -e development-jvm -s archive -o ...`。核实归档未包含 `.git`、`.env`、旧备份、测试目录、`node_modules`、重复 Python framework，完整 Python 固定版本压缩包、JVM placeholder、pnpm 锁文件及 preinstall 脚本都存在。
- 清洁暂存 324 文件、91.4 MiB；Windows 静态验证通过。本地原项目 UI 未调整。

## iPhone 14 真机验收（安装新版后）
1. 启动并查看原生运行时状态；确认 QuickJS、CPython、JVM/Guard、Node、AVPlayer 均按实际运行结果显示，不将静态链接当作真机成功。
2. 导入有权使用的测试订阅，按 HTTP、JavaScript、Drpy、Python、CSP/XBPQ、JVM、CatPaw 来源分别测试分类、搜索、详情与播放。
3. 确认首页动态分类、切换来源及搜索取消无串源；返回、重进、历史进度正确。
4. 用合法测试流验收 HLS/MP4 播放、暂停、进度、切换清晰度、全屏、字幕、后台恢复、网络中断。
5. 对照每次失败的来源类型、阶段、错误（敏感 URL/token 隐去）和操作复现步骤逐项修复。

## Windows 后续构建方式

1. 在项目根目录运行 `node scripts/stage-eas-build.js`，记录命令输出的临时路径。
2. 进入该路径，设置 `$env:EAS_NO_VCS = '1'`、`$env:EAS_PROJECT_ROOT = (Get-Location).Path`。
3. 先使用 `eas build:inspect -p ios -e development-jvm -s archive -o <新的临时目录>` 检查实际归档，不要覆盖原项目。
4. 确认额度与签名后再执行 `eas build -p ios -e development-jvm --non-interactive --freeze-credentials --no-wait`。
5. 仅当 Expo 返回新构建 ID 时视为提交成功。网络上传失败时，先查询 `eas build:list`，避免重复提交消耗额度。

## 18:37 EAS 上传与 fingerprint 修复

- 第二次完整 84.9 MB 上传耗时 40m56s，之后 EAS CLI 28.5.0 指纹扫描把 Windows 暂存目录与绝对 pnpm junction 路径错误拼接，未创建云构建。该开发包未配置 fingerprint runtimeVersion，因此按 CLI 的明确提示，仅本次命令设置 `EAS_SKIP_AUTO_FINGERPRINT=1`；不关闭代码签名/完整性验证，也不改变应用运行逻辑。
- 已核对 Python 官方发布页的 3.15.2 iOS XCFramework 82.2 MiB 文件长度 86,187,886 和 SHA256 0f9fc7f61ceb8278a69fc7ec6089aad81789a96fa42f31cfe6d2f5f860d20a62，与本地归档完全一致。`node scripts/stage-eas-build.js --remote-cpython` 可省去本地上传该大文件，EAS iOS pre-install 缺失时才从指定 HTTPS 官方 URL 拉取，校验长度及 SHA256 后才原子写入并解压。普通本地打包模式仍保留原 tarball，不删除本地文件。
- 新暂存包 323 文件、9.2 MiB；实际 EAS archive inspect 验证必要文件及排除规则通过，Expo public config 确认 iOS 17.0、正确 Bundle ID、未设置 fingerprint runtimeVersion。无效下载模拟被拒绝；同一份官方归档模拟下载、哈希和内容目录验证通过。Windows tar 无法解压其中的 Unix symlink，Mac 云端实际解压仍需验证。

## 18:41–18:59 两次 EAS 云端预安装验证与修复

- 25e2eb69-86ea-4c9d-96b8-b8f45cb51c61：CPython 官方下载/校验/解压、MPV 预安装均成功；JVM shell 被 Windows CRLF 破坏（pipefail\r）。已恢复 3 个 shell 脚本及 upstream patch 为 LF、新增 .gitattributes，暂存脚本强制构建文本 LF。实际归档 10 个构建文件 LF、8 个 shell 语法检查通过。
- 39098e49-8789-4af7-aa02-189d386f2620：LF 修复已通过，成功克隆固定 JVM 上游，Maven 缺失阻断。新增 pinned Maven 3.9.9 官方 Maven Central SHA512 校验及自动安装；实际归档下载、校验和解包成功。已核对上游 JavaHost POM release 17、OpenJDK mobile 独立 pinned Boot JDK 26，云端显式检查 JDK tools、CMake、GNU Make >=4、Autoconf、pkg-config、Xcode SDK、Python、curl、git、tar、unzip。缺失的 Homebrew 工具仅在云端补齐；项目本地 UI 未修改。小包归档和 Bash/Node 语法均复核成功，但 Mac 真实编译仍待验证。
- 失败均发生在预安装阶段，最后检查的 EAS 免费用量仍 0/15。用户 18:59 授权免费额度内最多再提交 3 次，成功或不可解决阻塞时停止。

## 19:17 构建成功（本轮授权第 1/3 次）

EAS development-jvm iPhone 真机内部开发构建状态 FINISHED。Mac worker 成功完成 CPython 官方归档校验、MPV/JVM 工具链预装、OpenJDK iOS Zero 静态库及宿主 JDK、JVM 原生模块打包与目标校验、CocoaPods、Xcode 编译链接及签名导出 IPA。本轮没有再提交第 2/3 次重试。云构建成功不等同于真机运行及所有片源兼容成功；iPhone 14 仍需按本文前述清单验收。
