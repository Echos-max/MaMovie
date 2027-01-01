# 2027-01-01 Python Spider 远程依赖加载记录

以 Windows 当前工作区为准，接续 maMovie开发记录最后一次未完成的任务。保留工作区原有未提交修改，未调整 UI、依赖或原生构建配置。

## 实现
- 针对 HTTP(S) Python Spider 的缺失纯 Python 模块，增加会话级 import fallback，支持绝对模块导入、入口脚本包内相对导入和包的 __init__.py；标准库和已安装模块仍优先。
- 入口使用下载后的最终 URL；包重定向后，包内相对导入根据最终 URL 解析。重复请求在会话内缓存，销毁或初始化失败时清理已导入远程模块及 finder。
- 每个依赖最大 2 MiB，每会话总量 8 MiB、48 个成功模块、96 次请求尝试；单次请求超时 5 秒。拒绝嵌入凭据、非 HTTP(S) 地址、不安全的 HTTPS 降级重定向、空白/HTML，以及超限资源。
- 依赖下载只继承 Accept、Accept-Language、User-Agent，不继承片源 Cookie、Authorization 等凭据。

## 文件
- src/services/source-adapters/python-spider-adapter.ts
- .development-tests/phase-4-python-spider.test.cjs

## 验证
- 本地 CPython + HTTP 测试通过：绝对导入、相对嵌套导入、包重定向、重复引用缓存、清理、凭据隔离、无效 URL/HTML、超限和缺失模块。
- 29 个影视源自动化测试套件通过；TypeScript、ESLint src、修改文件 git diff --check 均通过。
- 未执行 EAS、未编译 iOS 原生包、未在 iPhone 14 上验证。未安装 pip 依赖，未支持需认证的依赖、二进制扩展、任意 PyPI 安装或无 __init__.py 的远程命名空间包；不承诺真实片源全量兼容。
