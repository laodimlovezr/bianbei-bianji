# 边贝边记

Windows 本地英语单词学习客户端，使用 **Rust + Tauri 2 + SQLite**。支持单词录入、内置离线词典优先查词、D1/D2/D3 分阶段学习、到期复习、自由自测、CSV / Anki 词表导出、深色模式、本地学习提醒及 JSON 备份迁移。界面由客户端内嵌 WebView2 渲染，运行 exe 无需 Node.js、浏览器页面或本地 HTTP 服务；学习引擎仍为共享 JavaScript。

## 使用桌面客户端

双击 `边贝边记.exe`，或运行安装程序后从开始菜单打开。需要 Windows 10/11 x64 和 Microsoft Edge WebView2 Runtime；安装程序可下载缺失的 WebView2。

- 学习状态保存在 `%APPDATA%\app.bianbei.bianji\learning.sqlite3`，使用 SQLite 事务写入。
- 单次写入成功后才更新界面；写入失败时保留原状态。
- 保留最近三次数据库副本供故障恢复（最多每 5 分钟归档一份，重置前必定归档）；正常迁移仍建议主动导出 JSON 到其他磁盘。
- 导出使用 Windows 保存对话框（按扩展名切换 JSON / CSV / TSV 过滤器），删除和覆盖使用原生确认框。
- 重复打开程序会激活已有窗口，避免多实例同时修改。
- 查词优先使用内置词本的离线词典（约 1.1 万词条，含中文释义、词性和大部分音标）；词本未收录的词再由 Rust 访问固定词典源，需要网络但无需 API Key。学习状态只存本机，没有云同步。

**从旧网页版迁移：** 在原来使用的浏览器中导出 JSON 备份；在桌面客户端创建本地账号，然后打开「我的 → 恢复备份 / 合并词库」。支持 v3/v4/v5；不会自动读取原浏览器数据。两种运行方式的数据各自独立。

## 编译桌面版

开发环境需要 Node.js 20+、Rust stable MSVC、Visual Studio C++ Build Tools 和 WebView2。

```sh
npm ci
npm run desktop:release
```

发布命令会先构建并运行真实客户端测试，然后复制到 `release/`，核对 SHA-256，并生成 `checksums.json` 和 `交付信息.txt`。文件正在运行导致复制失败时会报错；不会把旧文件标记为交付成功。

输出：

- `release/边贝边记.exe` 和 `release/边贝边记_0.5.0_x64-setup.exe`：可直接使用的发布文件。

- `src-tauri/target/release/bianbei-bianji.exe`：主程序，前端资源内嵌。
- `src-tauri/target/release/bundle/nsis/`：Windows 安装包。

开发运行：`npm run desktop:dev`。准备脚本只复制实际运行资源，不把 `.git`、源码存档和验收资料打进客户端。

## 内置开源词本

0.4.2 起，在首页或「单词」页点击「开源词本」，可预览并导入四级、六级、考研、高考、雅思、托福六套参考词表。每次可新增 20 / 100 / 500 词，重复操作会跳过已收录词；不同词本重叠部分也按单词去重，保留已有词条和学习进度。导入按每关词数自动分关，每日新词额度继续生效。

0.5.0 起，选择词本的首项为「高频核心词（六套词本词频前 2000）」：由六套词本合并后按 ECDICT 词频排序取前 2000 词，不新增外部词源。内置词本同时充当离线词典：录入或导入的词若在词本中，缺少的释义、词性、音标会直接离线补全（无需联网）；词本未收录的词才回退到在线查词。已知释义而缺音频时，直接按词条合成在线发音地址，播放失败时退回系统朗读。

词本随客户端内置，导入和阅读释义无需联网。包含中文、词性及可用音标，共 11,306 个去重词条；349 词缺音标。不包含录音和例句，发音使用系统英语语音，编辑页仍可按需联网补全。

