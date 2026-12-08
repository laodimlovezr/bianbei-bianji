
/* ============================================================
   边贝边记 · 应用逻辑（黑白边牧版）
   -----------------------------------------------------------
   一关 = 若干单词，分三天考核：
     Day1  看英文 → 想中文（自评）
     Day2  看中文 → 默写英文（输入判定）
     Day3  听发音 → 写英文 + 词性（只考本关重点词）
   前两天答错的词，可勾选加入「重点词」。

   1. 工具  2. 存储  3. 账号  4. 单词  5. 关卡/阶段
   6. 复习算法  7. 统计  8. 状态  9. 视图  10. 交互  11. 启动
   ============================================================ */

(function () {
  'use strict';

  /* ================= 1. 基础工具 ================= */

  const $ = (s, r) => (r || document).querySelector(s);

  function esc(v) {
    return String(v == null ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function uid(p) {
    return (p || 'x') + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }

  const pad2 = (n) => String(n).padStart(2, '0');

  function todayStr(d) {
    const dt = d ? new Date(d) : new Date();
    return dt.getFullYear() + '-' + pad2(dt.getMonth() + 1) + '-' + pad2(dt.getDate());
  }

  function addDaysStr(base, n) {
    const d = new Date(base + 'T00:00:00');
    d.setDate(d.getDate() + n);
    return todayStr(d);
  }

  const weekdayCn = (s) => '日一二三四五六'[new Date(s + 'T00:00:00').getDay()];

  let toastTimer = null;
  function toast(msg) {
    const el = $('#toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
  }

  const ICON = {
    back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 19l-7-7 7-7"/></svg>',
    home: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10.5L12 3l9 7.5"/><path d="M5.5 9.5V21h13V9.5"/></svg>',
    list: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6h16M4 12h16M4 18h10"/></svg>',
    chart: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M5 20V10"/><path d="M12 20V4"/><path d="M19 20v-7"/></svg>',
    me: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="4"/><path d="M4.5 20a7.5 7.5 0 0115 0"/></svg>',
    plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
    speak: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 10v4h3l4 3V7l-4 3z"/><path d="M15.5 9.5a4 4 0 010 5"/></svg>',
    sound: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3 9.5v5h3.5l5 4V5.5l-5 4z"/><path d="M15.5 9a4.5 4.5 0 010 6"/><path d="M18.5 6.5a8 8 0 010 11"/></svg>',
    edit: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h4l10-10-4-4L4 16z"/><path d="M14 6l4 4"/></svg>',
    trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16"/><path d="M9.5 7V4.8h5V7"/><path d="M6.5 7l.9 12.2h9.2L17.5 7"/><path d="M10.5 11v5M13.5 11v5"/></svg>',
    closed: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>',
    lock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="4.5" y="10.5" width="15" height="10" rx="3"/><path d="M8 10.5V8a4 4 0 018 0v2.5"/></svg>',
  };

  /* ================= 2. 存储层 ================= */

  const DB_KEY = 'wordisle.db.v3';
  let DB = null;

  function emptyDB() {
    return { v: 3, users: [], words: [], logs: [], prefs: {}, session: null };
  }

  function loadDB() {
    if (DB) return DB;
    let raw = null;
    try { raw = localStorage.getItem(DB_KEY); } catch (e) {}
    if (raw) {
      try {
        const p = JSON.parse(raw);
        if (p && typeof p === 'object') DB = Object.assign(emptyDB(), p);
      } catch (e) { DB = null; }
    }
    if (!DB) DB = emptyDB();
    return DB;
  }

  function saveDB() {
    try { localStorage.setItem(DB_KEY, JSON.stringify(DB)); }
    catch (e) { toast('保存失败：存储空间可能已满'); }
  }

  /* ================= 3. 账号 ================= */

  const hasSubtle = () => !!(window.crypto && window.crypto.subtle && window.crypto.subtle.importKey);

  function randomSalt() {
    const b = new Uint8Array(8);
    if (window.crypto && crypto.getRandomValues) crypto.getRandomValues(b);
    else for (let i = 0; i < 8; i++) b[i] = Math.floor(Math.random() * 256);
    return Array.from(b).map(x => x.toString(16).padStart(2, '0')).join('');
  }

  function plainHash(s) {
    let h = 0x811c9dc5 >>> 0;
    for (let r = 0; r < 128; r++) {
      for (let i = 0; i < s.length; i++) {
        h = (h ^ s.charCodeAt(i)) >>> 0;
        h = Math.imul(h, 16777619) >>> 0;
        h = ((h << 13) | (h >>> 19)) >>> 0;
      }
      s = h.toString(16) + s;
    }
    return (h >>> 0).toString(16).padStart(8, '0') + s.length.toString(16);
  }

  async function derive(pw, salt, alg) {
    if (alg === 'pbkdf2' && hasSubtle()) {
      try {
        const enc = new TextEncoder();
        const key = await crypto.subtle.importKey('raw', enc.encode(pw), 'PBKDF2', false, ['deriveBits']);
        const bits = await crypto.subtle.deriveBits(
          { name: 'PBKDF2', salt: enc.encode(salt), iterations: 120000, hash: 'SHA-256' },
          key, 256
        );
        return 'pbkdf2:' + Array.from(new Uint8Array(bits))
          .map(b => b.toString(16).padStart(2, '0')).join('');
      } catch (e) { /* 回落 */ }
    }
    return 'plain:' + plainHash(salt + ':' + pw + ':wordisle');
  }

  async function verifyPw(pw, salt, stored) {
    const alg = String(stored).indexOf('pbkdf2:') === 0 ? 'pbkdf2' : 'plain';
    if (alg === 'pbkdf2' && !hasSubtle()) {
      return { ok: false, msg: '这个账号需要在本地服务环境登录，请双击「启动.cmd」后用浏览器打开的地址登录' };
    }
    return { ok: (await derive(pw, salt, alg)) === stored };
  }

  function currentUser() {
    const db = loadDB();
    if (!db.session) return null;
    return db.users.find(u => u.id === db.session) || null;
  }

  const normalizePhone = (raw) => String(raw || '').replace(/\D/g, '');

  async function signUp(phone, pw) {
    const db = loadDB();
    if (!/^1[3-9]\d{9}$/.test(phone)) return { ok: false, msg: '请填 11 位手机号' };
    if (String(pw).length < 6) return { ok: false, msg: '密码至少 6 位' };
    if (db.users.some(u => u.phone === phone)) return { ok: false, msg: '这个手机号已经注册过了，直接登录吧' };

    const salt = randomSalt();
    const hash = await derive(pw, salt, hasSubtle() ? 'pbkdf2' : 'plain');
    const user = { id: uid('u'), phone, salt, hash, name: '学习者', created: todayStr() };
    db.users.push(user);
    db.session = user.id;
    db.prefs[user.id] = { levelSize: 20 };
    saveDB();
    return { ok: true };
  }

  async function signIn(phone, pw) {
    const db = loadDB();
    const user = db.users.find(u => u.phone === phone);
    if (!user) return { ok: false, msg: '这个手机号还没注册' };
    const r = await verifyPw(pw, user.salt, user.hash);
    if (!r.ok) return { ok: false, msg: r.msg || '密码不对' };
    db.session = user.id;
    saveDB();
    return { ok: true };
  }

  function signOut() { loadDB().session = null; saveDB(); }

  function prefsOf(userId) {
    const db = loadDB();
    if (!db.prefs[userId]) db.prefs[userId] = { levelSize: 20 };
    if (!db.prefs[userId].levelSize) db.prefs[userId].levelSize = 20;
    if (!db.prefs[userId].sealed) db.prefs[userId].sealed = {};
    return db.prefs[userId];
  }

  /* ================= 4. 单词 ================= */

  const allWords = (userId) => loadDB().words.filter(w => w.userId === userId);

  function wordsInLevel(userId, level) {
    return allWords(userId)
      .filter(w => (w.level || 1) === level)
      .sort((a, b) => (a.created < b.created ? -1 : a.created > b.created ? 1 : 0));
  }

  const wordById = (id) => loadDB().words.find(w => w.id === id) || null;

  function normalizeTerm(raw) {
    return String(raw || '')
      .replace(/\s+/g, ' ')
      .replace(/^[\s"'“”]+|[\s"'“”]+$/g, '')
      .slice(0, 40);
  }

  function addWord(userId, level, data) {
    const db = loadDB();
    const w = {
      id: uid('w'), userId, level,
      term: String(data.term || '').trim(),
      phonetic: String(data.phonetic || '').trim(),
      meaning: String(data.meaning || '').trim(),
      example: String(data.example || '').trim(),
      posCn: String(data.posCn || '').trim(),
      audio: String(data.audio || '').trim(),
      en: String(data.en || '').trim(),
      pending: !!data.pending,
      created: new Date().toISOString(),
      stage: 0,            // 0 未开始 / 1 过 Day1 / 2 过 Day2 / 3 过 Day3
      key: false,          // 重点词
      errS1: false, errS2: false,
      errAt: '',           // 最近一次答错的日期，每周大复习按它挑词
      // 长期复习用的记忆曲线字段
      ef: 2.5, reps: 0, interval: 0, due: '', lapses: 0, seen: false, lastQ: null, last: '',
    };
    db.words.push(w);
    saveDB();
    return w;
  }

  function updateWord(id, patch) {
    const db = loadDB();
    const w = db.words.find(x => x.id === id);
    if (!w) return;
    ['term', 'phonetic', 'meaning', 'example', 'posCn', 'audio', 'en'].forEach(k => {
      if (patch[k] !== undefined) w[k] = String(patch[k]).trim();
    });
    if (patch.key !== undefined) w.key = !!patch.key;
    if (patch.level !== undefined) w.level = Number(patch.level) || 1;
    saveDB();
  }

  function deleteWord(id) {
    const db = loadDB();
    db.words = db.words.filter(w => w.id !== id);
    saveDB();
  }

  /* ---------- 自动查词 ---------- */
  const POS_CN_MAP = {
    n: '名词', v: '动词', vt: '及物动词', vi: '不及物动词', adj: '形容词',
    adv: '副词', prep: '介词', conj: '连词', pron: '代词', num: '数词',
    art: '冠词', int: '感叹词', aux: '助动词',
  };
  const BAD_ZH = ['港元', '港币', '美元', '欧元', '日元', '人民币元'];

  function withTimeout(promise, ms) {
    return Promise.race([
      promise,
      new Promise(function (_, rej) { setTimeout(function () { rej(new Error('timeout')); }, ms); }),
    ]);
  }

  function fetchJson(url, ms) {
    return withTimeout(fetch(url, { cache: 'no-store' }), ms || 8000).then(function (r) {
      if (!r.ok) throw new Error('http ' + r.status);
      return r.json();
    });
  }

  function clipSeg(s, limit) {
    const lim = limit || 18;
    let v = String(s || '').replace(/\s*\[[^\]]*\]/g, '').trim();
    v = (v.split(/\s+/)[0] || '').trim();
    if (v.length <= lim) return v;
    const idx = v.lastIndexOf('，', lim);
    return idx > 3 ? v.slice(0, idx) : v.slice(0, lim);
  }

  function tidyZh(raw, limit) {
    const lim = limit || 3;
    const segs = String(raw || '').split(/[;；]/);
    const out = [];
    for (let i = 0; i < segs.length; i++) {
      if (out.length >= lim) break;
      let s = segs[i].trim();
      s = s.replace(/^[A-Za-z]{1,5}\.\s*/, '');
      s = s.replace(/\s+(n|v|vt|vi|adj|adv|prep|conj|pron|num|art|int|aux)\.\s*/gi, ' ');
      s = clipSeg(s.replace(/^[\s，,。]+/, '').replace(/[\s，,。]+$/, ''));
      if (s && out.indexOf(s) < 0) out.push(s);
    }
    return out.join('；');
  }

  function guessPosCn(raw) {
    const m = String(raw || '').trim().match(/^([A-Za-z]{1,5})\./);
    return m ? (POS_CN_MAP[m[1].toLowerCase()] || '') : '';
  }

  // 百度释义（经公共跨域代理，静态托管时用）
  function baiduZh(term) {
    const target = 'https://fanyi.baidu.com/sug?kw=' + encodeURIComponent(term);
    return fetchJson('https://api.allorigins.win/raw?url=' + encodeURIComponent(target), 9000)
      .then(function (d) {
        const items = (d && d.data) || [];
        if (!items.length) return null;
        const first = items[0];
        if (String(first.k || '').trim().toLowerCase() !== term) return null;
        const raw = String(first.v || '');
        const meaning = tidyZh(raw);
        return meaning ? { meaning: meaning, raw: raw } : null;
      });
  }

  function mymemoryZh(term) {
    return fetchJson('https://api.mymemory.translated.net/get?q=' + encodeURIComponent(term) + '&langpair=en|zh-CN', 8000)
      .then(function (d) {
        const zh = String((d.responseData || {}).translatedText || '').trim();
        if (!zh || zh.toUpperCase().indexOf('MYMEMORY WARNING') >= 0 || zh.length >= 40) return null;
        if (zh.toLowerCase() === term) return null;
        for (let i = 0; i < BAD_ZH.length; i++) if (zh.indexOf(BAD_ZH[i]) >= 0) return null;
        const meaning = tidyZh(zh, 2);
        return meaning ? { meaning: meaning, raw: zh } : null;
      });
  }

  // 音标 / 词性 / 英文释义 / 发音音频
  function dictLookup(term) {
    return fetchJson('https://api.dictionaryapi.dev/api/v2/entries/en/' + encodeURIComponent(term), 9000)
      .then(function (arr) {
        if (!Array.isArray(arr) || !arr.length) return null;
        const entry = arr[0];
        let audioUs = '', audioUk = '', audioAny = '', textWithAudio = '', longest = '';
        (entry.phonetics || []).forEach(function (p) {
          const a = p.audio || '';
          const t = String(p.text || '').trim();
          if (a) {
            if (a.indexOf('-us.mp3') >= 0 && !audioUs) audioUs = a;
            else if (a.indexOf('-uk.mp3') >= 0 && !audioUk) audioUk = a;
            else if (!audioAny) audioAny = a;
            if (t && !textWithAudio) textWithAudio = t;
          }
          if (t && t.length > longest.length) longest = t;
        });
        const posList = [];
        let en = '';
        (entry.meanings || []).forEach(function (m) {
          const p = String(m.partOfSpeech || '').trim();
          if (p && posList.indexOf(p) < 0) posList.push(p);
          if (!en && (m.definitions || []).length) en = m.definitions[0].definition || '';
        });
        const top = posList.slice(0, 4);
        return {
          phonetic: textWithAudio || longest || entry.phonetic || '',
          audio: audioUs || audioUk || audioAny,
          pos: top.join(' / '),
          posCn: top.map(function (p) { return POS_CN_MAP[p] || p; }).join(' / '),
          en: en,
        };
      });
  }

  async function directLookup(term) {
    const t = term.trim().toLowerCase();
    const res = await Promise.all([
      dictLookup(t).catch(function () { return null; }),
      baiduZh(t).catch(function () { return null; }),
      mymemoryZh(t).catch(function () { return null; }),
    ]);
    const dict = res[0] || {};
    const zh = res[1] || res[2] || null;
    const out = {
      word: term,
      phonetic: dict.phonetic || '',
      meaning: '',
      pos: dict.pos || '',
      posCn: dict.posCn || '',
      en: dict.en || '',
      audio: dict.audio || '',
    };
    if (zh && zh.meaning) {
      out.meaning = zh.meaning;
      if (!out.posCn) out.posCn = guessPosCn(zh.raw);
    }
    if (!out.meaning && out.en) out.meaning = out.en;
    return out;
  }

  async function apiLookup(term) {
    let local = null;
    try {
      const r = await withTimeout(fetch('/api/lookup?w=' + encodeURIComponent(term), { cache: 'no-store' }), 5000);
      if (r.ok) {
        const j = await r.json();
        if (j && !j.error) local = j;
      }
    } catch (e) { local = null; }

    // 本地服务没结果（放到网上后没有这个接口），改走浏览器直连
    if (!local || !local.meaning) {
      const remote = await directLookup(term).catch(function () { return null; });
      if (remote && (remote.meaning || remote.phonetic)) {
        if (local) {
          remote.phonetic = remote.phonetic || local.phonetic;
          remote.audio = remote.audio || local.audio;
          remote.meaning = remote.meaning || local.meaning;
          remote.posCn = remote.posCn || local.posCn;
        }
        return remote;
      }
    }
    return local;
  }

  async function lookupAndFill(id, term) {
    const data = await apiLookup(term);
    const w = wordById(id);
    if (!w) return;
    if (data) {
      if (!w.phonetic) w.phonetic = data.phonetic || '';
      if (!w.meaning) w.meaning = data.meaning || '';
      if (!w.posCn) w.posCn = data.posCn || '';
      if (!w.audio) w.audio = data.audio || '';
      if (!w.en) w.en = data.en || '';
    }
    w.pending = false;
    saveDB();
    patchRow(id);
  }

  function patchRow(id) {
    const w = wordById(id);
    const el = document.getElementById('row-' + id);
    if (!w || !el) return;
    el.outerHTML = wordRowHtml(w, state.page === 'all');
  }

  /* ---------- 单词右键菜单 ---------- */

  let ctxEl = null;
  let ctxPos = { x: 0, y: 0 };

  function closeCtx() {
    if (ctxEl && ctxEl.parentNode) ctxEl.parentNode.removeChild(ctxEl);
    ctxEl = null;
  }

  function placeCtx() {
    if (!ctxEl) return;
    const r = ctxEl.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let left = Math.min(ctxPos.x, vw - r.width - 10);
    let top = (ctxPos.y + r.height > vh - 10) ? (ctxPos.y - r.height) : ctxPos.y;
    top = Math.min(top, vh - r.height - 10);
    ctxEl.style.left = Math.max(8, left) + 'px';
    ctxEl.style.top = Math.max(8, top) + 'px';
  }

  function openCtx(id, x, y) {
    closeCtx();
    const w = wordById(id);
    if (!w) return;

    ctxPos = { x: x, y: y };

    const el = document.createElement('div');
    el.className = 'ctx-menu';
    el.dataset.id = id;
    el.innerHTML =
      '<button type="button" data-ctx="speak">' + ICON.speak + '<span>朗读</span></button>' +
      '<button type="button" data-ctx="edit">' + ICON.edit + '<span>编辑</span></button>' +
      '<button type="button" data-ctx="del" class="danger">' + ICON.trash + '<span>删除</span></button>';
    document.body.appendChild(el);
    ctxEl = el;
    placeCtx();
  }

  function ctxAskDelete(id) {
    const w = wordById(id);
    if (!w || !ctxEl) return;
    ctxEl.classList.add('confirm');
    ctxEl.innerHTML =
      '<div class="ctx-q">删除 <b>' + esc(w.term) + '</b> ？<br><span class="tiny muted">单词和它的练习记录都会去掉</span></div>' +
      '<div class="ctx-row">' +
      '<button type="button" data-ctx="no">取消</button>' +
      '<button type="button" data-ctx="yes" class="danger">删除</button>' +
      '</div>';
    placeCtx();
  }

  function ctxDoDelete(id) {
    const w = wordById(id);
    const term = w ? w.term : '';
    deleteWord(id);
    closeCtx();
    render();
    toast(term ? '已删除 ' + term : '已删除');
  }

  /* ---------- 粘贴解析 ---------- */
  function splitLine(line, sep) {
    const out = [];
    let cur = '';
    let inQ = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (inQ) {
        if (c === '"') {
          if (line[i + 1] === '"') { cur += '"'; i++; }
          else inQ = false;
        } else cur += c;
      } else if (c === '"') inQ = true;
      else if (c === sep) { out.push(cur); cur = ''; }
      else cur += c;
    }
    out.push(cur);
    return out;
  }

  function parseRows(text) {
    const lines = String(text || '').split(/\r?\n/);
    const rows = [];
    let sep = '\t';
    let decided = false;
    for (const raw of lines) {
      const t = raw.trim();
      if (!t || t.charAt(0) === '#') continue;
      if (!decided) {
        if (t.indexOf('\t') === -1) {
          if (t.indexOf('|') > -1) sep = '|';
          else if (t.indexOf(',') > -1) sep = ',';
        }
        decided = true;
      }
      const parts = splitLine(t, sep);
      const term = normalizeTerm(parts[0]);
      if (!term) continue;
      if (rows.length === 0 && /^(单词|word|term)$/i.test(term)) continue;
      rows.push({
        term,
        meaning: (parts[1] || '').trim(),
        phonetic: (parts[2] || '').trim(),
        example: (parts[3] || '').trim(),
      });
    }
    return rows;
  }

  /* ================= 5. 关卡与阶段 ================= */

  function levelsOf(userId) {
    const ws = allWords(userId);
    const maxLevel = ws.reduce((m, w) => Math.max(m, w.level || 1), 1);
    const total = Math.max(maxLevel, 1);
    const today = todayStr();
    const out = [];
    for (let i = 1; i <= total; i++) {
      const list = ws.filter(w => (w.level || 1) === i);
      const d1 = list.filter(w => (w.stage || 0) >= 1).length;
      const d2 = list.filter(w => (w.stage || 0) >= 2).length;
      const keys = list.filter(w => w.key).length;
      const d3 = list.filter(w => w.key && (w.stage || 0) >= 3).length;
      out.push({
        level: i,
        total: list.length,
        d1, d2, d3, keys,
        due: list.filter(w => (w.reps || 0) > 0 && w.due && w.due <= today).length,
        completed: list.length > 0 && d2 === list.length && (keys === 0 || d3 === keys),
      });
    }
    return out;
  }

  function currentLevelOf(userId) {
    const ls = levelsOf(userId);
    for (const l of ls) if (!l.completed) return l.level;
    return ls[ls.length - 1].level;
  }

  /** 这一关是否已经开始背了（有任何进度就是「已开练」，词表不再变动） */
  function levelStarted(userId, level) {
    return wordsInLevel(userId, level).some(w =>
      (w.stage || 0) > 0 || w.seen || w.errS1 || w.errS2 || w.key);
  }

  /** 这一关是否「成关」，可以排进今天的三天任务 */
  function levelReady(userId, level) {
    const p = prefsOf(userId);
    if (p.sealed && p.sealed[level]) return true;
    const list = wordsInLevel(userId, level);
    if (!list.length) return false;
    if (list.length >= p.levelSize) return true;
    return levelStarted(userId, level);
  }

  /** 还在攒词、暂时不排任务的关（有词但不够一关，且还没开始背） */
  function pendingLevel(userId) {
    const p = prefsOf(userId);
    const ls = levelsOf(userId);
    for (const l of ls) {
      if (l.total === 0 || l.completed) continue;
      if (levelReady(userId, l.level)) continue;
      return { level: l.level, have: l.total, need: Math.max(0, p.levelSize - l.total) };
    }
    return null;
  }

  function sealLevel(userId, level) {
    const p = prefsOf(userId);
    if (!p.sealed) p.sealed = {};
    p.sealed[level] = true;
    saveDB();
  }

  /**
   * 新词放到哪一关：按录入顺序往后排，装满一关才开下一关。
   * 只要这一关已经开始背（有进度）或已封口，词表就冻结，新词一律进下一关，
   * 保证同一个单词不会被塞进两天的任务里。
   */
  function targetLevel(userId) {
    const p = prefsOf(userId);
    const size = p.levelSize;
    const ls = levelsOf(userId);
    const last = ls[ls.length - 1];
    if (!last) return 1;
    if (last.total === 0) return last.level;
    const sealed = !!(p.sealed && p.sealed[last.level]);
    if (last.total < size && !sealed && !levelStarted(userId, last.level)) return last.level;
    return last.level + 1;
  }

  /**
   * 今天要做的事。
   * 规则：一关分三天；同时最多推进三关，形成阶梯。
   *   第 1 天  关1 D1
   *   第 2 天  关1 D2 + 关2 D1
   *   第 3 天  关1 D3 + 关2 D2 + 关3 D1
   * 下一关的 D1 必须等上一关的 D1 做完才会解锁，所以天然就是一天一关的节奏。
   */
  function todayTasks(userId) {
    const ls = levelsOf(userId);
    const out = [];
    let prevD1Done = true;          // 第 1 关的 D1 随时能做

    for (const l of ls) {
      if (l.total === 0) continue;
      if (l.completed) { prevD1Done = l.d1 === l.total; continue; }
      // 还没攒够一关的词，就先不排任务，等录够了自动出现
      if (!levelReady(userId, l.level)) { prevD1Done = false; continue; }

      let stage = 0;
      if (l.d1 < l.total) stage = 1;
      else if (l.d2 < l.total) stage = 2;
      else if (l.keys > 0 && l.d3 < l.keys) stage = 3;
      if (!stage) { prevD1Done = true; continue; }

      out.push({
        level: l.level, stage,
        unlocked: stage === 1 ? prevD1Done : true,
        d1: l.d1, d2: l.d2, d3: l.d3, total: l.total, keys: l.keys,
      });

      prevD1Done = l.d1 === l.total;
      if (out.length >= 3) break;   // 同时最多推进三关
    }
    return out;
  }

  /** 最近 7 天答错过的词，就是大复习的范围 */
  function weekErrWords(userId) {
    const from = addDaysStr(todayStr(), -6);
    return allWords(userId).filter(w => w.errAt && w.errAt >= from);
  }

  /** 每周一次大复习：距上次满 7 天，而且这周确实有错词 */
  function reviewDue(userId) {
    const prefs = prefsOf(userId);
    const errs = weekErrWords(userId);
    if (!errs.length) return false;
    let base = prefs.lastBigReview || prefs.startDate || '';
    if (!base) {
      // 没有起始日期时，按最早那个错词的日子算，满七天才提醒
      base = errs.reduce((m, w) => {
        const d = w.errAt || '';
        return (!m || (d && d < m)) ? d : m;
      }, '');
    }
    if (!base) return false;
    return todayStr() >= addDaysStr(base, 7);
  }

  /* ================= 6. 记忆曲线（长期复习用） ================= */

  function applyGrade(w, q, today) {
    let ef = Number(w.ef) || 2.5;
    let reps = Number(w.reps) || 0;
    let interval = Number(w.interval) || 0;
    let lapses = Number(w.lapses) || 0;

    if (q < 3) {
      reps = 0; lapses += 1; interval = 0;
      ef = Math.max(1.3, ef - 0.2);
    } else {
      reps += 1;
      if (reps === 1) interval = 1;
      else if (reps === 2) interval = 6;
      else interval = Math.max(1, Math.round(interval * ef * (q === 5 ? 1.3 : 1)));
      ef = Math.max(1.3, ef + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02)));
    }

    w.ef = Number(ef.toFixed(2));
    w.reps = reps;
    w.interval = interval;
    w.lapses = lapses;
    w.due = interval <= 0 ? today : addDaysStr(today, interval);
    w.seen = true;
    w.lastQ = q;
    w.last = today;
    return w;
  }

  function logReview(userId, q) {
    const db = loadDB();
    const today = todayStr();
    let row = db.logs.find(l => l.userId === userId && l.date === today);
    if (!row) {
      row = { userId, date: today, reviews: 0 };
      db.logs.push(row);
    }
    row.reviews += 1;
    saveDB();
  }

  /* ================= 7. 统计 ================= */

  function streakOf(userId) {
    const db = loadDB();
    const dates = new Set(db.logs.filter(l => l.userId === userId && l.reviews > 0).map(l => l.date));
    let n = 0;
    let cur = todayStr();
    if (!dates.has(cur)) cur = addDaysStr(cur, -1);
    while (dates.has(cur)) { n += 1; cur = addDaysStr(cur, -1); }
    return n;
  }

  function statsOf(userId) {
    const db = loadDB();
    const ws = allWords(userId);
    const today = todayStr();
    const todayRow = db.logs.find(l => l.userId === userId && l.date === today);
    return {
      total: ws.length,
      mastered: ws.filter(w => (w.stage || 0) >= 3).length,
      learning: ws.filter(w => (w.stage || 0) > 0 && (w.stage || 0) < 3).length,
      fresh: ws.filter(w => !(w.stage > 0)).length,
      keys: ws.filter(w => w.key).length,
      todayDone: todayRow ? todayRow.reviews : 0,
      streak: streakOf(userId),
      levels: levelsOf(userId).filter(l => l.total > 0).length,
      doneLevels: levelsOf(userId).filter(l => l.completed).length,
    };
  }

  function last7(userId) {
    const db = loadDB();
    const out = [];
    for (let i = 6; i >= 0; i--) {
      const d = addDaysStr(todayStr(), -i);
      const row = db.logs.find(l => l.userId === userId && l.date === d);
      out.push({ date: d, count: row ? row.reviews : 0 });
    }
    return out;
  }

  /* ================= 8. 状态 ================= */

  const state = {
    page: 'home',
    level: 0,        // 0 表示自动跟随「应该录入的那一关」
    query: '',
    study: null,
    cal: 0,          // 日历看的是当前月份往前推几个月
    lan: null,       // 本机局域网地址，给手机扫码用
  };

  /* ---------- 装到主屏 / 手机打开 ---------- */

  let installPrompt = null;

  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault();
    installPrompt = e;
    if (currentUser() && state.page === 'me') render();
  });

  function isStandalone() {
    return (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
      window.navigator.standalone === true;
  }

  /** 手机该访问的地址：电脑上用 localhost 打开时，换成局域网 IP */
  function lanUrl() {
    const host = location.hostname;
    if (host !== 'localhost' && host !== '127.0.0.1') return location.origin + '/';
    if (state.lan && state.lan.ip) return 'http://' + state.lan.ip + ':' + state.lan.port + '/';
    return location.origin + '/';
  }

  function fetchLan() {
    fetch('/api/lan', { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then(d => {
        if (d && d.ip) {
          state.lan = d;
          if (state.page === 'me') render();
        }
      })
      .catch(() => {});
  }

  /* ================= 9. 视图 ================= */

  function tabbar(active) {
    const items = [
      { k: 'home', label: '首页', icon: ICON.home, to: '#/home' },
      { k: 'all', label: '单词', icon: ICON.list, to: '#/all' },
      { k: 'stats', label: '统计', icon: ICON.chart, to: '#/stats' },
      { k: 'me', label: '我的', icon: ICON.me, to: '#/me' },
    ];
    return '<nav class="tabbar"><div class="tabbar-inner">' + items.map(it =>
      '<button class="tab' + (active === it.k ? ' active' : '') + '" data-act="go" data-to="' + it.to + '">' +
      it.icon + '<span>' + it.label + '</span></button>'
    ).join('') + '</div></nav>';
  }

  function shell(body, o) {
    o = o || {};
    return '<div class="app">' +
      '<header class="topbar">' +
      (o.back
        ? '<button class="icon-btn" data-act="go" data-to="' + o.back + '">' + ICON.back + '</button>'
        : '<img class="brand-mark" src="assets/dog-badge.png" alt="">') +
      '<h1>' + esc(o.title || '') + '</h1>' +
      (o.right || '') +
      '</header>' +
      '<main class="page">' + body + '</main>' +
      (o.tab ? tabbar(o.tab) : '') +
      '</div>';
  }

  /* ---------- 登录 ---------- */
  function vAuth(mode) {
    const isReg = mode === 'reg';
    return '<div class="auth">' +
      '<img class="auth-logo" src="assets/dog-badge.png" alt="边贝边记">' +
      '<h2>' + (isReg ? '创建账号' : '欢迎回来') + '</h2>' +
      '<p class="auth-sub">' + (isReg ? '用手机号注册，进度保存在这台设备上' : '用手机号登录，继续今天的关卡') + '</p>' +
      '<form class="auth-form" data-form="' + (isReg ? 'reg' : 'login') + '">' +
      '<input class="field" name="phone" type="tel" inputmode="numeric" maxlength="11" placeholder="手机号" autocomplete="tel">' +
      '<input class="field" name="pw" type="password" placeholder="密码（至少 6 位）" autocomplete="' + (isReg ? 'new-password' : 'current-password') + '">' +
      (isReg ? '<input class="field" name="pw2" type="password" placeholder="再输一次密码" autocomplete="new-password">' : '') +
      '<button class="btn primary block" type="submit">' + (isReg ? '注册并开始' : '登录') + '</button>' +
      '</form>' +
      '<div style="text-align:center;margin-top:18px" class="small muted">' +
      (isReg
        ? '已经有账号？<a href="#" data-act="authMode" data-mode="login">直接登录</a>'
        : '还没账号？<a href="#" data-act="authMode" data-mode="reg">注册一个</a>') +
      '</div>' +
      '<p class="tiny muted" style="text-align:center;margin-top:34px;line-height:1.8">' +
      '当前是本地版：数据存在这台设备上。<br>接入云端后即可多设备同步。</p>' +
      '</div>';
  }

  /* ---------- 单词行 ---------- */
  function wordRowHtml(w, showLevel) {
    const ph = [];
    if (w.phonetic) ph.push(esc(w.phonetic));
    if (w.posCn) ph.push(esc(w.posCn));
    const phLine = ph.length ? '<div class="ph">' + ph.join(' · ') + '</div>' : '';
    const meaning = w.pending
      ? '<div class="m pending">正在生成释义…</div>'
      : '<div class="m">' + (w.meaning ? esc(w.meaning) : '<span style="opacity:.6">暂无释义，点右侧编辑补充</span>') + '</div>';

    const tags = [];
    if (showLevel) tags.push('<span class="pill">第 ' + (w.level || 1) + ' 关</span>');
    if (w.key) tags.push('<span class="pill solid">重点</span>');
    else if ((w.stage || 0) > 0) tags.push('<span class="pill">已过 Day' + w.stage + '</span>');

    return '<div class="word-row" id="row-' + w.id + '" data-id="' + w.id + '">' +
      '<span class="dot' + ((w.stage || 0) >= 3 ? ' done' : '') + '"></span>' +
      '<div class="main">' +
      '<div class="t">' + esc(w.term) + (tags.length ? ' ' + tags.join(' ') : '') + '</div>' +
      phLine + meaning +
      '</div>' +
      '<div class="side">' +
      '<button class="mini" data-act="speak" data-id="' + w.id + '">' + ICON.speak + '</button>' +
      '<button class="mini" data-act="editWord" data-id="' + w.id + '">' + ICON.edit + '</button>' +
      '</div></div>';
  }

  /* ---------- 首页 ---------- */
  const STAGE_META = [
    { mode: 'd1', no: 'Day 1', desc: '英 → 中' },
    { mode: 'd2', no: 'Day 2', desc: '中 → 英' },
    { mode: 'd3', no: 'Day 3', desc: '听音写词' },
  ];

  function vHome() {
    const u = currentUser();
    const prefs = prefsOf(u.id);
    const size = prefs.levelSize;
    const target = targetLevel(u.id);
    if (!state.level || state.level > levelsOf(u.id).length) state.level = target;

    const list = wordsInLevel(u.id, state.level);
    const total = list.length;
    const keys = list.filter(w => w.key).length;
    const targetCount = wordsInLevel(u.id, target).length;

    const tasks = todayTasks(u.id);

    const taskHtml = tasks.map(t => {
      const meta = STAGE_META[t.stage - 1];
      const done = t.stage === 1 ? t.d1 : (t.stage === 2 ? t.d2 : t.d3);
      const all = t.stage === 3 ? t.keys : t.total;
      const locked = !t.unlocked;
      return '<button class="task-card' + (locked ? ' locked' : '') + '"' +
        ' data-act="taskTap" data-level="' + t.level + '" data-stage="' + t.stage + '"' +
        ' data-locked="' + (locked ? 1 : 0) + '">' +
        '<span class="task-badge">D' + t.stage + '</span>' +
        '<span class="task-main"><span class="task-title">第 ' + t.level + ' 关 · ' + meta.no + '</span>' +
        '<span class="task-sub">' + meta.desc + ' · ' + done + ' / ' + all + '</span></span>' +
        '<span class="task-side">' + (locked ? ICON.lock : '开始') + '</span>' +
        '</button>';
    }).join('');

    const errs = weekErrWords(u.id);
    const reviewCard = reviewDue(u.id)
      ? '<button class="task-card review" data-act="startReview">' +
        '<img class="task-badge-dog" src="assets/dog-happy.png" alt="">' +
        '<span class="task-main"><span class="task-title">本周大复习</span>' +
        '<span class="task-sub">这周错的 ' + errs.length + ' 个词，再过一遍</span></span>' +
        '<span class="task-side">开始</span></button>'
      : '';

    const pending = pendingLevel(u.id);
    const waitCard = pending
      ? '<div class="wait-card">' +
        '<img class="wait-dog" src="assets/dog-sleep.png" alt="">' +
        '<div class="wait-main">' +
        '<div class="wait-title">第 ' + pending.level + ' 关还差 ' + pending.need + ' 个词</div>' +
        '<div class="wait-sub">已经录了 ' + pending.have + ' 个，凑够 ' + size + ' 个才生成 Day 1</div>' +
        '</div>' +
        (pending.have > 0
          ? '<button class="btn sm ghost wait-btn" data-act="sealLevel" data-level="' + pending.level + '">用这 ' + pending.have + ' 个开始</button>'
          : '') +
        '</div>'
      : '';

    const rows = list.length
      ? list.map(w => wordRowHtml(w, false)).join('') +
        '<div style="text-align:center;margin-top:14px">' +
        '<img src="assets/dog-sleep.png" alt="" style="width:104px;opacity:.38">' +
        '</div>'
      : '<div class="empty">' +
        '<img src="assets/dog-curious.png" alt="" class="dog-deco" style="width:148px;margin-bottom:6px">' +
        '<div style="color:var(--ink);font-weight:650;margin-bottom:6px">这一关还是空的</div>' +
        '<div class="small">在上面的输入框打一个英文单词，按回车<br>词性、中文、音标和读音会自动生成</div>' +
        '</div>';

    const body =
      reviewCard +
      '<div class="section-title">今日任务</div>' +
      (taskHtml || '') + waitCard +
      (taskHtml || pending ? '' : '<div class="empty-task">在下面录入第一关的单词，任务就会出现</div>') +

      '<form class="composer" data-form="add" autocomplete="off" style="margin-top:22px">' +
      '<input id="composerInput" name="term" placeholder="输入英文单词，回车收录" autocapitalize="none" autocorrect="off" spellcheck="false">' +
      '<button class="go" type="submit" aria-label="收录">' + ICON.plus + '</button>' +
      '</form>' +
      '<p class="hint-line">收录到第 ' + target + ' 关（' + targetCount + ' / ' + size + '）　也可以用 <b>单词|释义</b> 补充释义</p>' +

      '<div class="between" style="margin:24px 2px 4px">' +
      '<span class="small muted">第 ' + state.level + ' 关 · ' + total + ' 个词' + (keys ? ' · 重点 ' + keys : '') + '</span>' +
      '<button class="btn sm ghost" data-act="modalImport">批量导入</button>' +
      '</div>' +
      rows;

    return shell(body, {
      title: '边贝边记',
      tab: 'home',
      right: '<button class="level-chip" data-act="switchLevel">第 ' + state.level + ' 关 ▾</button>',
    });
  }

  /* ---------- 全部单词 ---------- */
  function vAll() {
    const u = currentUser();
    const all = allWords(u.id);
    const q = state.query.trim().toLowerCase();
    const filtered = q
      ? all.filter(w => w.term.toLowerCase().indexOf(q) > -1 || (w.meaning || '').toLowerCase().indexOf(q) > -1)
      : all.slice().sort((a, b) => (a.level || 1) - (b.level || 1) || (a.created < b.created ? -1 : 1));

    const rows = filtered.length
      ? filtered.map(w => wordRowHtml(w, true)).join('')
      : '<div class="empty small">' + (q ? '没找到匹配的单词' : '还没有单词，去首页输入几个吧') + '</div>';

    const body =
      '<div class="row" style="gap:8px;margin-bottom:6px">' +
      '<input class="field" id="allSearch" placeholder="搜索单词或释义" value="' + esc(state.query) + '">' +
      '<button class="btn ghost" data-act="modalImport" style="flex:none">导入</button>' +
      '</div>' +
      '<div class="between" style="margin:18px 2px 4px">' +
      '<span class="small muted">共 ' + filtered.length + ' 个单词</span>' +
      '<span class="small muted">' + levelsOf(u.id).length + ' 关</span></div>' +
      rows;

    return shell(body, {
      title: '单词', tab: 'all',
      right: '<button class="icon-btn" data-act="modalImport">' + ICON.plus + '</button>',
    });
  }

  /* ---------- 练习 ---------- */

  function stageTop(s) {
    const pct = Math.round((s.index / Math.max(s.items.length, 1)) * 100);
    return '<div class="study-top">' +
      '<button class="icon-btn" data-act="quitStudy">' + ICON.back + '</button>' +
      '<div class="track"><i style="width:' + pct + '%"></i></div>' +
      '<span class="count">' + (s.index + 1) + ' / ' + s.items.length + '</span>' +
      '</div>';
  }

  function vStudy() {
    const s = state.study;
    if (!s) return shell('<div class="empty small">没有进行中的练习</div>', { title: '练习', back: '#/home' });
    if (s.index >= s.items.length) return vSummary();

    const w = wordById(s.items[s.index]);
    if (!w) { s.index += 1; return vStudy(); }

    if (s.phase === 'feedback') return vFeedback(w);

    const head = stageTop(s);
    // 大复习是混合题型：单数题看英文想中文，双数题看中文默写英文
    const kind = s.mode === 'review' ? (s.index % 2 === 0 ? 'd1' : 'd2') : s.mode;
    let card = '';

    if (kind === 'd1') {
      card = '<div class="word-card" data-act="reveal">' +
        '<span class="pill">' + (s.mode === 'review' ? '大复习 · 英 → 中' : 'Day 1 · 看英文想中文') + '</span>' +
        '<div class="word-term" style="margin-top:16px">' + esc(w.term) + '</div>' +
        (w.phonetic ? '<div class="word-phonetic">' + esc(w.phonetic) + '</div>' : '') +
        '<button class="speak-btn" data-act="speak" data-id="' + w.id + '">' + ICON.speak + ' 朗读</button>' +
        (s.reveal
          ? '<div class="answer">' +
            '<div class="meaning">' + esc(w.meaning || '（暂无释义）') + '</div>' +
            (w.posCn ? '<div class="pos">' + esc(w.posCn) + '</div>' : '') +
            '</div>'
          : '<div class="reveal-hint">先在脑子里想它的中文，再点开</div>') +
        '</div>' +
        (s.reveal
          ? '<div class="grade-bar" style="grid-template-columns:1fr 1fr">' +
            '<button class="grade g1" data-act="d1self" data-ok="0">不认识</button>' +
            '<button class="grade g3" data-act="d1self" data-ok="1">认识</button></div>'
          : '<button class="btn primary block" style="height:54px" data-act="reveal">显示中文</button>');
    } else if (kind === 'd2') {
      card = '<div class="word-card">' +
        '<span class="pill">' + (s.mode === 'review' ? '大复习 · 中 → 英' : 'Day 2 · 看中文默写英文') + '</span>' +
        '<div style="font-size:clamp(22px,7vw,30px);font-weight:750;margin-top:20px;line-height:1.5;letter-spacing:-.5px">' +
        esc(w.meaning || '（暂无释义）') + '</div>' +
        (w.posCn ? '<div class="word-phonetic" style="margin-top:10px">' + esc(w.posCn) + '</div>' : '') +
        '<div class="reveal-hint" style="margin-top:16px">在下面写出对应的英文单词</div>' +
        '<form class="quiz-box" data-form="answer" autocomplete="off">' +
        '<input class="field" name="ans" placeholder="英文单词" autocapitalize="none" autocorrect="off" spellcheck="false" enterkeyhint="done" autofocus>' +
        '<button class="btn primary block" type="submit">提交</button>' +
        '</form></div>';
    } else {
      card = '<div class="word-card">' +
        '<span class="pill">Day 3 · 听发音写词</span>' +
        '<button class="listen-btn" data-act="playAudio" data-id="' + w.id + '">' + ICON.sound + '</button>' +
        '<div class="reveal-hint" style="margin-top:4px">听发音，写出英文和词性</div>' +
        '<form class="quiz-box" data-form="answer3" autocomplete="off">' +
        '<input class="field" name="ans" placeholder="英文单词" autocapitalize="none" autocorrect="off" spellcheck="false" autofocus>' +
        '<input class="field" name="pos" placeholder="词性，如 verb / 动词">' +
        '<button class="btn primary block" type="submit">提交</button>' +
        '</form></div>';
    }

    return '<div class="study">' + head + card + '</div>';
  }

  function vFeedback(w) {
    const s = state.study;
    const ok = s.lastOk;
    return '<div class="study">' + stageTop(s) +
      '<div class="word-card">' +
      '<img src="assets/' + (ok ? 'dog-happy' : 'dog-curious') + '.png" alt="" ' +
      'style="width:' + (ok ? 68 : 56) + 'px;opacity:.92;margin-bottom:2px">' +
      '<div class="' + (ok ? 'feedback-ok' : 'feedback-no') + '">' + (ok ? '✓ 答对了' : '✗ 再记一下') + '</div>' +
      '<div class="word-term" style="margin-top:12px;font-size:clamp(24px,8vw,36px)">' + esc(w.term) + '</div>' +
      (w.phonetic ? '<div class="word-phonetic">' + esc(w.phonetic) + '</div>' : '') +
      '<div class="answer-line">' + (w.posCn ? esc(w.posCn) + '　' : '') + esc(w.meaning || '') + '</div>' +
      (s.lastInput && !ok ? '<div class="answer-line" style="opacity:.55">你写的是：' + esc(s.lastInput) + '</div>' : '') +
      '</div>' +
      '<button class="btn primary block" style="height:54px" data-act="nextQ">' +
      (s.index + 1 >= s.items.length ? '查看结果' : '下一个') + '</button>' +
      '</div>';
  }

  function vSummary() {
    const s = state.study;
    if (!s) return shell('<div class="empty small">没有进行中的练习</div>', { title: '练习', back: '#/home' });
    const wrong = s.results.filter(r => !r.ok);
    const meta = s.mode === 'review'
      ? { no: '大复习' }
      : (STAGE_META.find(m => m.mode === s.mode) || STAGE_META[0]);
    const levelNow = levelsOf(currentUser().id).find(l => l.level === s.level) || {};

    const wrongRows = ((s.mode === 'd1' || s.mode === 'd2') && wrong.length)
      ? '<div class="list" style="margin-top:18px;text-align:left">' +
        wrong.map(r => {
          const w = wordById(r.wid);
          if (!w) return '';
          return '<label class="list-item" style="cursor:pointer">' +
            '<input type="checkbox" class="pickKey" data-wid="' + r.wid + '" checked style="width:18px;height:18px;flex:none;accent-color:#16161a">' +
            '<div class="grow"><div style="font-weight:650;font-size:15px">' + esc(w.term) + '</div>' +
            '<div class="sub">' + esc(w.meaning || '') + '</div></div></label>';
        }).join('') +
        '</div>' +
        '<p class="tiny muted" style="text-align:left;margin:10px 2px 0">勾选的词会加入重点单词，Day 3 只考这些。</p>'
      : '';

    return '<div class="app"><div class="page"><div style="text-align:center;padding:34px 0 0">' +
      '<img src="assets/dog-happy.png" alt="" class="dog-deco" style="width:172px">' +
      '<h2 style="margin:8px 0 4px;font-size:22px;letter-spacing:-.4px">' +
      (wrong.length ? meta.no + ' 练完了' : meta.no + ' 全部答对') + '</h2>' +
      '<p class="muted small">答对 ' + (s.results.length - wrong.length) + ' / ' + s.results.length + '</p>' +
      (s.mode === 'd3' && levelNow.completed ? '<p class="small" style="margin-top:10px;font-weight:650">★ 第 ' + s.level + ' 关已通关</p>' : '') +
      '</div>' +
      wrongRows +
      '<div style="height:24px"></div>' +
      '<button class="btn primary block" style="height:54px" data-act="finishStage">完成</button>' +
      '</div></div>';
  }

  /* ---------- 日历打卡 ---------- */

  function calCard(userId) {
    const db = loadDB();
    const now = new Date();
    const base = new Date(now.getFullYear(), now.getMonth() + state.cal, 1);
    const year = base.getFullYear();
    const month = base.getMonth();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const firstDay = new Date(year, month, 1).getDay();

    const today = todayStr();
    const doneSet = new Set(
      db.logs.filter(l => l.userId === userId && l.reviews > 0).map(l => l.date)
    );

    const prefix = year + '-' + pad2(month + 1) + '-';
    let cells = '';
    for (let i = 0; i < firstDay; i++) cells += '<div class="cal-cell empty"></div>';

    let monthCount = 0;
    for (let d = 1; d <= daysInMonth; d++) {
      const ds = prefix + pad2(d);
      const isDone = doneSet.has(ds);
      const isToday = ds === today;
      const isFuture = ds > today;
      if (isDone) monthCount++;
      cells += '<div class="cal-cell' +
        (isDone ? ' done' : '') +
        (isToday ? ' today' : '') +
        (isFuture ? ' future' : '') +
        '">' + d + '</div>';
    }

    const streak = streakOf(userId);
    const isNow = state.cal === 0;

    return '<div class="cal-card">' +
      '<img class="cal-dog" src="assets/dog-sleep.png" alt="">' +
      '<div class="cal-head">' +
      '<div class="cal-month">' + year + ' 年 ' + (month + 1) + ' 月' +
      (isNow ? '<span class="sub">今天 ' + today.slice(5).replace('-', '.') + '</span>' : '') +
      '</div>' +
      '<div class="cal-nav">' +
      '<button data-act="calPrev" aria-label="上个月">‹</button>' +
      '<button data-act="calNext" aria-label="下个月"' + (isNow ? ' disabled' : '') + '>›</button>' +
      '</div></div>' +
      '<div class="cal-week">' + ['日', '一', '二', '三', '四', '五', '六'].map(w => '<span>' + w + '</span>').join('') + '</div>' +
      '<div class="cal-grid">' + cells + '</div>' +
      '<div class="cal-foot">' +
      '<span>本月打卡 <b>' + monthCount + '</b> 天</span>' +
      '<span>连续 <b>' + streak + '</b> 天</span>' +
      '</div></div>';
  }

  /* ---------- 统计 ---------- */
  function vStats() {
    const u = currentUser();
    const st = statsOf(u.id);
    const days = last7(u.id);
    const max = Math.max(1, ...days.map(d => d.count));

    const bars = days.map(d => {
      const h = d.count ? Math.max(6, Math.round((d.count / max) * 100)) : 2;
      return '<div class="col">' +
        '<div class="lb" style="margin-bottom:auto">' + (d.count || '') + '</div>' +
        '<div class="bar' + (d.count ? '' : ' zero') + '" style="height:' + h + '%"></div>' +
        '<div class="lb">' + weekdayCn(d.date) + '</div></div>';
    }).join('');

    const total = st.total;
    const pM = total ? (st.mastered / total) * 360 : 0;
    const pL = total ? (st.learning / total) * 360 : 0;
    const donutBg = total
      ? 'conic-gradient(#16161a 0deg ' + pM + 'deg, #8a8a92 ' + pM + 'deg ' + (pM + pL) + 'deg, #e2e2de ' + (pM + pL) + 'deg 360deg)'
      : 'conic-gradient(var(--fill-2) 0deg 360deg)';

    const body =
      calCard(u.id) +
      '<div class="grid-3" style="margin-bottom:14px">' +
      '<div class="stat-mini"><div class="n">' + total + '</div><div class="t">总词数</div></div>' +
      '<div class="stat-mini"><div class="n">' + st.streak + '</div><div class="t">连续天数</div></div>' +
      '<div class="stat-mini"><div class="n">' + st.todayDone + '</div><div class="t">今日练习</div></div>' +
      '</div>' +
      '<div class="card card-pad" style="margin-bottom:14px">' +
      '<div class="between" style="margin-bottom:12px"><span style="font-weight:750">近 7 天</span>' +
      '<span class="small muted">' + st.doneLevels + ' / ' + st.levels + ' 关通关</span></div>' +
      '<div class="chart">' + bars + '</div></div>' +
      '<div class="card card-pad">' +
      '<div style="font-weight:750;margin-bottom:16px">掌握情况</div>' +
      '<div class="donut-wrap">' +
      '<div class="donut" style="background:' + donutBg + '"></div>' +
      '<div class="legend">' +
      '<div><span class="dot" style="background:#16161a"></span>已通关 ' + st.mastered + '</div>' +
      '<div><span class="dot" style="background:#8a8a92"></span>练习中 ' + st.learning + '</div>' +
      '<div><span class="dot" style="background:#e2e2de"></span>未开始 ' + st.fresh + '</div>' +
      '</div></div>' +
      (st.keys ? '<div class="tiny muted" style="margin-top:16px">重点单词共 ' + st.keys + ' 个</div>' : '') +
      '</div>';

    return shell(body, { title: '统计', tab: 'stats' });
  }

  /* ---------- 我的 ---------- */
  function vMe() {
    const u = currentUser();
    const prefs = prefsOf(u.id);
    const st = statsOf(u.id);

    const body =
      '<div class="card card-pad" style="margin-bottom:6px;display:flex;align-items:center;gap:14px">' +
      '<img src="assets/dog-badge.png" alt="" style="width:52px;height:52px;border-radius:50%;border:1px solid var(--line)">' +
      '<div><div style="font-weight:750;font-size:16px">' +
      esc(u.phone.replace(/(\d{3})\d{4}(\d{4})/, '$1****$2')) + '</div>' +
      '<div class="small muted" style="margin-top:3px">已收录 ' + st.total + ' 个单词 · ' + st.levels + ' 关</div></div></div>' +

      '<div class="section-title">应用</div>' +
      '<div class="list">' +
      (isStandalone()
        ? '<div class="list-item"><div class="grow">已经是应用模式' +
          '<div class="sub">当前就是从桌面 / 手机主屏打开的</div></div></div>'
        : '<button class="list-item" data-act="modalInstall"><div class="grow">装到手机主屏 / 电脑桌面' +
          '<div class="sub">手机扫码打开，再添加到主屏幕</div></div><span class="val arrow"></span></button>') +
      '</div>' +

      '<div class="section-title">学习</div>' +
      '<div class="list">' +
      '<button class="list-item" data-act="modalCap"><div class="grow">每关单词数' +
      '<div class="sub">一关收满这么多个词，就自动开下一关</div></div>' +
      '<span class="val">' + prefs.levelSize + ' 个</span></button>' +
      '</div>' +

      '<div class="section-title">数据</div>' +
      '<div class="list">' +
      '<button class="list-item" data-act="exportData"><div class="grow">导出备份' +
      '<div class="sub">存成 .json，换设备时可导入</div></div><span class="val arrow"></span></button>' +
      '<button class="list-item" data-act="importData"><div class="grow">导入备份' +
      '<div class="sub">从 .json 备份恢复</div></div><span class="val arrow"></span></button>' +
      '<button class="list-item" data-act="clearAll"><div class="grow">清空全部单词' +
      '<div class="sub">删除所有单词和练习记录</div></div><span class="val arrow"></span></button>' +
      '</div>' +

      '<div class="section-title">关于</div>' +
      '<div class="list">' +
      '<div class="list-item"><div class="grow">边贝边记<div class="sub">本地版 · 米色 + 黑白边牧</div></div></div>' +
      '<button class="list-item" data-act="signOut"><div class="grow">退出登录' +
      '<div class="sub">数据仍保留在这台设备上</div></div><span class="val arrow"></span></button>' +
      '</div>' +

      '<p class="tiny muted" style="text-align:center;margin:26px 0 0;line-height:1.9">' +
      '当前数据只存在这台设备上。<br>接入云端后，电脑和手机会自动保持一致。</p>';

    return shell(body, { title: '我的', tab: 'me' });
  }

  /* ---------- 弹层 ---------- */
  function renderModal() {
    const m = state.modal;
    if (!m) return '';
    const u = currentUser();
    let inner = '';

    if (m.type === 'editWord') {
      const w = m.wordId ? wordById(m.wordId) : null;
      inner = '<h3>' + (w ? '编辑单词' : '添加单词') + '</h3>' +
        '<form data-form="word" data-id="' + (w ? w.id : '') + '" class="stack">' +
        '<input class="field" name="term" placeholder="单词" value="' + esc(w ? w.term : '') + '" maxlength="40">' +
        '<input class="field" name="phonetic" placeholder="音标" value="' + esc(w ? w.phonetic : '') + '" maxlength="60">' +
        '<input class="field" name="posCn" placeholder="词性，如 动词 / 名词" value="' + esc(w ? w.posCn : '') + '" maxlength="40">' +
        '<input class="field" name="meaning" placeholder="中文释义" value="' + esc(w ? w.meaning : '') + '" maxlength="120">' +
        '<textarea class="field" name="example" placeholder="例句（可不填）" style="min-height:76px">' + esc(w ? w.example : '') + '</textarea>' +
        '<button class="btn primary block" type="submit">保存</button>' +
        (w ? '<button class="btn soft block" type="button" data-act="relookup" data-id="' + w.id + '">重新查词，更新释义</button>' : '') +
        (w ? '<button class="btn danger block" type="button" data-act="deleteWord" data-id="' + w.id + '">删除这个单词</button>' : '') +
        '</form>';
    } else if (m.type === 'import') {
      inner = '<h3>批量导入</h3>' +
        '<form data-form="import" class="stack">' +
        '<div class="tiny muted" style="line-height:1.8">' +
        '每行一个单词，列之间用 <b>Tab</b>（从 Excel 直接复制就是）或 <b>|</b> 分隔：<br>' +
        '<code style="font-size:12px">abandon | 放弃 | /əˈbændən/</code><br>' +
        '只有单词也能导入，会自动补全词性和释义。</div>' +
        '<textarea class="field" name="text" placeholder="在这里粘贴，或者从下面选一个 csv/txt 文件"></textarea>' +
        '<input type="file" id="importFile" accept=".csv,.txt,.tsv" style="font-size:13px">' +
        '<button class="btn primary block" type="submit">开始导入</button>' +
        '</form>';
    } else if (m.type === 'cap') {
      inner = '<h3>每关单词数</h3>' +
        '<form data-form="cap" class="stack">' +
        '<input class="field" name="n" type="number" min="5" max="200" value="' + prefsOf(u.id).levelSize + '">' +
        '<div class="tiny muted">一关收满这么多个词后，下一个词会自动进入新的关。</div>' +
        '<button class="btn primary block" type="submit">保存</button></form>';
    } else if (m.type === 'install') {
      const url = lanUrl();
      const qr = 'https://api.qrserver.com/v1/create-qr-code/?size=180x180&margin=1&data=' + encodeURIComponent(url);
      inner = '<h3>装到主屏 / 桌面</h3>' +
        '<div style="text-align:center;padding:2px 0 0">' +
        '<img src="' + qr + '" alt="手机扫码打开" onerror="this.remove()" ' +
        'style="width:170px;height:170px;border-radius:14px;background:var(--fill)">' +
        '<div class="tiny muted" style="margin-top:8px">手机先连上和电脑同一个 WiFi，再扫这个码</div>' +
        '<div class="small" style="margin-top:4px;word-break:break-all">' + esc(url) + '</div>' +
        '<div class="tiny muted" style="margin-top:6px;line-height:1.7">扫了打不开，就是手机不在同一个 WiFi（或电脑换了网络，地址会变）。</div>' +
        '<button class="btn sm ghost" data-act="copyUrl" data-url="' + esc(url) + '" style="margin-top:8px">复制地址</button>' +
        '</div>' +
        '<div class="install-steps">' +
        '<div class="step-row"><b>iPhone</b><span>Safari 打开 → 底部「分享」→ 添加到主屏幕</span></div>' +
        '<div class="step-row"><b>安卓</b><span>Chrome 打开 → 右上角 ⋮ → 添加到主屏幕</span></div>' +
        '<div class="step-row"><b>电脑</b><span>Chrome 地址栏右侧的安装小图标，或点下面的按钮</span></div>' +
        '</div>' +
        (installPrompt
          ? '<button class="btn primary block" style="margin-top:16px" data-act="doInstall">直接安装到这台设备</button>'
          : '<p class="tiny muted" style="margin-top:14px;line-height:1.8">这个浏览器暂时没给安装按钮，按上面的步骤手动加也一样。</p>');
    } else if (m.type === 'levels') {
      const ls = levelsOf(u.id);
      inner = '<h3>选择关卡</h3><div class="list">' +
        ls.map(l => '<button class="list-item" data-act="pickLevel" data-level="' + l.level + '">' +
          '<div class="grow"><div style="font-weight:650">第 ' + l.level + ' 关' +
            (l.completed ? ' <span class="pill solid">已通关</span>' : (levelReady(u.id, l.level) ? '' : ' <span class="pill">攒词中</span>')) + '</div>' +
          '<div class="sub">' + l.total + ' 词 · Day1 ' + l.d1 + '/' + l.total + ' · Day2 ' + l.d2 + '/' + l.total + '</div></div>' +
          (l.level === state.level ? '<span class="val">当前</span>' : '<span class="val arrow"></span>') +
          '</button>').join('') +
        '</div>';
    }

    return '<div class="sheet-mask" data-act="mask"><div class="sheet" data-stop="1">' +
      '<button class="icon-btn" data-act="closeModal" style="margin-left:auto;display:flex;color:var(--muted)">' + ICON.closed + '</button>' +
      inner + '</div></div>';
  }

  /* ================= 10. 渲染与交互 ================= */

  let authMode = 'login';
  let lastHash = null;

  function render() {
    loadDB();
    const u = currentUser();
    if (!u) { $('#app').innerHTML = vAuth(authMode); lastHash = null; return; }

    const y = window.scrollY;
    const hash = location.hash || '#/home';
    const key = hash.replace(/^#\/?/, '').split('/')[0] || 'home';
    state.page = key;

    if (key === 'study') { $('#app').innerHTML = vStudy(); return; }

    let page = '';
    if (key === 'all') page = vAll();
    else if (key === 'stats') page = vStats();
    else if (key === 'me') page = vMe();
    else page = vHome();

    const changed = lastHash !== hash;
    lastHash = hash;
    $('#app').innerHTML = page + renderModal();
    if (changed) window.scrollTo(0, 0);
    else window.scrollTo(0, y);
  }

  function go(to) {
    if (location.hash === to) render();
    else location.hash = to;
  }

  function focusComposer() {
    const el = $('#composerInput');
    if (el) el.focus();
  }

  /* ---------- 录入 ---------- */
  function parseComposer(raw) {
    const s = String(raw || '').trim();
    const m = s.match(/^([^|]+)\|(.+)$/);
    if (m) return { term: normalizeTerm(m[1]), meaning: m[2].trim(), manual: true };
    return { term: normalizeTerm(s), meaning: '', manual: false };
  }

  function submitWord(raw) {
    const u = currentUser();
    const { term, meaning, manual } = parseComposer(raw);
    if (!term) return;
    if (!/^[A-Za-z][A-Za-z'\-.\s]{0,39}$/.test(term)) { toast('只支持英文单词'); return; }

    const exist = allWords(u.id).find(w => w.term.toLowerCase() === term.toLowerCase());
    if (exist) {
      state.level = exist.level || 1;
      go('#/home');
      render();
      toast('「' + term + '」已经在第 ' + (exist.level || 1) + ' 关了');
      return;
    }

    const lv = targetLevel(u.id);
    state.level = lv;
    const pref = prefsOf(u.id);
    if (!pref.startDate) { pref.startDate = todayStr(); saveDB(); }
    const w = addWord(u.id, lv, { term, meaning, pending: !manual });
    render();
    focusComposer();
    if (!manual) lookupAndFill(w.id, term);
  }

  /* ---------- 阶段练习 ---------- */

  function startStage(level, stage, force) {
    const u = currentUser();
    const ls = levelsOf(u.id);
    const l = ls.find(x => x.level === level);
    if (!l || !l.total) { toast('第 ' + level + ' 关还没有单词'); return; }

    if (!force) {
      if (stage === 2 && l.d1 < l.total) { toast('先把第 ' + level + ' 关的 Day 1 做完'); return; }
      if (stage === 3 && l.d2 < l.total) { toast('先把第 ' + level + ' 关的 Day 2 做完'); return; }
    }

    const ws = wordsInLevel(u.id, level);
    let items = [];
    if (force) items = ws.slice();
    else if (stage === 1) items = ws.filter(w => (w.stage || 0) < 1);
    else if (stage === 2) items = ws.filter(w => (w.stage || 0) < 2);
    else items = ws.filter(w => w.key && (w.stage || 0) < 3);

    if (!items.length) {
      if (stage === 3) toast('这一关没有需要考的重点词');
      else toast('这一关的这个阶段已经做完了');
      return;
    }

    state.study = {
      mode: 'd' + stage, level,
      items: items.map(w => w.id),
      index: 0,
      phase: 'ask',
      reveal: false,
      results: [],
      lastOk: false,
      lastInput: '',
      startedAt: Date.now(),
    };
    go('#/study');
  }

  /** 每周大复习：把这周错过的词打乱重考 */
  function startReview() {
    const u = currentUser();
    const errs = weekErrWords(u.id);
    if (!errs.length) { toast('这周还没有错过的词'); return; }
    const items = errs.slice().sort(() => Math.random() - .5).slice(0, 30);
    state.study = {
      mode: 'review', level: 0,
      items: items.map(w => w.id),
      index: 0,
      phase: 'ask',
      reveal: false,
      results: [],
      lastOk: false,
      lastInput: '',
      startedAt: Date.now(),
    };
    go('#/study');
  }

  function normAns(s) {
    return String(s || '').toLowerCase()
      .replace(/[^a-z0-9'\- ]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  const POS_ALIAS = {
    '名词': 'noun', 'noun': 'noun', 'n': 'noun',
    '动词': 'verb', 'verb': 'verb', 'v': 'verb', '及物动词': 'verb', '不及物动词': 'verb',
    '形容词': 'adj', 'adjective': 'adj', 'adj': 'adj', 'a': 'adj',
    '副词': 'adv', 'adverb': 'adv', 'adv': 'adv',
    '介词': 'prep', 'preposition': 'prep', 'prep': 'prep',
    '代词': 'pron', 'pronoun': 'pron', 'pron': 'pron',
    '连词': 'conj', 'conjunction': 'conj', 'conj': 'conj',
    '数词': 'num', '感叹词': 'interj', 'interjection': 'interj',
    '限定词': 'det', '冠词': 'art', 'article': 'art',
  };

  function normPos(s) {
    const t = String(s || '').toLowerCase().trim().replace(/\./g, '').replace(/\s+/g, ' ');
    return POS_ALIAS[t] || t;
  }

  function posOptions(w) {
    return String(w.posCn || '')
      .split('/')
      .map(s => normPos(s))
      .filter(Boolean);
  }

  function finishAnswer(ok, input) {
    const s = state.study;
    const w = wordById(s.items[s.index]);
    if (!w) { s.index += 1; s.phase = 'ask'; s.reveal = false; render(); return; }

    s.results.push({ wid: w.id, ok });
    s.lastOk = ok;
    s.lastInput = input || '';

    const today = todayStr();

    if (s.mode === 'review') {
      // 大复习只补记忆，不改关卡进度
      if (!ok) w.errAt = today;
      applyGrade(w, ok ? 5 : 1, today);
    } else if (s.mode === 'd1') {
      w.stage = Math.max(w.stage || 0, 1);
      if (!ok) { w.errS1 = true; w.errAt = today; }
      applyGrade(w, ok ? 4 : 1, today);
    } else if (s.mode === 'd2') {
      w.stage = Math.max(w.stage || 0, 2);
      if (!ok) { w.errS2 = true; w.errAt = today; }
      applyGrade(w, ok ? 5 : 1, today);
    } else {
      if (ok) w.stage = Math.max(w.stage || 0, 3);
      else w.errAt = today;
      applyGrade(w, ok ? 5 : 1, today);
    }

    logReview(currentUser().id, ok ? 5 : 1);
    saveDB();

    s.phase = 'feedback';
    render();
  }

  function nextQ() {
    const s = state.study;
    s.index += 1;
    s.phase = 'ask';
    s.reveal = false;
    s.lastOk = false;
    s.lastInput = '';
    render();
  }

  function finishStage() {
    const s = state.study;
    if (!s) { go('#/home'); return; }
    const u = currentUser();

    if (s.mode === 'review') {
      prefsOf(u.id).lastBigReview = todayStr();
      saveDB();
      state.study = null;
      go('#/home');
      render();
      toast('大复习完成，这些词记得更牢了');
      return;
    }

    if (s.mode !== 'd3') {
      document.querySelectorAll('.pickKey').forEach(cb => {
        const w = wordById(cb.dataset.wid);
        if (w) w.key = !!cb.checked;
      });
      saveDB();
    }

    const lv = s.level;
    const mode = s.mode;
    state.study = null;
    go('#/home');
    render();

    const l = levelsOf(u.id).find(x => x.level === lv);
    if (l && l.completed) toast('第 ' + lv + ' 关过关了');
    else if (mode === 'd1') toast('第 ' + lv + ' 关 Day 1 完成');
    else if (mode === 'd2') toast('第 ' + lv + ' 关 Day 2 完成');
  }

  /* ---------- 朗读 ---------- */
  function speakWord(id) {
    const w = wordById(id);
    if (!w) return;
    if (w.audio) {
      try {
        const a = new Audio(w.audio);
        const p = a.play();
        if (p && p.catch) p.catch(() => tts(w.term));
        return;
      } catch (e) { /* 落 TTS */ }
    }
    tts(w.term);
  }

  function tts(text) {
    if (!('speechSynthesis' in window)) { toast('当前浏览器不支持朗读'); return; }
    try {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'en-US';
      u.rate = 0.85;
      const voices = window.speechSynthesis.getVoices();
      const v = voices.find(x => /en[-_]US|en[-_]GB/i.test(x.lang)) || voices[0];
      if (v) u.voice = v;
      window.speechSynthesis.speak(u);
    } catch (e) { toast('朗读失败'); }
  }

  /* ---------- 导出 / 导入 ---------- */
  function exportData() {
    const u = currentUser();
    const db = loadDB();
    const payload = {
      app: 'wordisle', version: 3, exportedAt: new Date().toISOString(),
      user: { phone: u.phone, created: u.created },
      words: allWords(u.id),
      logs: db.logs.filter(l => l.userId === u.id),
      prefs: db.prefs[u.id] || {},
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = '边贝边记备份-' + todayStr() + '.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    toast('已导出');
  }

  function importBackup(file) {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const data = JSON.parse(String(reader.result));
        if (!data || data.app !== 'wordisle') throw new Error('不是边贝边记的备份文件');
        const u = currentUser();
        const db = loadDB();
        let added = 0;
        (data.words || []).forEach(w => {
          if (db.words.some(x => x.id === w.id)) return;
          db.words.push(Object.assign({}, w, { userId: u.id }));
          added++;
        });
        (data.logs || []).forEach(l => {
          const exist = db.logs.find(x => x.userId === u.id && x.date === l.date);
          if (exist) exist.reviews += l.reviews || 0;
          else db.logs.push(Object.assign({}, l, { userId: u.id }));
        });
        saveDB();
        toast('已导入 ' + added + ' 个单词');
        render();
      } catch (e) {
        toast('导入失败：' + e.message);
      }
    };
    reader.readAsText(file);
  }

  /* ---------- 单词右键 / 长按菜单 ---------- */

  document.addEventListener('contextmenu', function (e) {
    const row = e.target.closest ? e.target.closest('.word-row') : null;
    if (!row || !row.dataset.id) return;
    e.preventDefault();
    openCtx(row.dataset.id, e.clientX, e.clientY);
  });

  let lpTimer = null;
  let lpFrom = null;

  function clearLp() {
    if (lpTimer) clearTimeout(lpTimer);
    lpTimer = null;
  }

  document.addEventListener('pointerdown', function (e) {
    if (e.pointerType === 'mouse') return;
    const row = e.target.closest ? e.target.closest('.word-row') : null;
    if (!row || !row.dataset.id) return;
    const id = row.dataset.id;
    lpFrom = { x: e.clientX, y: e.clientY };
    clearLp();
    lpTimer = setTimeout(function () {
      lpTimer = null;
      openCtx(id, e.clientX, e.clientY);
      if (navigator.vibrate) navigator.vibrate(12);
    }, 480);
  });

  document.addEventListener('pointermove', function (e) {
    if (!lpFrom || !lpTimer) return;
    if (Math.abs(e.clientX - lpFrom.x) > 10 || Math.abs(e.clientY - lpFrom.y) > 10) clearLp();
  });

  ['pointerup', 'pointercancel', 'scroll'].forEach(function (t) {
    document.addEventListener(t, function () {
      clearLp();
      lpFrom = null;
    }, true);
  });

  document.addEventListener('click', function (e) {
    const btn = e.target.closest ? e.target.closest('[data-ctx]') : null;
    if (!btn) {
      if (ctxEl && !(e.target.closest && e.target.closest('.ctx-menu'))) closeCtx();
      return;
    }
    const id = ctxEl ? ctxEl.dataset.id : null;
    if (!id) return;
    const what = btn.dataset.ctx;
    if (what === 'speak') {
      closeCtx();
      speakWord(id);
    } else if (what === 'edit') {
      closeCtx();
      state.modal = { type: 'editWord', wordId: id };
      render();
    } else if (what === 'del') {
      ctxAskDelete(id);
    } else if (what === 'no') {
      closeCtx();
    } else if (what === 'yes') {
      ctxDoDelete(id);
    }
  });

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') closeCtx();
  });

  window.addEventListener('hashchange', closeCtx);
  window.addEventListener('resize', closeCtx);
  document.addEventListener('scroll', closeCtx, true);

  /* ---------- 点击事件 ---------- */
  document.addEventListener('click', function (e) {
    const el = e.target.closest('[data-act]');
    if (!el) return;
    const act = el.dataset.act;

    if (act === 'mask') {
      if (e.target.closest('[data-stop]')) return;
      state.modal = null;
      render();
      return;
    }

    switch (act) {
      case 'go': {
        e.preventDefault();
        state.modal = null;
        go(el.dataset.to);
        break;
      }
      case 'authMode': { e.preventDefault(); authMode = el.dataset.mode; render(); break; }
      case 'taskTap': {
        const lv = Number(el.dataset.level);
        const st = Number(el.dataset.stage);
        if (el.dataset.locked === '1') {
          toast('先做完第 ' + Math.max(1, lv - 1) + ' 关的 Day 1');
          return;
        }
        startStage(lv, st, false);
        break;
      }
      case 'startReview': { startReview(); break; }
      case 'sealLevel': {
        const lv = Number(el.dataset.level);
        const uu = currentUser();
        if (!uu) break;
        sealLevel(uu.id, lv);
        state.level = lv;
        render();
        toast('第 ' + lv + ' 关就按现在的词开始啦');
        break;
      }
      case 'calPrev': { state.cal -= 1; render(); break; }
      case 'calNext': { if (state.cal < 0) state.cal += 1; render(); break; }
      case 'switchLevel': {
        state.modal = { type: 'levels' };
        render();
        break;
      }
      case 'pickLevel': {
        state.level = Number(el.dataset.level);
        state.modal = null;
        render();
        break;
      }
      case 'reveal': {
        const s = state.study;
        if (!s || s.reveal) return;
        s.reveal = true;
        render();
        break;
      }
      case 'd1self': {
        finishAnswer(el.dataset.ok === '1', '');
        break;
      }
      case 'nextQ': { nextQ(); break; }
      case 'playAudio': {
        e.stopPropagation();
        speakWord(el.dataset.id);
        break;
      }
      case 'speak': {
        e.stopPropagation();
        speakWord(el.dataset.id);
        break;
      }
      case 'quitStudy': {
        if (!state.study) { go('#/home'); break; }
        if (confirm('结束这次练习？已经答过的会保存。')) {
          state.study = null;
          go('#/home');
        }
        break;
      }
      case 'finishStage': { finishStage(); break; }
      case 'closeModal': { state.modal = null; render(); break; }
      case 'editWord': {
        e.stopPropagation();
        state.modal = { type: 'editWord', wordId: el.dataset.id };
        render();
        break;
      }
      case 'modalImport': { state.modal = { type: 'import' }; render(); break; }
      case 'modalCap': { state.modal = { type: 'cap' }; render(); break; }
      case 'modalInstall': { state.modal = { type: 'install' }; render(); break; }
      case 'doInstall': {
        if (!installPrompt) { toast('这个浏览器没给安装按钮，按上面的步骤手动加'); break; }
        const p = installPrompt;
        installPrompt = null;
        state.modal = null;
        p.prompt();
        render();
        break;
      }
      case 'copyUrl': {
        const url = el.dataset.url || '';
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(url)
            .then(() => toast('已复制'))
            .catch(() => toast('复制失败，手动记一下这个地址'));
        } else {
          toast(url);
        }
        break;
      }
      case 'relookup': {
        const wid = el.dataset.id;
        const w0 = wordById(wid);
        if (!w0) break;
        toast('正在重新查词…');
        apiLookup(w0.term).then(d => {
          if (!d) { toast('没查到，检查一下网络'); return; }
          const w = wordById(wid);
          if (!w) return;
          w.phonetic = d.phonetic || w.phonetic;
          w.meaning = d.meaning || w.meaning;
          w.posCn = d.posCn || w.posCn;
          w.audio = d.audio || w.audio;
          w.en = d.en || w.en;
          w.pending = false;
          saveDB();
          toast('已更新');
          render();
        });
        break;
      }
      case 'deleteWord': {
        if (confirm('删除这个单词？')) {
          deleteWord(el.dataset.id);
          state.modal = null;
          render();
          toast('已删除');
        }
        break;
      }
      case 'exportData': { exportData(); break; }
      case 'importData': {
        const inp = document.createElement('input');
        inp.type = 'file';
        inp.accept = '.json';
        inp.onchange = () => { if (inp.files[0]) importBackup(inp.files[0]); };
        inp.click();
        break;
      }
      case 'clearAll': {
        if (confirm('清空全部单词和练习记录？无法恢复。')) {
          const u = currentUser();
          const db = loadDB();
          db.words = db.words.filter(w => w.userId !== u.id);
          db.logs = db.logs.filter(l => l.userId !== u.id);
          saveDB();
          state.level = 1;
          toast('已清空');
          go('#/home');
          render();
        }
        break;
      }
      case 'signOut': {
        if (confirm('退出登录？数据仍保留在这台设备上。')) {
          signOut();
          authMode = 'login';
          go('#/home');
          render();
        }
        break;
      }
    }
  });

  /* ---------- 表单 ---------- */
  document.addEventListener('submit', async function (e) {
    const form = e.target;
    const kind = form.dataset.form;
    if (!kind) return;
    e.preventDefault();
    const fd = new FormData(form);
    const u = currentUser();

    if (kind === 'login' || kind === 'reg') {
      const phone = normalizePhone(fd.get('phone'));
      const pw = String(fd.get('pw') || '');
      if (kind === 'reg' && pw !== String(fd.get('pw2') || '')) { toast('两次密码不一致'); return; }
      const r = kind === 'reg' ? await signUp(phone, pw) : await signIn(phone, pw);
      if (!r.ok) { toast(r.msg || '操作失败'); return; }
      toast(kind === 'reg' ? '注册成功，输入第一个单词吧' : '登录成功');
      state.level = currentLevelOf(currentUser().id);
      location.hash = '#/home';
      render();
      return;
    }

    if (kind === 'add') {
      const raw = String(fd.get('term') || '');
      if (!raw.trim()) return;
      submitWord(raw);
      return;
    }

    if (kind === 'answer' || kind === 'answer3') {
      const s = state.study;
      if (!s || s.phase === 'feedback') return;
      const w = wordById(s.items[s.index]);
      if (!w) return;

      const ans = String(fd.get('ans') || '').trim();
      if (!ans) { toast('先写点什么'); return; }

      const okWord = normAns(ans) === normAns(w.term);

      if (kind === 'answer3') {
        const posIn = normPos(fd.get('pos'));
        const opts = posOptions(w);
        const okPos = !opts.length ? true : (posIn ? opts.indexOf(posIn) > -1 : false);
        finishAnswer(okWord && okPos, ans + (posIn ? ' · ' + String(fd.get('pos') || '') : ''));
      } else {
        finishAnswer(okWord, ans);
      }
      return;
    }

    if (kind === 'word') {
      const id = form.dataset.id;
      const data = {
        term: normalizeTerm(fd.get('term')),
        phonetic: fd.get('phonetic'),
        posCn: fd.get('posCn'),
        meaning: fd.get('meaning'),
        example: fd.get('example'),
      };
      if (!data.term) { toast('单词不能为空'); return; }
      if (id) { updateWord(id, data); toast('已保存'); }
      else { addWord(u.id, targetLevel(u.id), data); toast('已添加'); }
      state.modal = null;
      render();
      return;
    }

    if (kind === 'import') {
      const rows = parseRows(fd.get('text'));
      if (!rows.length) { toast('没解析到单词'); return; }
      const size = prefsOf(u.id).levelSize;
      if (!prefsOf(u.id).startDate) prefsOf(u.id).startDate = todayStr();
      const existing = new Set(allWords(u.id).map(w => w.term.toLowerCase()));
      let level = targetLevel(u.id);
      let count = wordsInLevel(u.id, level).length;
      let added = 0, skipped = 0;
      rows.forEach(r => {
        const key = r.term.toLowerCase();
        if (existing.has(key)) { skipped++; return; }
        existing.add(key);
        if (count >= size) { level += 1; count = 0; }
        const w = addWord(u.id, level, r);
        count += 1;
        added += 1;
        if (!r.meaning) lookupAndFill(w.id, r.term);
      });
      state.modal = null;
      state.level = targetLevel(u.id);
      render();
      toast('导入 ' + added + ' 个' + (skipped ? '，跳过重复 ' + skipped + ' 个' : ''));
      return;
    }

    if (kind === 'cap') {
      let n = parseInt(fd.get('n'), 10);
      if (!n || n < 5) n = 5;
      if (n > 200) n = 200;
      prefsOf(u.id).levelSize = n;
      saveDB();
      state.modal = null;
      render();
      toast('每关 ' + n + ' 个词');
      return;
    }
  });

  document.addEventListener('change', function (e) {
    if (e.target.id === 'importFile' && e.target.files && e.target.files[0]) {
      const reader = new FileReader();
      reader.onload = () => {
        const ta = $('textarea[name="text"]');
        if (ta) { ta.value = String(reader.result); toast('已读取文件'); }
      };
      reader.readAsText(e.target.files[0]);
    }
  });

  document.addEventListener('input', function (e) {
    if (e.target.id === 'allSearch') {
      if (e.isComposing) return;
      state.query = e.target.value;
      const caret = e.target.selectionStart;
      render();
      const el = $('#allSearch');
      if (el) { el.focus(); try { el.setSelectionRange(caret, caret); } catch (err) {} }
    }
  });

  /* ---------- Service Worker ---------- */
  function registerSW() {
    if (!('serviceWorker' in navigator)) return;
    const host = location.hostname;
    if (location.protocol !== 'https:' && host !== 'localhost' && host !== '127.0.0.1') return;

    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', function () {
      if (reloaded) return;
      reloaded = true;
      setTimeout(function () { location.reload(); }, 60);
    });

    navigator.serviceWorker.register('./sw.js').then(function (reg) {
      try { reg.update(); } catch (e) {}
    }).catch(() => {});
  }

  /* ================= 11. 启动 ================= */

  function boot() {
    loadDB();
    const u = currentUser();
    if (u) state.level = 0;
    document.addEventListener('hashchange', render);
    render();
    registerSW();
    fetchLan();
    if ('speechSynthesis' in window) window.speechSynthesis.getVoices();
  }

  boot();
})();

