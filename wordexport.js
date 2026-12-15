(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.WordExport = api;
})(typeof globalThis === 'object' ? globalThis : this, function () {
  'use strict';
  const CSV_HEADER = ['单词', '释义', '音标', '例句', '词性', '目标词义', '目标词性', '关卡', '重点', '阶段', '错误次数', '待重学', '下次复习', '录入时间'];
  function csvCell(value) {
    const text = String(value ?? '');
    return /[",\r\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
  }
  const csvLine = values => values.map(csvCell).join(',');
  const targetOf = (word, learningFields) => learningFields
    ? learningFields(word)
    : { meaning: String(word.targetMeaning || word.meaning || '').trim(), pos: String(word.targetPos || word.posCn || '').trim() };
  function toCsv(words, learningFields) {
    const lines = [csvLine(CSV_HEADER)];
    for (const word of words) {
      const target = targetOf(word, learningFields);
      lines.push(csvLine([
        word.term, word.meaning || '', word.phonetic || '', word.example || '', word.posCn || '',
        target.meaning || '', target.pos || '',
        word.level ?? '', word.key ? '是' : '否', word.stage ?? '', word.lapses ?? 0,
        word.unresolved ? '是' : '否', word.due || '', String(word.created || '').slice(0, 10)
      ]));
    }
    return '﻿' + lines.join('\r\n') + '\r\n';
  }
  const tsvCell = value => String(value ?? '').replace(/[\t\r\n]+/g, ' ').trim();
  // 列顺序与内置批量导入一致：单词、释义、音标、例句、词性。可导入 Anki，也可被本应用重新导入。
  function toAnkiTsv(words, learningFields) {
    return words.map(word => {
      const target = targetOf(word, learningFields);
      return [word.term, word.meaning || target.meaning || '', word.phonetic || '', word.example || '', word.posCn || '']
        .map(tsvCell).join('\t');
    }).join('\n') + '\n';
  }
  return { CSV_HEADER, toCsv, toAnkiTsv };
});