## 词表导出、自由自测与个性化

- **导出词表**：「我的 → 导出词表 CSV / Anki」可导出全部词条。CSV 带 UTF-8 BOM，含单词、释义、音标、例句、词性、本轮目标义项、关卡、重点、阶段、错误次数、待重学、下次复习、录入时间，可用 Excel 打开；Anki TSV 为 单词、释义、音标、例句、词性 五列，可导入 Anki（制表符分隔），也可直接粘贴回「批量导入」。
- **自由自测**：在「单词」页筛选后点「自测」，从当前筛选结果随机抽题，可选 10 / 20 / 50 / 全部，以及英→中自评、中→英默写或混合。错题轮转重来，结果页列出没记住的词。自测只存在于页面内存，不写入词条、到期日、阶段或统计，关闭即清空。
- **深色模式**：「我的 → 学习设置 → 深色模式」手动切换并保存在本机（`bianbei.theme`），默认保持浅色。
- **学习提醒**：「我的 → 学习设置 → 学习提醒」可设置每日时间。到点后若当天还有到期/待重学词、可开始的阶段任务或保存中的练习，且当前不在练习或自测页面，桌面版会弹出本机提醒窗口（确认后跳到首页），浏览器版显示页面提示；每天最多一次，仅在应用保持打开时生效，不联网、不发送系统通知。

来源为 [ECDICT](https://github.com/skywind3000/ECDICT)，按项目考试标签整理，属于参考词库，不能视为官方最新完整考试大纲。许可和来源见 [第三方声明](THIRD_PARTY_NOTICES.md)，应用内也可展开「来源与开源许可」查看 MIT 全文。

重建词表时先下载 `开源词库调研.md` 中固定提交的完整 `ecdict.csv`，然后运行 `node scripts/build-wordbooks.cjs /path/to/ecdict.csv`；脚本会核对 Git blob 哈希并生成共享词条、标签索引及 `assets/wordbooks/provenance.json`。日常编译直接使用已生成资源，无需重新下载 66 MB 源文件。

## 测试

```sh
npm run check
npm test
cargo test --manifest-path src-tauri/Cargo.toml
# 完成 release 构建后验证真实客户端（隔离测试数据，不显示窗口）
npm run desktop:test
```

JavaScript 回归包含旧版学习行为、桌面异步写入回滚、串行保存和备份迁移；Rust 测试验证 SQLite 事务、修订冲突、重置存档及词典解析。现有浏览器回归需要本机 Chrome/Edge，没有浏览器时会跳过；不将跳过记为浏览器验收通过。

使用实际 WebView2 客户端的冒烟测试还会退出并重新启动程序，验证账号、词库、答错反馈和正式阶段结算。

GitHub Actions 执行网页业务检查与 Windows Rust 桌面构建。

## 旧版浏览器运行方式

保留 `启动.cmd` 和 `node server.cjs --open` 便于旧用户导出备份。仍访问 <http://localhost:18120/>；0.5.0 起浏览器版数据优先保存在 IndexedDB（容量由浏览器按磁盘空间管理，不再受 5 MB localStorage 限制），首次打开会把 localStorage 中的旧数据库自动迁入并移除旧副本；IndexedDB 不可用时回退 localStorage。多标签页写入通过 BroadcastChannel 提示更新。此模式必须保持相同地址、端口和浏览器。

## 目录

- `src-tauri/`：Rust 桌面入口、SQLite 存储、词典查询和打包配置。
- `desktop.js`：前端与 Rust 的调用桥接。
- `app.js`、`engine.js`：界面与共享学习引擎。
- `wordexport.js`：词表导出（CSV / Anki TSV）格式化。
- `scripts/prepare-desktop.cjs`：打包静态资源。
- `tests/`：回归测试和夹具。
- `CHANGELOG.md`：版本记录。
- `原始源码/`、`evidence/`、`evidence-round2/`：历史存档。
