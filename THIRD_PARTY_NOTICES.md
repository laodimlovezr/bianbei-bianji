# 第三方词库声明

## ECDICT

- 上游：https://github.com/skywind3000/ECDICT
- 固定提交：`39cfb9672c0906b63569e0453c2e6abfb9ab182a`
- 原始文件：该提交的 `ecdict.csv`，66,009,548 字节。
- 原始文件 SHA-256：`d1ecbdf9ee2b920afb6f430ca6b6bb9f559588cf0dff86e04bd255f9390843cc`
- 上游 MIT 许可全文：[LICENSE-ECDICT.txt](assets/wordbooks/LICENSE-ECDICT.txt)。该全文同时内置在词本界面的「来源与开源许可」，并随静态资源打包进 exe。
- 上游维护者明确允许商业应用随包提供离线词库，除 MIT 外无额外要求：https://github.com/skywind3000/ECDICT/issues/134#issuecomment-5902723743

本应用使用基础 ECDICT，不使用 ECDICT-ultimate。更详细的来源调查、维护者说明及逐词上游来源不可完全追溯的限制见 [开源词库调研.md](开源词库调研.md)。

## 派生方式

使用 `scripts/build-wordbooks.cjs` 按 `cet4 / cet6 / ky / gk / ielts / toefl` 完整标签选择词条，规范化和去重词形，转换释义中的字面换行符；只保留具有中文释义和可识别词性的词条，优先提取释义词性并结合上游 POS 字段。按 BNC 词频序号排序，缺失时回退 FRQ，缺失全部排名的词置后。保留可用音标，不增加音频或例句。

六类标签共 11,433 行，过滤 127 行不适合当前录词或学习规则的记录，最后获得 11,306 个独立词条，其中 349 词缺音标。六本词表之间有交集，不应相加计为独立单词数。

| 参考词本 | 可用词数 |
| --- | ---: |
| 四级 | 3,841 |
| 六级 | 5,395 |
| 考研 | 4,791 |
| 高考 | 3,658 |
| 雅思 | 4,999 |
| 托福 | 6,907 |

数量表示本次快照中筛选后的词条数，不表示官方最新完整大纲。中文释义和多词性为原始词库参考内容，用户可编辑学习目标义项。

派生文件大小、哈希及统计见 [provenance.json](assets/wordbooks/provenance.json)。词本内容采用上游 MIT 条款，本声明不改变应用其他代码或依赖的许可。
