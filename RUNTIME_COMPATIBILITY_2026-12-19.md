# Marco Movie · 影视源运行时完善记录（2026-12-19）

本轮基准为上一轮完整交付的 MarcoMovie-完整源码-2026-12-19.zip，保留其 12 月 16 日基准升级内容。没有调整 UI、导航、依赖版本、锁文件、Expo 配置或播放器页面；没有开发网盘、直播、下载等排除功能。未调用 EAS。

## 八项功能的具体变化

| 模块 | 新增与已测试范围 | 仍有边界 |
|---|---|---|
| QuickJS 原生运行环境 | 原生模块表、静态/动态/相对导入、定时器 Promise 执行、随机字节、统一 HTTP 超时上限、二进制请求/响应及 GB18030 解码的 Swift 实现 | C 层已运行测试；Swift、CocoaPods、iOS 真机待测试。不是完整浏览器/Node；没有任意 npm、WebSocket 或长时间后台计时器 |
| JavaScript Spider | TVBox factory 初始化、经典 JS/ESM/CJS、同源排队、源配置缓存隔离、ENV、Buffer、URL、TextEncoder/Decoder、分类回退 | local/ENV 为有界进程内缓存；不是完整 Node 或 WHATWG URL；跨会话 Cookie 持久化未实现 |
| 映匣 TVBox 宿主接口 | req/http/fetch、二进制 buffer 模式的 Swift 数据路径、HTML CSS 选择、gzip/ungzip、哈希/HMAC/AES、随机字节 | crypto 的哈希/HMAC/AES 为 QuickJS 内的 CryptoJS，非 iOS 原生加速；不含 proof-of-work、raw RSA、完整命名 Cookie jar、重定向策略、代理端口；简繁转换仅保持原文，未接转换词库 |
| 映匣内置 JavaScript 模块 | 从提供的参考源码接入 cat、cheerio、crypto-js、pako、gbk、jsencrypt、similarity、模板；内置路径与多个裸模块别名。保留源码和生成脚本 | node-rsa 在参考包中仅为不可用注释，未伪造。未实现所有 Node 包或浏览器 API。详见模块资产 NOTICE |
| Yingxia CSP 动态移植脚本 | 原生加载真实模块、__jsEvalReturn、init、首页、分类/筛选、分页、搜索、详情、播放、按源隔离；修复 mjs/cjs ext 排除和配置变更缓存失效 | 需要订阅声明的实际脚本；没有 Android JAR 回退。不能保证未提供脚本的 Guard 类 |
| Drpy | 真实 Cheerio CSS 选择、五段式列表字段、class_parse、hostJs、函数与 js: 规则、推荐、筛选、lazy、模板模块 | 不是完整 drpy-node 实现，复杂 JSON/Jinja 模板、全局变量约定和特定引擎版本需逐条测试 |
| Python Spider | py_ + ext 相对路径、requests 子模块和异常、会话域/路径/Cookie 安全属性、响应字符集、会话复原 | 兼容层并非第三方 requests 全包。Cookie jar 不是完整 RFC 实现，未覆盖 lxml/bs4 等包；原生解释器待真机验证。远程 Python 脚本在应用进程内运行，只应加载可信脚本 |
| CSP 独立适配 | 保留注册表、豆瓣和 Bili 适配；新增明确声明标准 TVBox HTTP 接口的 DIY VOD 端口，支持 JSON/XML 的目录/详情/播放/搜索 | DIY 只支持本文约定的显式 ext，既有 Guard 配置不能自动变成该接口；未移植的 Android 专有类仍显示 pending |

DIY CSP 新增的**显式**配置示例（仅示意端点，非真实网络地址）：
```json
{"key":"diy","name":"我的点播","type":3,"api":"csp_DiyVodGuard","ext":{"protocol":"tvbox","type":1,"api":"https://example.test/provide/vod"}}
```
type 0 为 XML，type 1 为 JSON。缺少明确端点或协议时不宣称支持。

## 9280 配置的边界

沿用上一轮保存的实测配置：97 条均为 CSP type 3；原有规则过滤 2 条，入库 95 条，其中 2 条豆瓣、8 条 Bili 有明确适配，剩余 85 条没有可运行的类实现（其中包括超出项目范围的业务）。这次没有重新下载或测量网络，不能把历史结果视为本轮在线验收。该配置没有 yingxiaPorts，也没有为 DIY Guard 提供本轮支持的显式 HTTP 端点。未执行其 JAR/DEX 或尝试绕过验证。未来需要提供独立 Spider 源码/合法可用接口文档/实际移植清单，再逐类开发与测试。

## 许可与编译

参考项目 tvbox-silicon 随包 GPL-3.0 许可已保留到 modules/marco-quickjs/ios/script-assets/，各资产原有注释也保留。单独的库可能具有不同许可；合并应用发布前必须审查许可义务，不能将整包简单视为 MIT。生成头文件可通过 python3 scripts/generate-quickjs-assets.py 重建。

C/Swift 原生模块已有改动，旧 iOS Development Build 的热更新不能载入它们。需要在有 Xcode 的设备环境重建并验收，不使用未经授权的 EAS。Linux 本地 C 测试与 Expo iOS JavaScript 导出不能替代 iOS 编译与真机测试。

## 回归

详见 .development-tests。常规 15 个套件、原生 C11 测试、TypeScript、ESLint、Expo lint/Metro iOS 导出。原生 C harness 使用模拟 HTTP，请勿将测试视频 URL 当作真实可播源。 
