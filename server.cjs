'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const root = __dirname;
const types = { '.html':'text/html; charset=utf-8', '.js':'application/javascript; charset=utf-8', '.css':'text/css; charset=utf-8', '.svg':'image/svg+xml', '.png':'image/png', '.json':'application/json; charset=utf-8' };

// 固定上游查词：仅这四个地址，不接受任意 URL。浏览器只访问同源 /api/lookup，
// 避开第三方接口的跨域与代理存活问题。单个上游 5 秒超时，成功结果缓存一天。
const UPSTREAM_TIMEOUT = 5000;
const CACHE_TTL = 24 * 60 * 60 * 1000;
const CACHE_MAX = 500;
const MAX_ACTIVE = 3;
const QUEUE_WAIT = 4000;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0 Safari/537.36';
const POS = { noun:'名词', verb:'动词', adjective:'形容词', adverb:'副词', preposition:'介词', pronoun:'代词', conjunction:'连词', interjection:'感叹词', article:'冠词',
  n:'名词', v:'动词', vt:'动词', vi:'动词', adj:'形容词', adv:'副词', prep:'介词', pron:'代词', conj:'连词', num:'数词', art:'冠词', int:'感叹词', aux:'助动词', abbr:'缩写' };
const cache = new Map();

function normalizeQuery(raw) {
  const value = String(raw == null ? '' : raw).normalize('NFKC').replace(/\s+/g, ' ').trim();
  if (!value || value.length > 40 || !/^[A-Za-z][A-Za-z'\- .]*$/.test(value)) return '';
  return value;
}
const cacheKey = term => term.toLowerCase();

function posFromText(text) {
  const found = [];
  const re = /(?:^|[;；,，\s])((?:n|v|vt|vi|adj|adv|prep|pron|conj|num|art|int|aux|abbr)\.)/gi;
  let match;
  while ((match = re.exec(String(text)))) found.push(match[1].slice(0, -1).toLowerCase());
  return [...new Set(found.map(p => POS[p]).filter(Boolean))].join(' / ');
}

async function fetchJson(url, { fetchImpl = fetch, timeout = UPSTREAM_TIMEOUT } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const response = await fetchImpl(url, { signal: controller.signal, headers: { 'User-Agent': UA, Accept: 'application/json' } });
    if (!response.ok) throw new Error('HTTP ' + response.status);
    const text = await response.text();
    if (!text || text.length > 1000000) throw new Error('响应为空或过大');
    return JSON.parse(text);
  } finally { clearTimeout(timer); }
}

function parseYoudao(json, key) {
  const word = json?.ec?.word?.[0];
  if (!word) return {};
  const lines = [];
  for (const group of word.trs || []) for (const tr of group.tr || []) for (const line of tr.l?.i || []) {
    const text = typeof line === 'string' ? line.trim() : '';
    if (text) lines.push(text);
  }
  const meaning = [...new Set(lines)].join('；').slice(0, 1000);
  const phone = String(word.ukphone || word.usphone || '').trim().replace(/^\/+|\/+$/g, '');
  return {
    meaning,
    posCn: posFromText(meaning),
    phonetic: phone ? '/' + phone + '/' : '',
    audio: meaning ? 'https://dict.youdao.com/dictvoice?audio=' + encodeURIComponent(key) + '&type=2' : ''
  };
}

function parseBaidu(json, key) {
  const rows = Array.isArray(json?.data) ? json.data : [];
  const hit = rows.find(row => cacheKey(row.k) === key) || rows[0];
  const meaning = String(hit?.v || '').trim();
  return { meaning, posCn: posFromText(meaning) };
}

function parseMyMemory(json) {
  const text = String(json?.responseData?.translatedText || '').trim();
  const meaning = /\p{Script=Han}/u.test(text) && text.length < 120 ? text : '';
  return { meaning };
}

function parseDictionary(json) {
  const entry = Array.isArray(json) ? json[0] : null;
  if (!entry) return {};
  const meanings = entry.meanings || [];
  const posCn = [...new Set(meanings.map(m => POS[m.partOfSpeech] || m.partOfSpeech).filter(Boolean))].slice(0, 4).join(' / ');
  const phonetic = entry.phonetic || entry.phonetics?.find(p => p.text)?.text || '';
  const audio = entry.phonetics?.find(p => typeof p.audio === 'string' && p.audio.startsWith('https://'))?.audio || '';
  return { posCn, phonetic, audio };
}

async function source(name, url, parse, key, options) {
  try {
    const json = await fetchJson(url, options);
    return { name, status: 'ok', fields: parse(json, key) || {} };
  } catch (error) {
    return { name, status: error.name === 'AbortError' ? 'timeout' : 'error', fields: {}, detail: String(error.message || error).slice(0, 120) };
  }
}

async function lookupWord(term, options = {}) {
  const key = cacheKey(term);
  const encoded = encodeURIComponent(key);
  const [youdao, baidu, mymemory, dictionary] = await Promise.all([
    source('youdao', 'https://dict.youdao.com/jsonapi?q=' + encoded, parseYoudao, key, options),
    source('baidu', 'https://fanyi.baidu.com/sug?kw=' + encoded, parseBaidu, key, options),
    source('mymemory', 'https://api.mymemory.translated.net/get?q=' + encoded + '&langpair=en|zh-CN', parseMyMemory, key, options),
    source('dictionary', 'https://api.dictionaryapi.dev/api/v2/entries/en/' + encoded, parseDictionary, key, options)
  ]);
  const y = youdao.fields, b = baidu.fields, m = mymemory.fields, d = dictionary.fields;
  const data = {
    term,
    meaning: y.meaning || b.meaning || m.meaning || '',
    posCn: y.posCn || b.posCn || d.posCn || '',
    phonetic: y.phonetic || d.phonetic || '',
    audio: y.audio || d.audio || '',
    sources: { youdao: youdao.status, baidu: baidu.status, mymemory: mymemory.status, dictionary: dictionary.status }
  };
  data.usable = ['meaning', 'posCn', 'phonetic', 'audio'].some(field => data[field]);
  return data;
}

function cached(key) {
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > CACHE_TTL) { cache.delete(key); return null; }
  return hit.data;
}
function remember(key, data) {
  if (!data.usable) return;
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
  cache.set(key, { at: Date.now(), data });
}

