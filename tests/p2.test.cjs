'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const WordExport=require('../wordexport.js');
const Engine=require('../engine.js');

test('词表导出：CSV 含 BOM/表头并正确转义引号、逗号与换行',()=>{
  const words=[
    {term:'apple',meaning:'苹果, "水果"',phonetic:'/ˈæpəl/',example:'An apple a day.\nKeep healthy.',posCn:'名词',targetMeaning:'苹果',targetPos:'名词',level:2,key:true,stage:2,lapses:3,unresolved:true,due:'2026-12-20',created:'2026-12-01T08:00:00.000Z'},
    {term:'banana',meaning:'香蕉',phonetic:'',example:'',posCn:'名词',level:1,key:false,stage:1,lapses:0,unresolved:false,due:'',created:'2026-12-02T08:00:00.000Z'}
  ];
  const csv=WordExport.toCsv(words);
  assert.ok(csv.startsWith('﻿单词,释义,音标,例句,词性,目标词义,目标词性,关卡,重点,阶段,错误次数,待重学,下次复习,录入时间\r\n'));
  assert.ok(csv.includes('apple,"苹果, ""水果""",/ˈæpəl/,"An apple a day.\nKeep healthy.",名词,苹果,名词,2,是,2,3,是,2026-12-20,2026-12-01\r\n'));
  assert.ok(csv.includes('banana,香蕉,,,名词,香蕉,名词,1,否,1,0,否,,2026-12-02\r\n'));
  assert.equal(csv.split('\r\n').length,4,'表头 + 两行 + 结尾空行');
});

test('词表导出：本轮目标义项优先，缺目标字段时沿用收录释义/词性',()=>{
  const words=[
    {term:'bank',meaning:'n. 银行；河岸',phonetic:'/bæŋk/',example:'',posCn:'名词 / 动词',targetMeaning:'银行',targetPos:'名词',level:1,key:false,stage:0,lapses:0,unresolved:false,due:'',created:''},
    {term:'plain',meaning:'简单的',phonetic:'',example:'',posCn:'形容词',level:1,key:false,stage:0,lapses:0,unresolved:false,due:'',created:''}
  ];
  const csv=WordExport.toCsv(words,Engine.learningFields);
  assert.ok(csv.includes('bank,n. 银行；河岸,/bæŋk/,,名词 / 动词,银行,名词,1,否,0,0,否,,\r\n'));
  assert.ok(csv.includes('plain,简单的,,,形容词,简单的,形容词,1,否,0,0,否,,\r\n'));
});

test('Anki TSV：五列制表符分隔，清理单元格内制表符与换行，空释义回落目标义项',()=>{
  const words=[
    {term:'apple',meaning:'苹果\n水果\t(可数)',phonetic:'/ˈæpəl/',example:'An apple\na day.',posCn:'名词',targetMeaning:'',targetPos:'',level:1,key:false,stage:0,lapses:0,unresolved:false,due:'',created:''},
    {term:'rare',meaning:'',phonetic:'',example:'',posCn:'',targetMeaning:'罕见的',targetPos:'形容词',level:2,key:false,stage:0,lapses:0,unresolved:false,due:'',created:''}
  ];
  const tsv=WordExport.toAnkiTsv(words,Engine.learningFields);
  assert.ok(tsv.endsWith('\n'));
  assert.ok(!tsv.startsWith('﻿'),'TSV 不带 BOM，便于 Anki 直接导入');
  const lines=tsv.replace(/\n$/,'').split('\n');
  assert.equal(lines.length,2);
  assert.deepEqual(lines[0].split('\t'),['apple','苹果 水果 (可数)','/ˈæpəl/','An apple a day.','名词']);
  assert.deepEqual(lines[1].split('\t'),['rare','罕见的','','','']);
});
