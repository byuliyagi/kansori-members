/* ─────────────────────────────────────────────────────────────
   칸소리 회원 명부 — 공통 스크립트
   · Apps Script API(JSONP) 호출, 캐시, 공통 렌더 도구
   ───────────────────────────────────────────────────────────── */
(function (global) {
  'use strict';

  var API = (global.KANSORI && global.KANSORI.api) || '';
  var seq = 0;

  /* ── API 호출 (JSONP) ────────────────────────────────────
     Apps Script 응답은 CORS 헤더가 없어 fetch 로 본문을 읽을 수 없습니다.
     script 태그로 JSONP 를 받아 옵니다.
     index.html <head> 가 CSS/JS 를 받는 동안 ?api=public 을 먼저 요청해 두므로,
     그 응답(window.KS_EARLY)이 있으면 새로 부르지 않고 그대로 이어받습니다. */
  function apiCall(params, opts) {
    var early = global.KS_EARLY;
    if (early && !early.used && params && params.api === 'public' && !params.fresh) {
      early.used = true;
      return new Promise(function (resolve, reject) {
        early.then(function (data) {
          if (data && data.ok) { resolve(data); return; }
          rawCall(params, opts).then(resolve, reject);
        });
      });
    }
    return rawCall(params, opts);
  }

  function rawCall(params, opts) {
    opts = opts || {};
    return new Promise(function (resolve, reject) {
      if (!API) { reject(new Error('API 주소가 설정되지 않았습니다.')); return; }

      var name = '__kansori_cb_' + (++seq) + '_' + Math.floor(Math.random() * 1e6);
      var script = document.createElement('script');
      var done = false;
      var timer = setTimeout(function () { finish(new Error('응답이 지연되고 있습니다.')); }, opts.timeout || 18000);

      function finish(err, data) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        delete global[name];
        if (script.parentNode) script.parentNode.removeChild(script);
        if (err) reject(err); else resolve(data);
      }

      global[name] = function (data) { finish(null, data); };
      script.onerror = function () { finish(new Error('API 에 연결하지 못했습니다.')); };

      var q = [];
      for (var k in params) {
        if (params[k] === undefined || params[k] === null) continue;
        q.push(encodeURIComponent(k) + '=' + encodeURIComponent(params[k]));
      }
      q.push('callback=' + name);
      q.push('_=' + Date.now());
      script.src = API + (API.indexOf('?') >= 0 ? '&' : '?') + q.join('&');
      script.async = true;
      document.head.appendChild(script);
    });
  }

  /* ── 저장소 ───────────────────────────────────────────── */
  function readJSON(store, key) {
    try {
      var raw = store.getItem(key);
      if (!raw) return null;
      var o = JSON.parse(raw);
      return o && typeof o === 'object' ? o : null;
    } catch (e) { return null; }
  }
  function writeJSON(store, key, value) {
    try { store.setItem(key, JSON.stringify(value)); } catch (e) {}
  }
  function dropKey(store, key) {
    try { store.removeItem(key); } catch (e) {}
  }

  /* ── 문자열/숫자 ──────────────────────────────────────── */
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function timeLabel(isoish) {
    var s = String(isoish || '');
    var m = s.match(/^(\d{4})-(\d{2})-(\d{2})\s+(\d{2}):(\d{2})/);
    if (!m) return s;
    return m[1] + '. ' + Number(m[2]) + '. ' + Number(m[3]) + '. ' + m[4] + ':' + m[5];
  }

  function ago(isoish) {
    var m = String(isoish || '').match(/^(\d{4})-(\d{2})-(\d{2})\s+(\d{2}):(\d{2})/);
    if (!m) return '';
    var t = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]).getTime();
    var diff = Math.max(0, Date.now() - t);
    var min = Math.floor(diff / 60000);
    if (min < 1) return '방금';
    if (min < 60) return min + '분 전';
    var hr = Math.floor(min / 60);
    if (hr < 24) return hr + '시간 전';
    var day = Math.floor(hr / 24);
    if (day < 7) return day + '일 전';
    return Math.floor(day / 7) + '주 전';
  }

  function initial(name) {
    var s = String(name || '').trim();
    return s ? s.charAt(0) : '·';
  }

  /** 이름 앞 아이콘 — 활동/일반을 두 가지 색으로 구분 */
  function avatarHTML(m) {
    var active = m && m.category === '활동';
    return '<div class="avatar ' + (active ? 'active' : 'general') + '">' +
      (active ? '활동' : '일반') + '</div>';
  }

  /* ── 렌더 조각 ────────────────────────────────────────── */
  function badgeHTML(m) {
    // 활동/일반 구분은 이름 앞 아바타가 맡습니다(이름 옆 배지는 직책만).
    if (m.role) return '<span class="badge role">' + esc(m.role) + '</span>';
    return '';
  }

  function tagsHTML(list, max) {
    var arr = (list || []).filter(Boolean);
    if (!arr.length) return '';
    var shown = arr.slice(0, max || 3);
    var rest = arr.length - shown.length;
    var html = shown.map(function (t) { return '<span class="tag">' + esc(t) + '</span>'; }).join('');
    if (rest > 0) html += '<span class="tag more">+' + rest + '</span>';
    return '<div class="m-tags">' + html + '</div>';
  }

  function fieldHTML(label, value, placeholder) {
    var has = value && String(value).trim();
    return '<div class="field"><dt>' + esc(label) + '</dt><dd' + (has ? '' : ' class="empty"') + '>' +
      esc(has ? value : (placeholder || '—')) + '</dd></div>';
  }

  var toastTimer = null;
  function toast(msg) {
    var el = document.querySelector('.toast');
    if (!el) {
      el = document.createElement('div');
      el.className = 'toast';
      el.setAttribute('role', 'status');
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('show'); }, 1800);
  }

  function copyText(text, okMsg) {
    var done = function () { toast(okMsg || '복사했습니다.'); };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(function () { legacyCopy(text, done); });
    } else {
      legacyCopy(text, done);
    }
  }

  function legacyCopy(text, done) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;top:-1000px;opacity:0';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); done(); } catch (e) { toast('복사하지 못했습니다.'); }
    document.body.removeChild(ta);
  }

  function barListHTML(items, opts) {
    opts = opts || {};
    var list = items.slice();
    if (opts.limit && !opts.all) list = list.slice(0, opts.limit);
    var max = list.reduce(function (a, b) { return Math.max(a, b.n || 0); }, 1);
    return '<div class="bars">' + list.map(function (it) {
      var n = it.n || 0;
      var w = n ? Math.max(6, Math.round(n / max * 100)) : 0;
      return '<div class="bar-row' + (n ? '' : ' zero') + '">' +
        '<span>' + esc(it.label) + '</span>' +
        '<div class="bar-track"><div class="bar-fill" style="width:' + w + '%"></div></div>' +
        '<b>' + n + '</b></div>';
    }).join('') + '</div>';
  }

  global.KS = {
    api: apiCall,
    API: API,
    esc: esc,
    timeLabel: timeLabel,
    ago: ago,
    initial: initial,
    avatarHTML: avatarHTML,
    badgeHTML: badgeHTML,
    tagsHTML: tagsHTML,
    fieldHTML: fieldHTML,
    toast: toast,
    copy: copyText,
    barListHTML: barListHTML,
    readJSON: readJSON,
    writeJSON: writeJSON,
    dropKey: dropKey
  };
})(window);