let active = 0;
const waiters = [];
async function acquire() {
  if (active < MAX_ACTIVE) { active++; return; }
  await new Promise((resolve, reject) => {
    const waiter = () => { clearTimeout(timer); resolve(); };
    const timer = setTimeout(() => {
      const index = waiters.indexOf(waiter);
      if (index >= 0) waiters.splice(index, 1);
      reject(Object.assign(new Error('查词请求过多，请稍后重试'), { status: 503 }));
    }, QUEUE_WAIT);
    waiters.push(waiter);
  });
  active++;
}
function release() {
  active--;
  const next = waiters.shift();
  if (next) next();
}

function sendJson(res, status, body) {
  const text = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(text), 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(text);
}

function createAppServer({ fetchImpl = fetch, timeout = UPSTREAM_TIMEOUT } = {}) {
  const options = { fetchImpl, timeout };
  return http.createServer(async (req, res) => {
    let url;
    try { url = new URL(req.url, 'http://localhost'); } catch (_) { res.writeHead(400); res.end(); return; }
    if (url.pathname === '/api/lookup') {
      if (req.method !== 'GET') { res.writeHead(405, { Allow: 'GET' }); res.end(); return; }
      const term = normalizeQuery(url.searchParams.get('term'));
      if (!term) { sendJson(res, 400, { error: '只支持英文单词或短语，最多40字符' }); return; }
      const key = cacheKey(term);
      const hit = cached(key);
      if (hit) { sendJson(res, 200, hit); return; }
      try { await acquire(); } catch (error) { sendJson(res, 503, { error: error.message }); return; }
      try {
        const data = await lookupWord(term, options);
        if (Object.values(data.sources).every(status => status !== 'ok')) { sendJson(res, 502, { error: '查词上游暂时不可用，请检查网络后重试' }); return; }
        remember(key, data);
        sendJson(res, 200, data);
      } catch (error) {
        sendJson(res, 502, { error: '查词失败，请稍后重试' });
      } finally { release(); }
      return;
    }
    if (!['GET','HEAD'].includes(req.method)) { res.writeHead(405); res.end(); return; }
    let name;
    try { name = decodeURIComponent(url.pathname); } catch (_) { res.writeHead(400); res.end(); return; }
    const file = path.resolve(root,'.' + (name === '/' ? '/index.html' : name));
    if (!file.startsWith(root + path.sep) || name.includes('\\') || name.includes('\0')) { res.writeHead(403); res.end(); return; }
    fs.stat(file,(error,stat) => {
      if (error || !stat.isFile()) { res.writeHead(404); res.end('Not found'); return; }
      res.writeHead(200,{'Content-Type':types[path.extname(file)] || 'application/octet-stream','Content-Length':stat.size,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'});
      if (req.method==='HEAD') res.end(); else fs.createReadStream(file).pipe(res);
    });
  });
}

if (require.main === module) {
  const portArg = process.argv.find(a => a.startsWith('--port='));
  const port = portArg ? Number(portArg.slice(7)) : 18120;
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Port must be 1024..65535');
  const server = createAppServer();
  server.on('error',error => {
    console.error(error.code === 'EADDRINUSE' ? '端口被占用。若本地版已启动，请打开 http://localhost:' + port + ' ；否则关闭占用程序后重试。' : error.message);
    process.exitCode=1;
  });
  server.listen(port,'127.0.0.1',() => {
    const url='http://localhost:' + port + '/';
    console.log('边贝边记本地版：' + url + '\n查词经本机固定词典源转发，无跨域与密钥；请保持此窗口打开。数据只保存在浏览器本地，请定期导出备份。');
    if (process.argv.includes('--open') && process.platform==='win32') execFile('cmd.exe',['/d','/c','start','',url],error=>{if(error) console.error('请手动打开上方地址。');});
  });
}

module.exports = { createAppServer, lookupWord, normalizeQuery, CACHE_TTL };
