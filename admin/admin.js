(() => {
  'use strict';
  /* One admin for both sites: this file is identical in the two repos. */
  const SITES = {
    reham: {
      name: 'موقع رهام', repo: 'hawiyapage/reham', owner: 'hawiyapage',
      items: [
        ['.role li', 'نقطة'], ['.role', 'خبرة'], ['.tl', 'اهتمام'], ['.at li', 'مؤتمر'], ['.talks li', 'مشاركة'],
        ['.hours', 'رقم'], ['.proj', 'مشروع', { photo: ':scope > div' }], ['.cert', 'شهادة'], ['.slip-main .row a', 'زر'], ['.cta a', 'زر'], ['.reg', 'رخصة'],
        ['#interests, #community, #projects, #certifications', 'قسم'],
      ],
      skip: '.board, .top, canvas, button, #verdict, .hint',
      number: ['.tl .ring span', '.talks .k'],
      /* The section title follows the license block, unless someone rewrote it. */
      title: { of: '.reg', key: 'ek', shown: 'Education &amp; Professional Registration', hidden: 'Education' },
      css: '.layer.blur{opacity:0!important}.layer.sharp{clip-path:none!important}.top{position:absolute!important}',
    },
    heyam: {
      name: 'موقع هيام', repo: 'heyamalnowaiser/heyamalnowaiser.github.io', owner: 'heyamalnowaiser',
      items: [
        ['.its li', 'نقطة'], ['.suite', 'خبرة'], ['.step', 'خطوة'], ['.side > div', 'ميزة'], ['.pchips span', 'وسم'],
        ['.proj:not(.feat)', 'مشروع', { photo: ':scope' }], ['.chip', 'وسم'], ['.stack span:not(.bug)', 'أداة'], ['.rule', 'قاعدة'],
        ['.wins li', 'شهادة'], ['#contact .btn', 'زر', { gap: '6px' }], ['#education', 'قسم'],
      ],
      skip: 'nav, .console, button, #typed, #bubble, .bug, .ms, #sumtxt',
      number: ['.step .n'],
      css: 'nav{position:static!important}.its li .ck{background:var(--pass);border-color:var(--pass)}.its li .ck svg{stroke-dashoffset:0!important}.avatar img{animation:none!important}',
    },
  };
  const local = ['localhost', '127.0.0.1'].includes(location.hostname);
  const key = (local && new URLSearchParams(location.search).get('site')) || (location.hostname === 'heyamalnowaiser.github.io' ? 'heyam' : 'reham');
  const site = SITES[key];
  const API = `https://api.github.com/repos/${site.repo}`;
  const TOKEN = `site-admin:${site.repo}`;

  const $ = s => document.querySelector(s);
  const view = $('#view'), msg = $('#msg'), dlg = $('#dlg'), file = $('#file');
  const say = (t, cls = '') => { msg.textContent = t; msg.className = 'msg ' + cls; };
  const HELP = 'اضغطي على أي نص في الصفحة وعدّليه، أو اختاري عنصر عشان تضيفين مثله أو تحذفينه.';

  let doc, sha, lang = 'en', dirty = false, busy = false;
  let ar = null;                   // Map key -> Arabic html, or null when the site is English only
  const files = new Map();         // path -> { b64, url } waiting to be published
  const history = [];
  let hidden = [], hiddenSaved = '[]';   // blocks taken off the page; each leaves an empty <template data-hid> in its place
  let enText = new WeakMap(), item = null, host = null, seq = 0;

  /* ---------- the Arabic text lives in a JS object inside the page ---------- */
  const AR_HEAD = 'const AR = {';
  function readAr(html) {
    const at = html.indexOf(AR_HEAD); if (at < 0) return null;
    let i = at + AR_HEAD.length; const map = new Map();
    const ws = /(?:\s|,|\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)*/y, pair = /([A-Za-z_$][\w$]*)\s*:\s*(?:'((?:\\[\s\S]|[^'\\\n])*)'|"((?:\\[\s\S]|[^"\\\n])*)")/y;
    for (;;) {
      ws.lastIndex = i; ws.exec(html); i = ws.lastIndex || i;
      if (html[i] === '}') return { from: at + AR_HEAD.length, to: i, map };
      pair.lastIndex = i; const m = pair.exec(html);
      if (!m) throw new Error('ما قدرت أقرأ النص العربي في الصفحة.');
      map.set(m[1], unquote(m[2] ?? m[3])); i = pair.lastIndex;
    }
  }
  const unquote = s => s.replace(/\\(u\{([0-9a-f]+)\}|u([0-9a-f]{4})|x([0-9a-f]{2})|[\s\S])/gi, (_, c, a, b, x) =>
    a || b || x ? String.fromCodePoint(parseInt(a || b || x, 16)) : ({ n: '\n', t: '\t', r: '\r', '\n': '' }[c] ?? c));
  const quote = s => "'" + s.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\r?\n/g, '\\n').replace(/<\/(script)/gi, '<\\/$1').replace(/<!--/g, '<\\!--').replace(/\u2028|\u2029/g, ' ') + "'";
  function writeAr(html, map) {
    const cur = readAr(html);
    let same = cur.map.size === map.size; for (const [k, v] of map) if (cur.map.get(k) !== v) same = false;
    if (same) return html;
    const body = '\n' + [...map].map(([k, v]) => `    ${k}:${quote(v)}`).join(',\n') + '\n  ';
    const out = html.slice(0, cur.from) + body + html.slice(cur.to);
    const back = readAr(out).map;
    for (const [k, v] of map) if (back.get(k) !== v) throw new Error('النص العربي ما انحفظ صح، فما نشرت شي.');
    return out;
  }

  /* ---------- show the page (its own scripts never run here) ---------- */
  const EDIT_CSS = `.rv,.reveal,.step{opacity:1!important;transform:none!important}html{scroll-behavior:auto!important}
    [data-adm-on]{outline:3px solid #1f5fd6!important;outline-offset:4px}
    [contenteditable]{outline:2px dashed #1f5fd6!important;outline-offset:4px;cursor:text;min-width:1ch}
    a,button{cursor:default}`;
  function show(html, scroll = 0) {
    return new Promise(done => {
      const parsed = readAr(html); ar = parsed ? parsed.map : null;
      const inert = html.replace(/<script(?=[\s>])/gi, '<script data-adm-type type="text/plain"');
      view.onload = () => {
        doc = view.contentDocument; enText = new WeakMap(); item = host = null;
        const st = doc.createElement('style'); st.dataset.adm = ''; st.textContent = EDIT_CSS + site.css; doc.head.append(st);
        for (const img of doc.images) { const p = files.get(img.getAttribute('src')); if (p) { img.dataset.admSrc = img.getAttribute('src'); img.src = p.url; } }
        doc.addEventListener('click', onClick, true);
        doc.addEventListener('beforeinput', before);
        doc.addEventListener('input', onInput);
        doc.addEventListener('paste', onPaste);
        doc.addEventListener('keydown', onKey);
        doc.addEventListener('dragstart', e => e.preventDefault()); doc.addEventListener('drop', e => e.preventDefault());
        doc.addEventListener('submit', e => e.preventDefault(), true);
        if (lang === 'ar' && ar) enterAr();
        view.contentWindow.scrollTo(0, scroll); tools(); done();
      };
      view.srcdoc = inert.replace(/<head>/i, '<head><base data-adm href="../">');
    });
  }
  function serialize() {
    const root = doc.documentElement.cloneNode(true);
    /* Put the English back in the copy only: touching the live page would lose the caret. */
    if (lang === 'ar' && ar) {
      const copies = root.querySelectorAll('[data-t]');
      texts().forEach((el, i) => { if (enText.has(el)) copies[i].innerHTML = enText.get(el); });
      root.lang = 'en'; root.dir = 'ltr';
    }
    root.querySelectorAll('[data-adm]').forEach(e => e.remove());
    root.querySelectorAll('[data-adm-src]').forEach(e => { e.setAttribute('src', e.dataset.admSrc); e.removeAttribute('data-adm-src'); });
    root.querySelectorAll('[data-adm-on]').forEach(e => e.removeAttribute('data-adm-on'));
    root.querySelectorAll('[contenteditable]').forEach(e => { e.removeAttribute('contenteditable'); e.removeAttribute('spellcheck'); });
    root.querySelectorAll('script[data-adm-type]').forEach(e => { e.removeAttribute('data-adm-type'); e.removeAttribute('type'); });
    const html = '<!doctype html>\n' + root.outerHTML + '\n';
    return ar ? writeAr(html, ar) : html;
  }

  /* ---------- language ---------- */
  const texts = () => [...doc.querySelectorAll('[data-t]')];
  function enterAr() {
    for (const el of texts()) { enText.set(el, el.innerHTML); if (ar.has(el.dataset.t)) el.innerHTML = ar.get(el.dataset.t); }
    doc.documentElement.lang = 'ar'; doc.documentElement.dir = 'rtl';
  }
  function leaveAr() {
    for (const el of texts()) if (enText.has(el)) el.innerHTML = enText.get(el);
    doc.documentElement.lang = 'en'; doc.documentElement.dir = 'ltr';
  }
  function setLang(next) {
    if (!ar || next === lang) return;
    stopText(); if (next === 'ar') enterAr(); else leaveAr();
    lang = next; document.querySelectorAll('#langs button').forEach(b => b.classList.toggle('on', b.dataset.lang === lang));
  }
  const inEnglish = fn => { const back = lang === 'ar' && ar; if (back) leaveAr(); fn(); if (back) enterAr(); };

  /* ---------- history ---------- */
  function remember() {
    history.push({ html: serialize(), hidden: JSON.stringify(hidden), y: view.contentWindow.scrollY }); if (history.length > 40) history.shift();
    dirty = true; $('#undo').disabled = false; $('#publish').disabled = false;
  }
  async function undo() {
    const h = history.pop(); if (!h) return; hidden = JSON.parse(h.hidden);
    document.body.inert = true; try { await show(h.html, h.y); } finally { document.body.inert = false; }
    dirty = history.length > 0; $('#undo').disabled = !dirty; $('#publish').disabled = !dirty; say('رجعت خطوة.');
  }

  /* ---------- text ---------- */
  function textHost(t) {
    if (t.closest(site.skip)) return null;
    const keyed = t.closest('[data-t]'); if (keyed) return keyed;
    for (let e = t; e && e !== doc.body; e = e.parentElement) {
      if ([...e.childNodes].some(n => n.nodeType === 3 && n.data.trim())) return e;
      if (e.matches('li, article, section, div')) return null;
    }
    return null;
  }
  function stopText() { if (host) { host.removeAttribute('contenteditable'); host.removeAttribute('spellcheck'); host = null; } }
  function onClick(e) {
    e.preventDefault(); const t = e.target; if (t.nodeType !== 1 || (host && host.contains(t))) return;
    stopText(); select(site.items.map(([s]) => t.closest(s)).filter(Boolean).sort((a, b) => a.contains(b) ? 1 : -1)[0] || null, t);
    host = textHost(t);
    if (host) { host.contentEditable = 'true'; host.spellcheck = false; fresh = true; host.focus(); }
    say(host ? 'عدّلي النص مباشرة.' + (ar && !host.dataset.t ? ' هذا النص مشترك بين العربي والإنجليزي.' : '') : (item ? '' : HELP));
  }
  let fresh = false;
  const tidy = h => h.replace(/&nbsp;|\u00a0/g, ' ');
  function onInput() {
    if (!host) return;
    const k = host.dataset.t, html = tidy(host.innerHTML);
    if (k && lang === 'ar' && ar) ar.set(k, html);
    if (k) for (const el of texts()) if (el !== host && el.dataset.t === k) el.innerHTML = html;
    if (host.dataset.to !== undefined) host.dataset.to = host.textContent.replace(/\D/g, '') || '0';
  }
  /* Snapshot once per text edit, before the first change lands. */
  function before() { if (fresh) { fresh = false; remember(); } }
  function onKey(e) {
    if (!host) return;
    if (e.key === 'Escape') { stopText(); return; }
    if (e.key === 'Enter') { e.preventDefault(); before(); doc.execCommand('insertLineBreak'); }
  }
  function onPaste(e) { if (!host) return; e.preventDefault(); before(); doc.execCommand('insertText', false, e.clipboardData.getData('text/plain').replace(/\s*\n\s*/g, ' ')); }

  /* ---------- items ---------- */
  const kind = el => site.items.find(([s]) => el.matches(s));
  const peers = el => [...el.parentElement.children].filter(x => kind(x) && kind(x)[0] === kind(el)[0]);
  let picked = null;
  function select(el, target) {
    if (item) item.removeAttribute('data-adm-on');
    item = el; picked = target || el; if (item) item.dataset.admOn = ''; tools();
  }
  function tools() {
    const cr = $('#crumbs'), ac = $('#acts'); cr.textContent = ''; ac.textContent = '';
    const add = (label, fn, cls = '', off = false) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'b ' + cls; b.textContent = label; b.disabled = off; b.onclick = fn; ac.append(b); };
    const n = shelf().length; $('#shelf').hidden = !n; $('#shelf').textContent = `المخفي (${n})`;
    const img = picked && picked.closest('img');
    const link = picked && !picked.closest(site.skip) && picked.closest('a');
    if (item) {
      const chain = []; for (let e = picked && item.contains(picked) ? picked : item; e; e = e.parentElement) if (kind(e)) chain.push(e);
      for (const e of chain) { const b = document.createElement('button'); b.type = 'button'; b.textContent = kind(e)[1]; b.className = e === item ? 'on' : ''; b.onclick = () => { stopText(); select(e, picked); }; cr.append(b); }
      const all = peers(item), i = all.indexOf(item), name = kind(item)[1];
      add(`+ ${name} جديد`.replace(/(نقطة|خبرة|مشاركة|شهادة|خطوة|ميزة|أداة|قاعدة|رخصة) جديد$/, '$1 جديدة'), duplicate, 'main');
      add('فوق', () => move(-1), '', i < 1); add('تحت', () => move(1), '', i === all.length - 1);
      const opt = kind(item)[2]; if (opt && opt.photo) add('+ صورة', () => addPhoto(opt.photo));
      add('إخفاء', hide); add('حذف', remove, 'red');
    }
    if (img && !img.closest(site.skip)) { add('تغيير الصورة', () => swapPhoto(img)); if (item && item.contains(img)) add('حذف الصورة', () => { remember(); img.remove(); select(item, item); }, 'red'); }
    if (link) add('تغيير الرابط', () => editLink(link));
  }
  function renumber() {
    for (const s of site.number) {
      const groups = new Map();
      doc.querySelectorAll(s).forEach(n => { const it = n.closest(site.items.map(x => x[0]).join(',')); const p = it && it.parentElement; const c = (groups.get(p) || 0) + 1; groups.set(p, c); n.textContent = String(c).padStart(2, '0'); });
    }
  }
  function duplicate() {
    stopText(); remember(); let copy;
    inEnglish(() => {
      item.removeAttribute('data-adm-on'); copy = item.cloneNode(true);
      [copy, ...copy.querySelectorAll('[id]')].forEach(e => e.removeAttribute('id')); copy.querySelectorAll('.bug, [data-hid]').forEach(e => e.remove());
      const names = new Map();
      [copy, ...copy.querySelectorAll('[data-t]')].filter(e => e.dataset.t).forEach(e => {
        const old = e.dataset.t; if (old === 'pass') return;
        if (!names.has(old)) { const k = 'x' + Date.now().toString(36) + (seq++).toString(36); names.set(old, k); if (ar && ar.has(old)) ar.set(k, ar.get(old)); }
        e.dataset.t = names.get(old);
      });
      const opt = kind(item)[2]; if (opt && opt.gap) copy.style.margin = opt.gap;
      item.after(copy); renumber();
    });
    select(copy); view.contentWindow.focus(); copy.scrollIntoView({ block: 'center' });
    say(ar ? 'انضافت نسخة. عدّلي نصها بالإنجليزي وبالعربي (الزر فوق).' : 'انضافت نسخة. اضغطي على نصها وعدّليه.', 'good');
  }
  function move(d) {
    stopText(); const all = peers(item), other = all[all.indexOf(item) + d]; if (!other) return;
    remember(); d < 0 ? other.before(item) : other.after(item); renumber(); item.scrollIntoView({ block: 'center' }); tools();
  }
  function remove() {
    stopText(); if (peers(item).length < 2 && kind(item)[1] !== 'قسم') return say('هذا آخر واحد في القسم، عدّليه أو استخدمي "إخفاء".', 'bad');
    remember(); const gone = item; select(null); gone.remove(); renumber(); say('انحذف. إذا غلطتي اضغطي "تراجع".');
  }

  /* ---------- hide and show ---------- */
  const mark = id => doc && doc.querySelector(`template[data-hid="${id}"]`);
  const shelf = () => hidden.filter(h => mark(h.id));
  function retitle() {
    const t = site.title; if (!t) return; const el = doc.querySelector(`[data-t="${t.key}"]`), on = !!doc.querySelector(t.of);
    if (el && el.innerHTML === (on ? t.hidden : t.shown)) el.innerHTML = on ? t.shown : t.hidden;
  }
  function hide() {
    stopText(); remember(); const el = item, name = kind(el)[1], text = (el.querySelector('h3, b, h2, .cap') || el).textContent.trim().replace(/\s+/g, ' ').slice(0, 60); select(null);
    inEnglish(() => {
      const copy = el.cloneNode(true), id = 'h' + Date.now().toString(36) + (seq++).toString(36);
      copy.querySelectorAll('[data-adm-src]').forEach(e => { e.setAttribute('src', e.dataset.admSrc); e.removeAttribute('data-adm-src'); });
      const spot = doc.createElement('template'); spot.dataset.hid = id; el.replaceWith(spot);
      hidden.push({ id, name, text, html: copy.outerHTML }); renumber(); retitle();
    });
    tools(); say('انخفى. ترجعينه متى ما تبين من زر "المخفي" فوق.', 'good');
  }
  function unhide(id) {
    const h = hidden.find(x => x.id === id); if (!h || !mark(id)) return;
    stopText(); remember(); let el;
    inEnglish(() => {
      const box = doc.createElement('template'); box.innerHTML = h.html; el = doc.importNode(box.content.firstElementChild, true);
      el.querySelectorAll('img').forEach(img => { const p = files.get(img.getAttribute('src')); if (p) { img.dataset.admSrc = p.path; img.src = p.url; } });
      mark(id).replaceWith(el); hidden = hidden.filter(x => x !== h); renumber(); retitle();
    });
    select(kind(el) ? el : null); el.scrollIntoView({ block: 'center' }); say('رجع لمكانه. اضغطي "نشر" عشان يظهر للناس.', 'good');
  }
  function openShelf() {
    stopText(); dialog('<h2>المخفي</h2><p>هذي مو ظاهرة في الموقع. اختاري اللي تبين ترجعينه.</p><div class="list"></div><div class="row"><button class="b" id="no">إغلاق</button></div>');
    for (const h of shelf()) {
      const row = document.createElement('div'), t = document.createElement('span'), b = document.createElement('button');
      t.textContent = `${h.name}: `; const x = document.createElement('bdi'); x.textContent = h.text; t.append(x);
      b.className = 'b main'; b.textContent = 'إظهار'; b.onclick = () => { dlg.close(); unhide(h.id); }; row.append(t, b); dlg.querySelector('.list').append(row);
    }
    $('#no').onclick = () => dlg.close();
  }

  /* ---------- photos, files, links ---------- */
  const pick = accept => new Promise(res => { file.value = ''; file.accept = accept; file.onchange = () => res(file.files[0] || null); file.click(); });
  const b64 = blob => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result.split(',')[1]); r.onerror = rej; r.readAsDataURL(blob); });
  async function photo() {
    const f = await pick('image/png,image/jpeg,image/webp'); if (!f) return null;
    let bmp; try { bmp = await createImageBitmap(f); } catch { say('ما قدرت أفتح الصورة. جرّبي PNG أو JPG.', 'bad'); return null; }
    const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height)), c = document.createElement('canvas');
    c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k); c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    const make = (type, q) => new Promise(r => c.toBlob(r, type, q));
    let ext = 'png', blob = f.type === 'image/jpeg' ? null : await make('image/png');
    if (!blob || blob.size > 900000) { const x = c.getContext('2d'); x.globalCompositeOperation = 'destination-over'; x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); blob = await make('image/jpeg', .86); ext = 'jpg'; }
    const data = await b64(blob), path = `assets/img-${Date.now().toString(36)}.${ext}`;
    const p = { path, b64: data, url: `data:${blob.type};base64,${data}`, w: c.width, h: c.height }; files.set(path, p); return p;
  }
  function place(img, p) { img.src = p.url; img.dataset.admSrc = p.path; img.setAttribute('width', p.w); img.setAttribute('height', p.h); }
  async function swapPhoto(img) {
    const p = await photo(); if (!p) return; remember();
    const old = img.dataset.admSrc || img.getAttribute('src'), a = img.closest('a');
    if (a && a.getAttribute('href') === old) a.setAttribute('href', p.path);
    place(img, p); say('تغيّرت الصورة. تظهر للناس بعد النشر.', 'good');
  }
  async function addPhoto(where) {
    const p = await photo(); if (!p) return; remember();
    const img = doc.createElement('img'); img.alt = (item.querySelector('h3') || item).textContent.trim().slice(0, 90); img.loading = 'lazy';
    img.style.cssText = 'display:block;width:100%;height:auto;border-radius:10px;margin-top:14px'; place(img, p);
    (where === ':scope' ? item : item.querySelector(where) || item).append(img); say('انضافت الصورة. تظهر للناس بعد النشر.', 'good');
  }
  const okLink = v => /^(https?:\/\/|mailto:|tel:|#|assets\/)[^\s"<>]+$/i.test(v);
  function editLink(a) {
    stopText();
    dialog(`<h2>الرابط</h2><p>حطي رابط أو إيميل، أو ارفعي ملف PDF مثل السيرة الذاتية.</p><input type="text" id="u" aria-label="الرابط"><p class="err" id="e"></p><div class="row"><button class="b main" id="ok">حفظ</button><button class="b" id="up">رفع PDF</button><button class="b" id="no">إلغاء</button></div>`);
    const u = $('#u'); u.value = a.getAttribute('href') || '';
    const set = v => { remember(); a.setAttribute('href', v); if (/^(https?:|assets)/.test(v)) { a.target = '_blank'; a.rel = 'noopener'; } else { a.removeAttribute('target'); } dlg.close(); say('تغيّر الرابط.', 'good'); };
    $('#ok').onclick = () => { let v = u.value.trim(); if (/^[^\s@/:]+@[^\s@/]+\.[^\s@/]+$/.test(v)) v = 'mailto:' + v; else if (/^[\w-]+(\.[\w-]+)+(\/|$)/.test(v) && !v.startsWith('assets/')) v = 'https://' + v; okLink(v) ? set(v) : $('#e').textContent = 'الرابط مو صحيح.'; };
    $('#up').onclick = async () => {
      const f = await pick('application/pdf'); if (!f) return;
      if (f.type !== 'application/pdf' || f.size > 8e6) return void ($('#e').textContent = 'لازم يكون PDF وأصغر من 8 ميجا.');
      const path = `assets/file-${Date.now().toString(36)}.pdf`; files.set(path, { path, b64: await b64(f), url: '' }); set(path);
    };
    $('#no').onclick = () => dlg.close();
  }
  function dialog(html) { dlg.innerHTML = html; dlg.showModal(); }

  /* ---------- GitHub ---------- */
  const token = () => sessionStorage.getItem(TOKEN) || localStorage.getItem(TOKEN);
  const forget = () => { sessionStorage.removeItem(TOKEN); localStorage.removeItem(TOKEN); };
  async function gh(path, opt = {}) {
    const headers = { Accept: 'application/vnd.github+json' }; const t = opt.token || token(); if (t) headers.Authorization = `Bearer ${t}`;
    const r = await fetch(API + path, { method: opt.method || 'GET', headers, cache: 'no-store', body: opt.body && JSON.stringify(opt.body) });
    if (!r.ok) { const e = new Error('GitHub ' + r.status); e.status = r.status; throw e; }
    return r.json();
  }
  const decode = s => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\s/g, '')), c => c.charCodeAt(0)));
  async function fetchPage() {
    const f = await gh('/contents/index.html?ref=main');
    let list = []; try { list = JSON.parse(decode((await gh('/contents/admin/hidden.json?ref=main')).content)); } catch (e) { if (e.status !== 404) throw e; }
    return { sha: f.sha, hidden: Array.isArray(list) ? list : [], html: decode(f.content || (await gh('/git/blobs/' + f.sha)).content) };
  }
  function askToken(note = '') {
    return new Promise(res => {
      const url = `https://github.com/settings/personal-access-tokens/new?name=${encodeURIComponent('Site admin ' + key)}&target_name=${site.owner}&contents=write`;
      dialog(`<h2>مفتاح النشر</h2><p>المفتاح يخلي هالصفحة تنشر على موقعك. يبقى في متصفحك بس، وينحذف إذا قفلتي الصفحة إلا إذا اخترتي "تذكّريه".</p>
        <ol><li>ادخلي GitHub بحساب <b dir="ltr">${site.owner}</b> وافتحي <a href="${url}" target="_blank" rel="noopener">صفحة إنشاء المفتاح</a>.</li>
        <li>في Repository access اختاري Only select repositories، ثم <b dir="ltr">${site.repo.split('/')[1]}</b>.</li>
        <li>في Permissions تأكدي إن Contents على Read and write.</li><li>اضغطي Generate token وانسخيه هنا.</li></ol>
        <input type="password" id="tk" autocomplete="off" aria-label="المفتاح"><label class="ck"><input type="checkbox" id="keep"> تذكّريه على هذا الجهاز (جهازك الخاص بس)</label>
        <p class="err" id="e"></p><div class="row"><button class="b main" id="ok">متابعة</button><button class="b" id="no">إلغاء</button></div>`);
      $('#e').textContent = note; let result = false;
      $('#ok').onclick = async () => {
        const t = $('#tk').value.trim(); if (!t) return;
        try { await gh('', { token: t }); } catch { $('#e').textContent = 'المفتاح ما اشتغل. تأكدي إنك نسختيه كامل.'; return; }
        ($('#keep').checked ? localStorage : sessionStorage).setItem(TOKEN, t); result = true; dlg.close();
      };
      $('#no').onclick = () => dlg.close();
      dlg.addEventListener('close', () => res(result), { once: true });
    });
  }
  const confirmPublish = () => new Promise(res => {
    dialog(`<h2>تنشرين التعديلات؟</h2><p>بيشوفها أي أحد يفتح الموقع.</p><div class="row"><button class="b main" id="ok">انشري</button><button class="b" id="no">رجوع</button></div>`);
    let y = false; $('#ok').onclick = () => { y = true; dlg.close(); }; $('#no').onclick = () => dlg.close();
    dlg.addEventListener('close', () => res(y), { once: true });
  });
  async function publish() {
    if (busy) return; stopText(); select(null);
    if (!token() && !await askToken()) return;
    if (!await confirmPublish()) return;
    busy = true; $('#publish').disabled = $('#undo').disabled = true; document.body.inert = true; say('جاري النشر…');
    try {
      const html = serialize();
      if ((await gh('/contents/index.html?ref=main')).sha !== sha) { const e = new Error(); e.status = 'stale'; throw e; }
      const head = (await gh('/git/ref/heads/main')).object.sha, base = (await gh('/git/commits/' + head)).tree.sha;
      const tree = [{ path: 'index.html', mode: '100644', type: 'blob', content: html }];
      const kept = JSON.stringify(hidden, null, 1) + '\n';
      if (JSON.stringify(hidden) !== hiddenSaved) tree.push({ path: 'admin/hidden.json', mode: '100644', type: 'blob', content: kept });
      for (const [path, f] of files) if (html.includes(path) || kept.includes(path)) tree.push({ path, mode: '100644', type: 'blob', sha: (await gh('/git/blobs', { method: 'POST', body: { content: f.b64, encoding: 'base64' } })).sha });
      const t = await gh('/git/trees', { method: 'POST', body: { base_tree: base, tree } });
      const c = await gh('/git/commits', { method: 'POST', body: { message: 'Update the site from the admin page', tree: t.sha, parents: [head] } });
      await gh('/git/refs/heads/main', { method: 'PATCH', body: { sha: c.sha, force: false } });
      sha = t.tree.find(x => x.path === 'index.html').sha; hiddenSaved = JSON.stringify(hidden); history.length = 0; dirty = false;
      say('انحفظ. الموقع يتحدّث خلال دقيقة أو دقيقتين…'); waitLive(html);
    } catch (e) {
      if (e.status === 401) { forget(); say('المفتاح انتهى أو انلغى. اضغطي "نشر" وحطي مفتاح جديد.', 'bad'); }
      else if (e.status === 403 || e.status === 404) { forget(); say('المفتاح ما عنده صلاحية على هالموقع. سوي مفتاح جديد بصلاحية Contents: Read and write.', 'bad'); }
      else if (e.status === 'stale' || e.status === 409 || e.status === 422) say('الموقع تغيّر من مكان ثاني بعد ما فتحتي الصفحة، فما نشرت عشان ما ينمسح. حدّثي الصفحة وأعيدي التعديل.', 'bad');
      else say(e.status ? `ما تم النشر (${e.message}). جرّبي مرة ثانية.` : (e.message && !/fetch/i.test(e.message) ? e.message : 'ما فيه اتصال. تعديلاتك باقية هنا، جرّبي مرة ثانية.'), 'bad');
      $('#undo').disabled = !history.length;
    }
    busy = false; document.body.inert = false; $('#publish').disabled = !dirty;
  }
  async function waitLive(html) {
    const flat = s => s.replace(/\r/g, '').trim();
    for (let i = 0; i < 40; i++) {
      await new Promise(r => setTimeout(r, 5000)); if (dirty || busy) return;
      try { if (flat(await (await fetch(`../index.html?v=${Date.now()}`, { cache: 'no-store' })).text()) === flat(html)) return say('تم النشر، والموقع محدّث الحين.', 'good'); } catch { /* try again */ }
    }
    say('انحفظ التعديل، بس الموقع متأخر في التحديث. شوفيه بعد شوي.');
  }

  /* ---------- start ---------- */
  $('#siteName').textContent = site.name; document.title = 'تعديل ' + site.name;
  $('#shelf').onclick = openShelf; $('#undo').onclick = undo; $('#publish').onclick = publish;
  $('#phone').onclick = e => { const on = document.body.classList.toggle('phone'); e.target.setAttribute('aria-pressed', on); };
  $('#langs').onclick = e => { const b = e.target.closest('button'); if (b) setLang(b.dataset.lang); };
  addEventListener('beforeunload', e => { if (dirty) e.preventDefault(); });
  (async () => {
    try {
      let p; try { p = await fetchPage(); } catch (e) { if (e.status !== 401) throw e; forget(); p = await fetchPage(); }
      sha = p.sha; hidden = p.hidden; hiddenSaved = JSON.stringify(hidden); await show(p.html);
      $('#langs').hidden = !ar; say(HELP);
    } catch (e) { say(e.message && /[\u0600-\u06ff]/.test(e.message) ? e.message : 'ما قدرت أفتح الموقع. حدّثي الصفحة بعد شوي.', 'bad'); }
  })();
})();
