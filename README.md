# 边贝边记

本地运行的英语单词学习应用，支持单词录入、联网查词、分阶段学习、复习日程和 JSON 备份迁移。

## 启动

需要已安装 Node.js，无需安装依赖。

Windows 下双击 `启动.cmd`，或在项目目录运行：

```sh
node server.cjs --open
```

浏览器访问 <http://localhost:18120/>，使用期间保持服务运行。

学习数据保存在浏览器中。请继续使用相同浏览器、地址和端口，并通过应用的「我的 → 导出备份」保存学习数据；Git 仓库不会自动备份浏览器内的学习进度。

详细操作和迁移说明见 [打开与迁移说明.txt](打开与迁移说明.txt)。

## 目录

- `app.js`、`engine.js`、`server.cjs`：应用、学习引擎与本地服务。
- `assets/`：本地静态资源。
- `tests/`：现有测试与夹具。
- `原始源码/`：原始源码存档。
- `evidence/`、`evidence-round2/`：已有验收资料。

## 测试

```sh
node --test tests/engine.test.cjs tests/round2.test.cjs tests/server-lookup.test.cjs tests/lookup-browser.test.cjs
```

浏览器测试需要本机安装 Chrome 或 Edge。
