/* ─────────────────────────────────────────────────────────────
   칸소리 회원 현황 — 단일 화면 (일반 모드 / 임원 모드)
   · 일반 모드: 잠금 없이 바로 열리고, 개인정보 필드는 서버에서 제외됨
   · 임원 모드: 헤더의 자물쇠 버튼 → 서버 검증(비밀번호) → 전체 명부
   · 기기에 저장된 명부로 먼저 그리고, 이어서 API 로 최신화
   ───────────────────────────────────────────────────────────── */
(function () {
  'use strict';

  var LS_PUBLIC = 'kansori.public.v3';
  var SS_ADMIN = 'kansori.admin.cache.v3';
  var LS_TOKEN = 'kansori.admin.token';
  var SS_TOKEN = 'kansori.admin.session';
  var TOKEN_HOURS = 24;                       // 서버가 발급하는 세션 토큰 유효 시간
  var TOKEN_TTL_MS = TOKEN_HOURS * 60 * 60 * 1000;

  var state = {
    mode: 'public',
    pub: null,
    admin: null,
    at: 0,
    fetched: false,
    token: '',
    seg: 'all',
    q: '',
    dong: '',
    view: 'members',
    dongAll: false,
    pending: [],
    pendingAt: 0,
    pendingLoading: false
  };

  var el = {};
  ['eyebrow', 'title', 'mode-btn', 'mode-label', 'lock-btn', 'refresh', 'base-date', 'updated',
   'sync', 'admin-tag', 'tabs', 'tab-members', 'tab-pending', 'pending-count', 'kpis',
   'k-total', 'k-active', 'k-general', 'k-exec', 'k-dong', 'k-ratio',
   'view-members', 'view-pending', 'ratio', 'legend', 'dong-hint', 'dongbars', 'dong-more',
   'q', 'q-clear', 'seg', 'selects', 'f-dong', 'result-line', 'filter-note', 'csv',
   'list', 'pending-list', 'pending-hint', 'apply', 'foot-sep', 'foot-mode',
   'lock-modal', 'lock-close', 'pass-form', 'pass', 'pass-err', 'unlock', 'remember'
  ].forEach(function (id) {
    el[toCamel(id)] = document.getElementById(id);
  });

  function toCamel(id) {
    return id.replace(/-([a-z])/g, function (_, c) { return c.toUpperCase(); });
  }
  el.dongBars = el.dongbars;

  function isAdmin() { return state.mode === 'admin'; }
  function data() { return isAdmin() ? state.admin : state.pub; }

  /* ── 모드 ─────────────────────────────────────────────── */
  function setMode(mode, opts) {
    opts = opts || {};
    state.mode = mode;
    document.documentElement.dataset.mode = mode;
    document.body.dataset.mode = mode;

    var admin = mode === 'admin';

    el.title.textContent = admin ? '회원 명부 관리' : '칸소리 회원 현황';
    el.eyebrow.textContent = admin ? '죽동 칸타빌 · 임원용' : '죽동 칸타빌';
    document.title = admin ? '칸소리 회원 명부 (임원용)' : '칸소리 회원 현황';

    el.modeLabel.textContent = admin ? '일반 모드' : '임원';
    el.footMode.textContent = admin ? '일반 모드' : '임원용';
    el.modeBtn.setAttribute('aria-label', admin ? '일반 모드로 전환' : '임원 모드로 전환');

    el.tabs.hidden = !admin;
    el.selects.hidden = !admin;
    el.csv.hidden = !admin;
    el.lockBtn.hidden = !admin;
    el.adminTag.hidden = !admin;
    el.seg.querySelector('[data-seg="exec"]').hidden = !admin;
    var activeBtn = el.seg.querySelector('[data-seg="active"]');
    if (activeBtn) activeBtn.firstChild.nodeValue = admin ? '활동 ' : '임원·활동 ';

    state.seg = 'all';
    state.q = '';
    state.dong = '';
    state.view = 'members';
    el.q.value = '';
    el.qClear.classList.remove('show');
    el.fDong.value = '';
    el.seg.querySelectorAll('button').forEach(function (b) {
      b.setAttribute('aria-pressed', b.dataset.seg === 'all' ? 'true' : 'false');
    });
    setView('members');

    if (!admin) {
      state.admin = null;
      state.pending = [];
      try { sessionStorage.removeItem(SS_ADMIN); } catch (e) {}
      if (!readToken(true)) state.token = '';
      renderPage({});
      return;
    }

    if (!state.token) state.token = readToken(false) || '';
    if (!state.token) { openLock(); renderPage({}); return; }

    var cached = KS.readJSON(sessionStorage, SS_ADMIN);
    if (cached && cached.data) { state.admin = cached.data; renderPage({ savedAt: cached.savedAt }); }
    if (!opts.verified) verifyToken();
  }

  function enterAdmin() {
    if (state.token || readToken(false)) {
      state.token = state.token || readToken(false);
      setMode('admin');
      return;
    }
    openLock();
  }

  function openLock() {
    el.lockModal.hidden = false;
    el.pass.value = '';
    el.passErr.textContent = '';
    setTimeout(function () { el.pass.focus(); }, 80);
  }

  function closeLock() {
    el.lockModal.hidden = true;
    if (!isAdmin()) {
      el.pass.value = '';
      el.passErr.textContent = '';
    }
  }

  /* 토큰 — 서버와 같은 24시간 유지 */
  /** 저장된 토큰을 읽습니다. 24시간이 지난 토큰은 지우고 버립니다. */
  function readToken(rememberedOnly) {
    var raw = '';
    try { raw = localStorage.getItem(LS_TOKEN) || ''; } catch (e) {}
    if (!raw && !rememberedOnly) { try { raw = sessionStorage.getItem(SS_TOKEN) || ''; } catch (e) {} }
    if (!raw) return '';

    var token = '', exp = 0;
    try {
      var o = JSON.parse(raw);
      if (o && o.token) { token = String(o.token); exp = Number(o.exp) || 0; }
    } catch (e) { token = ''; }        // 예전 형식(문자열)은 만료 시각을 몰라 다시 인증받습니다.

    if (!token) { dropToken(); return ''; }
    if (exp && exp <= Date.now()) { dropToken(); return ''; }
    return token;
  }

  function dropToken() {
    try { localStorage.removeItem(LS_TOKEN); } catch (e) {}
    try { sessionStorage.removeItem(SS_TOKEN); } catch (e) {}
  }

  /** exp: 서버가 알려 준 만료 시각(ms). 없으면 지금부터 24시간으로 봅니다. */
  function saveToken(token, persist, exp) {
    state.token = token || '';
    dropToken();
    if (!token) return;
    var key = persist ? LS_TOKEN : SS_TOKEN;
    try {
      (persist ? localStorage : sessionStorage).setItem(key, JSON.stringify({
        token: token, exp: exp || (Date.now() + TOKEN_TTL_MS), at: Date.now()
      }));
    } catch (e) {}
  }

  /** 서버 시각 표기(서울 기준 "yyyy-MM-dd HH:mm")를 ms 로. */
  function serverTime(s) {
    var m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})\s+(\d{2}):(\d{2})/);
    if (!m) return 0;
    return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]).getTime();
  }

  /** 로그인 응답의 토큰 만료 시각. 알 수 없으면 24시간 뒤. */
  function tokenExpiry(res) {
    var at = serverTime(res && res.expiresAt);
    if (at && at > Date.now()) return at;
    return Date.now() + TOKEN_TTL_MS;
  }

  /* ── 렌더 ─────────────────────────────────────────────── */
  function renderPage(meta) {
    var d = data();
    if (!d || !d.ok) { renderList(); return; }

    state.at = Date.now();
    var st = d.stats || {};
    el.kTotal.textContent = d.total || 0;
    el.kActive.textContent = st.active || 0;
    el.kGeneral.textContent = st.general || 0;
    el.kExec.textContent = '임원 ' + (st.exec || 0) + '명 포함';
    el.kDong.textContent = '참여 ' + (st.dongCount || 0) + '개 동';
    el.kRatio.textContent = d.total ? Math.round((st.general || 0) / d.total * 100) + '%' : '';

    el.baseDate.textContent = d.baseDate ? '기준일 ' + d.baseDate : '기준일 정보 없음';
    el.updated.textContent = meta && meta.savedAt
      ? '저장 ' + KS.ago(meta.savedAt)
      : (d.readAt ? updatedLabel(d.readAt) : '');
    if (meta && meta.live) el.sync.hidden = false;

    renderRatio(st);
    renderDong(st);
    renderDongOptions(st);
    renderSegCounts(st);
    renderList();
  }

  function updatedLabel(iso) {
    var m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})\s+(\d{2}):(\d{2})/);
    if (!m) return iso || '';
    var when = new Date(+m[1], +m[2] - 1, +m[3]);
    var sameDay = when.toDateString() === new Date().toDateString();
    return sameDay ? '오늘 ' + m[4] + ':' + m[5] : Number(m[2]) + '. ' + Number(m[3]) + '. ' + m[4] + ':' + m[5];
  }

  function renderRatio(st) {
    var total = st.total || 1;
    var a = Math.round((st.active || 0) / total * 100);
    el.ratio.innerHTML = '<i class="r-active" style="width:' + a + '%"></i>' +
      '<i class="r-general" style="width:' + (100 - a) + '%"></i>';
    el.ratio.setAttribute('aria-label', '활동 회원 ' + (st.active || 0) + '명, 일반 회원 ' + (st.general || 0) + '명');
    el.legend.innerHTML =
      '<span class="k-active"><i></i>활동 회원 <b>' + (st.active || 0) + '명</b> (' + a + '%)</span>' +
      '<span><i></i>일반 회원 <b>' + (st.general || 0) + '명</b> (' + (100 - a) + '%)</span>';
  }

  function renderDong(st) {
    var dongs = (st.byDong || []).filter(function (d) { return d.n > 0; });
    el.dongHint.textContent = (st.dongCount || 0) + '개 동';
    if (!dongs.length) {
      el.dongBars.innerHTML = '<div class="bar-row zero"><span>자료 없음</span><div class="bar-track"></div><b>0</b></div>';
      el.dongMore.hidden = true;
      return;
    }
    var sorted = dongs.slice().sort(function (a, b) { return b.n - a.n || parseInt(a.key, 10) - parseInt(b.key, 10); });
    var shown = state.dongAll ? sorted : sorted.slice(0, 6);
    el.dongBars.innerHTML = KS.barListHTML(shown, { limit: shown.length });
    el.dongMore.hidden = sorted.length <= 6;
    el.dongMore.textContent = state.dongAll ? '접기' : '전체 ' + sorted.length + '개 동 보기';
    el.dongMore.setAttribute('aria-expanded', state.dongAll ? 'true' : 'false');
  }

  function renderDongOptions(st) {
    if (!isAdmin()) return;
    var cur = el.fDong.value;
    var opts = ['<option value="">전체 동</option>'];
    (st.byDong || []).forEach(function (d) {
      if (!d.n) return;
      opts.push('<option value="' + KS.esc(d.key) + '">' + KS.esc(d.label) + ' · ' + d.n + '명</option>');
    });
    el.fDong.innerHTML = opts.join('');
    el.fDong.value = cur;
  }

  function renderSegCounts(st) {
    var counts = { all: st.total || 0, active: st.active || 0, general: st.general || 0, exec: st.exec || 0 };
    el.seg.querySelectorAll('button').forEach(function (b) {
      var i = b.querySelector('i');
      if (i) i.textContent = counts[b.dataset.seg] == null ? '' : counts[b.dataset.seg];
    });
  }

  /* ── 목록 ─────────────────────────────────────────────── */
  function filtered() {
    var d = data();
    if (!d || !d.members) return [];
    var q = state.q.trim().toLowerCase();
    var qDigits = q.replace(/[^0-9]/g, '');

    return d.members.filter(function (m) {
      if (state.seg === 'exec' && !m.exec) return false;
      if (state.seg === 'active' && m.category !== '활동') return false;
      if (state.seg === 'general' && m.category !== '일반') return false;
      if (isAdmin() && state.dong && String(m.dong).replace('동', '') !== state.dong) return false;
      if (!q) return true;
      var hay = [m.name, m.dong, m.dongHo].join(' ');
      if (isAdmin()) {
        hay += ' ' + (m.tel || '') + ' ' + (m.expertise || []).join(' ') + ' ' + (m.interests || []).join(' ') +
          ' ' + (m.hope || '') + ' ' + (m.note || '');
      }
      hay = hay.toLowerCase();
      if (hay.indexOf(q) >= 0) return true;
      return !!(isAdmin() && qDigits && String(m.tel || '').replace(/[^0-9]/g, '').indexOf(qDigits) >= 0);
    });
  }

  function renderList() {
    var d = data();
    if (!d) {
      if (!state.fetched) {
        el.list.innerHTML = '<div class="skeleton"><div class="sk"></div><div class="sk"></div><div class="sk"></div></div>';
      } else {
        el.list.innerHTML = '<p class="empty"><b>명부를 불러오지 못했습니다</b>잠시 후 새로고침해 주세요.</p>';
      }
      return;
    }

    var rows = filtered();
    el.resultLine.innerHTML = rows.length ? '<b>' + rows.length + '명</b> 표시' : '조건에 맞는 회원이 없습니다';

    var bits = [];
    if (state.seg === 'exec') bits.push('임원');
    if (state.seg === 'active') bits.push('활동 회원');
    if (state.seg === 'general') bits.push('일반 회원');
    if (isAdmin() && state.dong) bits.push(state.dong + '동');
    if (state.q) bits.push('검색: ' + state.q);
    el.filterNote.textContent = bits.length ? bits.join(' · ') : '';

    if (!rows.length) {
      el.list.innerHTML = '<p class="empty"><b>조건에 맞는 회원이 없습니다</b>검색어나 필터를 바꿔 보세요.</p>';
      return;
    }
    el.list.innerHTML = rows.map(isAdmin() ? adminCard : publicCard).join('');
  }

  function chevron(id) {
    return '<button class="card-chevron" type="button" aria-expanded="false" aria-controls="' + id +
      '" aria-label="자세히 보기"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" ' +
      'stroke-linecap="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></button>';
  }

  function publicCard(m) {
    var id = 'd' + (m.no || 0) + '-' + String(m.name).length;
    return '<article class="member no-actions' + (m.exec ? ' is-exec' : '') + '">' +
      KS.avatarHTML(m) +
      '<div>' +
        '<div class="m-top"><span class="m-name">' + KS.esc(m.name) + '</span>' +
          '<span class="m-badges">' + KS.badgeHTML(m) + '</span></div>' +
        '<div class="m-unit">' + KS.esc(m.dongHo || m.dong || '동 정보 없음') + '</div>' +
      '</div>' +
      chevron(id) +
      '<div class="expand" id="' + id + '" hidden>' +
        (m.exec ? '<div class="field"><dt>직책</dt><dd>' + KS.esc(m.role) + ' · ' + KS.esc(m.categoryLabel || (m.category + ' 회원')) + '</dd></div>' : '') +
        listField('관심 사업 분야', m.interests) +
        listField('전문 분야 / 경험', m.expertise) +
      '</div>' +
    '</article>';
  }

  function adminCard(m) {
    var id = 'ad' + (m.row || 0);
    var tel = String(m.tel || '');
    var digits = tel.replace(/[^0-9+]/g, '');
    var smsBody = encodeURIComponent('[칸소리] 안녕하세요 ' + m.name + ' 님, ');
    var badges = KS.badgeHTML(m);

    var telRow = tel
      ? '<div class="m-tel"><a href="tel:' + KS.esc(digits) + '">' + KS.esc(tel) + '</a>' +
          '<span class="sep"></span>' +
          '<button class="act call" type="button" data-tel="' + KS.esc(digits) + '" aria-label="' + KS.esc(m.name) + ' 님께 전화">' + icon('call') + '</button>' +
          '<button class="act sms" type="button" data-sms="' + KS.esc(digits) + '" data-body="' + smsBody + '" aria-label="' + KS.esc(m.name) + ' 님께 문자">' + icon('sms') + '</button>' +
          '<button class="act" type="button" data-copy="' + KS.esc(m.name + ' / ' + (m.dongHo || '') + ' / ' + tel) + '" aria-label="연락처 복사">' + icon('copy') + '</button>' +
        '</div>'
      : '<div class="m-tel"><span class="none">연락처 없음</span></div>';

    return '<article class="member admin' + (m.exec ? ' is-exec' : '') + '">' +
      KS.avatarHTML(m) +
      '<div>' +
        '<div class="m-top"><span class="m-name">' + KS.esc(m.name) + '</span>' +
          '<span class="m-badges">' + badges + '</span></div>' +
        '<div class="m-unit">' + KS.esc(m.dongHo || '동·호수 없음') + '</div>' +
        telRow +
      '</div>' +
      chevron(id) +
      '<div class="expand" id="' + id + '" hidden>' +
        '<div class="field"><dt>연락처</dt><dd>' + (tel ? KS.esc(tel) : '—') + '</dd></div>' +
        listField('관심 사업 분야', m.interests) +
        listField('전문 분야 / 경험', m.expertise) +
        KS.fieldHTML('단지 개선 희망 사항', m.hope, '등록된 내용 없음') +
        (m.note ? '<div class="field"><dt>비고</dt><dd>' + KS.esc(m.note) + '</dd></div>' : '') +
      '</div>' +
    '</article>';
  }

  function listField(label, list) {
    if (!list || !list.length) return KS.fieldHTML(label, '', '등록된 내용 없음');
    return '<div class="field"><dt>' + KS.esc(label) + '</dt><dd>' + list.map(KS.esc).join(' · ') + '</dd></div>';
  }

  function icon(name) {
    if (name === 'call') return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8.1 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.5c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2Z"/></svg>';
    if (name === 'sms') return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 11.5a8.4 8.4 0 0 1-9 8.4 9.6 9.6 0 0 1-3.2-.7L3 21l1.8-5.3A8.4 8.4 0 0 1 12 3a8.4 8.4 0 0 1 9 8.5Z"/></svg>';
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="12" height="12" rx="2.5"/><path d="M6 15H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v1"/></svg>';
  }

  /* ── 가입 대기 ────────────────────────────────────────── */
  function setView(next) {
    state.view = next;
    var members = next === 'members';
    el.tabMembers.setAttribute('aria-selected', members ? 'true' : 'false');
    el.tabPending.setAttribute('aria-selected', members ? 'false' : 'true');
    el.viewMembers.hidden = !members;
    el.viewPending.hidden = members;
    if (!members) loadPending();
  }

  function setPendingBadge(n) {
    el.pendingCount.hidden = !n;
    el.pendingCount.textContent = n;
    el.pendingHint.textContent = n ? '대기 ' + n + '건' : '대기 중인 신청이 없습니다';
  }

  function setPendingData(list, counts) {
    state.pending = list || [];
    state.pendingAt = Date.now();
    setPendingBadge((counts && counts.waiting) || state.pending.length);
    renderPending();
  }

  function loadPending(force) {
    if (!state.token) return;
    // 방금 받은 목록이 있으면 다시 부르지 않습니다(중복 호출 제거).
    if (!force && state.pendingAt && Date.now() - state.pendingAt < 60000) {
      renderPending();
      return;
    }
    if (state.pendingLoading) return;
    state.pendingLoading = true;
    KS.api({ api: 'pending', token: state.token, fresh: force ? 1 : undefined }, { timeout: 18000 })
      .then(function (res) {
        state.pendingLoading = false;
        if (!res || !res.ok) {
          if (res && res.code === 'auth') { handleAuthLost(); return; }
          throw new Error((res && res.error) || '가입 대기 목록을 불러오지 못했습니다.');
        }
        setPendingData(res.pending, res.counts);
      })
      .catch(function (err) {
        state.pendingLoading = false;
        el.pendingList.innerHTML = '<p class="empty"><b>불러오지 못했습니다</b>' + KS.esc(err.message || '') + '</p>';
      });
  }

  function renderPending() {
    if (!state.pending.length) {
      el.pendingList.innerHTML = '<p class="empty"><b>대기 중인 신청이 없습니다</b>구글 폼으로 신청이 들어오면 이곳에 표시됩니다.</p>';
      return;
    }
    el.pendingList.innerHTML = state.pending.map(function (p) {
      var dup = '';
      if (p.dup && p.dup.isDup) {
        var bits = [];
        if (p.dup.tel) bits.push('연락처 중복: ' + p.dup.tel);
        if (p.dup.dongHo) bits.push('동·호수 중복: ' + p.dup.dongHo);
        dup = '<div class="p-dup">⚠ ' + KS.esc(bits.join(' / ')) + '</div>';
      }
      return '<article class="pending" data-row="' + p.row + '">' +
        '<div class="p-head"><span class="p-name">' + KS.esc(p.name) + '</span>' +
          '<span class="badge ' + (p.category === '활동' ? 'active' : '') + '">' + KS.esc(p.categoryLabel) + '</span>' +
          '<span class="p-at">' + KS.esc(shortAt(p.at)) + '</span></div>' +
        '<div class="p-line"><b>' + KS.esc(p.dongHo) + '</b> · ' + KS.esc(p.occupy) + '</div>' +
        '<div class="p-line">' + KS.esc(p.tel || '연락처 없음') + '</div>' +
        (p.expertise.length || p.interests.length ? KS.tagsHTML(p.expertise.concat(p.interests), 3) : '') +
        (p.hope ? '<div class="p-line">희망: ' + KS.esc(p.hope.slice(0, 60)) + '</div>' : '') +
        dup +
        '<div class="p-actions">' +
          '<button type="button" class="btn-approve" data-act="approve" data-row="' + p.row + '">승인</button>' +
          '<button type="button" class="btn-reject" data-act="reject" data-row="' + p.row + '">반려</button>' +
        '</div></article>';
    }).join('');
  }

  function shortAt(s) {
    var m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})\s+(\d{2}):(\d{2})/);
    if (!m) return s || '';
    return Number(m[2]) + '.' + Number(m[3]) + ' ' + m[4] + ':' + m[5];
  }

  /* ── 인증 ─────────────────────────────────────────────── */
  function handleAuthLost() {
    saveToken('', false);
    state.admin = null;
    state.pending = [];
    try { sessionStorage.removeItem(SS_ADMIN); } catch (e) {}
    setMode('public');
    KS.toast('세션이 만료되었습니다. 다시 인증해 주세요.');
  }

  function verifyToken() {
    KS.api({ api: 'admin', token: state.token }, { timeout: 18000 })
      .then(function (res) {
        if (!res || !res.ok) throw new Error((res && res.error) || '세션이 만료되었습니다.');
        state.admin = res;
        state.fetched = true;
        try { KS.writeJSON(sessionStorage, SS_ADMIN, { savedAt: res.readAt, data: res }); } catch (e) {}
        renderPage({ live: true });
        if (res.pending) setPendingData(res.pending, res.counts);
        else loadPending();
      })
      .catch(function (err) {
        if (isAdmin()) handleAuthLost();
        el.passErr.textContent = String(err.message || '');
      });
  }

  el.passForm.addEventListener('submit', function (e) {
    e.preventDefault();
    var code = el.pass.value.trim();
    if (!code) { el.passErr.textContent = '비밀번호를 입력해 주세요.'; return; }

    el.unlock.disabled = true;
    el.unlock.textContent = '확인 중…';
    el.passErr.textContent = '';

    KS.api({ api: 'login', pass: code }, { timeout: 20000 })
      .then(function (res) {
        el.unlock.disabled = false;
        el.unlock.textContent = '잠금 해제';
        if (!res || !res.ok) throw new Error((res && res.error) || '비밀번호를 확인하지 못했습니다.');
        if (!res.token) throw new Error('세션을 받지 못했습니다. 다시 시도해 주세요.');

        saveToken(res.token, el.remember.checked, tokenExpiry(res));
        state.admin = res;
        state.fetched = true;
        try { KS.writeJSON(sessionStorage, SS_ADMIN, { savedAt: res.readAt, data: res }); } catch (ev) {}
        closeLock();
        setMode('admin', { verified: true });
        // login 응답에 명부와 가입대기가 함께 옵니다 — 추가 호출 없음
        if (res.pending) setPendingData(res.pending, res.counts);
        else loadPending();
        renderPage({ live: true });
        KS.toast('임원 모드로 전환했습니다.');
      })
      .catch(function (err) {
        el.unlock.disabled = false;
        el.unlock.textContent = '잠금 해제';
        el.passErr.textContent = err.message || '비밀번호가 올바르지 않습니다.';
        el.pass.select();
      });
  });

  el.pass.addEventListener('input', function () { el.passErr.textContent = ''; });
  el.lockClose.addEventListener('click', closeLock);
  el.lockModal.addEventListener('click', function (e) {
    if (e.target === el.lockModal) closeLock();
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && !el.lockModal.hidden) closeLock();
  });

  /* ── 모드 버튼 ────────────────────────────────────────── */
  el.modeBtn.addEventListener('click', function () {
    if (isAdmin()) setMode('public');
    else enterAdmin();
  });
  el.footMode.addEventListener('click', function (e) {
    e.preventDefault();
    if (isAdmin()) setMode('public'); else enterAdmin();
  });

  el.lockBtn.addEventListener('click', function () {
    var token = state.token;
    saveToken('', false);
    state.admin = null;
    state.pending = [];
    try { sessionStorage.removeItem(SS_ADMIN); } catch (e) {}
    if (token) KS.api({ api: 'logout', token: token }).catch(function () {});
    setMode('public');
    KS.toast('로그아웃했습니다.');
  });

  /* ── 목록 이벤트 ──────────────────────────────────────── */
  el.list.addEventListener('click', function (e) {
    var toggle = e.target.closest('.card-chevron');
    if (toggle) { toggleCard(toggle.closest('.member')); return; }
    var call = e.target.closest('.act.call');
    if (call) { location.href = 'tel:' + call.dataset.tel; return; }
    var sms = e.target.closest('.act.sms');
    if (sms) { location.href = 'sms:' + sms.dataset.sms + '&body=' + sms.dataset.body; return; }
    var copy = e.target.closest('.act[data-copy]');
    if (copy) { KS.copy(copy.dataset.copy, '연락처를 복사했습니다.'); return; }

    // 카드 어디를 눌러도 상세가 열립니다(상세 안·전화번호 링크 제외).
    var card = e.target.closest('.member');
    if (card && !e.target.closest('.expand') && !e.target.closest('a')) toggleCard(card);
  });

  function toggleCard(card) {
    if (!card) return;
    var toggle = card.querySelector('.card-chevron');
    var box = card.querySelector('.expand');
    if (!toggle || !box) return;
    var open = toggle.getAttribute('aria-expanded') === 'true';
    toggle.setAttribute('aria-expanded', open ? 'false' : 'true');
    toggle.setAttribute('aria-label', open ? '자세히 보기' : '접기');
    box.hidden = open;
  }

  el.pendingList.addEventListener('click', function (e) {
    var b = e.target.closest('button[data-act]');
    if (!b) return;
    var row = Number(b.dataset.row);
    var item = state.pending.filter(function (p) { return p.row === row; })[0];
    if (!item) return;
    var act = b.dataset.act;

    if (act === 'approve') {
      if (!confirm(item.name + ' 님(' + item.dongHo + ')을 ' + item.categoryLabel + '로 명부에 반영할까요?')) return;
    } else if (!confirm(item.name + ' 님의 가입 신청을 반려할까요?\n명부에는 반영되지 않습니다.')) {
      return;
    }
    handlePendingAction(item, act);
  });

  /** 승인·반려 — 누른 즉시 화면에 반영하고, 실패하면 되돌립니다. */
  function handlePendingAction(item, act) {
    var row = item.row;
    var label = act === 'approve' ? '승인' : '반려';
    var snapshot = state.pending.slice();

    state.pending = state.pending.filter(function (p) { return p.row !== row; });
    state.pendingAt = Date.now();
    setPendingBadge(state.pending.length);
    renderPending();

    KS.api({ api: act, row: row, token: state.token }, { timeout: 25000 })
      .then(function (res) {
        if (!res || !res.ok) throw new Error((res && res.error) || (label + '하지 못했습니다.'));
        // 응답에 최신 가입대기·명부가 함께 옵니다 — 다시 조회하지 않습니다.
        if (res.pending) setPendingData(res.pending, res.counts);
        else loadPending(true);
        if (res.members) {
          state.admin = res;
          state.fetched = true;
          try { KS.writeJSON(sessionStorage, SS_ADMIN, { savedAt: res.readAt, data: res }); } catch (e) {}
          renderPage({ live: true });
        }
        KS.toast(res.message || (label + '했습니다.'));
      })
      .catch(function (err) {
        state.pending = snapshot;
        state.pendingAt = Date.now();
        setPendingBadge(snapshot.length);
        renderPending();
        KS.toast(err.message || (label + '하지 못했습니다.'));
      });
  }

  el.tabMembers.addEventListener('click', function () { setView('members'); });
  el.tabPending.addEventListener('click', function () { setView('pending'); });

  /* ── 검색·필터 ────────────────────────────────────────── */
  var qTimer = null;
  el.q.addEventListener('input', function () {
    el.qClear.classList.toggle('show', !!el.q.value);
    clearTimeout(qTimer);
    qTimer = setTimeout(function () { state.q = el.q.value; renderList(); }, 110);
  });
  el.qClear.addEventListener('click', function () {
    el.q.value = ''; el.qClear.classList.remove('show'); state.q = ''; renderList(); el.q.focus();
  });

  el.seg.addEventListener('click', function (e) {
    var b = e.target.closest('button[data-seg]');
    if (!b) return;
    state.seg = b.dataset.seg;
    el.seg.querySelectorAll('button').forEach(function (x) {
      x.setAttribute('aria-pressed', x === b ? 'true' : 'false');
    });
    renderList();
  });

  el.fDong.addEventListener('change', function () { state.dong = el.fDong.value; renderList(); });
  el.dongMore.addEventListener('click', function () {
    state.dongAll = !state.dongAll;
    renderDong((data() && data().stats) || {});
  });

  /* ── 불러오기 ─────────────────────────────────────────── */
  function loadPublic(fromRefresh) {
    el.refresh.classList.add('spin');
    KS.api({ api: 'public', fresh: fromRefresh ? 1 : undefined }, { timeout: fromRefresh ? 20000 : 15000 })
      .then(function (res) {
        el.refresh.classList.remove('spin');
        state.fetched = true;
        if (!res || !res.ok) throw new Error((res && res.error) || '명부를 불러오지 못했습니다.');
        state.pub = res;
        KS.writeJSON(localStorage, LS_PUBLIC, { savedAt: res.readAt || res.serverTime, data: res });
        if (!isAdmin()) renderPage({ live: true });
        if (fromRefresh) KS.toast('최신 명부로 새로고침했습니다.');
      })
      .catch(function (err) {
        el.refresh.classList.remove('spin');
        state.fetched = true;
        if (state.pub) {
          KS.toast('최신 정보를 받지 못해 저장된 명부를 보여 드립니다.');
          if (!isAdmin()) renderList();
          return;
        }
        if (isAdmin()) return;
        el.resultLine.textContent = '';
        el.list.innerHTML = '<div class="error-box"><b>명부를 불러오지 못했습니다</b>' + KS.esc(err.message || '') +
          '<br><button type="button" id="retry">다시 시도</button></div>';
        var r = document.getElementById('retry');
        if (r) r.addEventListener('click', function () { loadPublic(true); });
      });
  }

  function loadAdmin(quiet) {
    if (!state.token) return;
    if (!quiet) el.refresh.classList.add('spin');
    KS.api({ api: 'admin', token: state.token, fresh: quiet ? undefined : 1 }, { timeout: 20000 })
      .then(function (res) {
        el.refresh.classList.remove('spin');
        if (!res || !res.ok) {
          if (res && res.code === 'auth') { handleAuthLost(); return; }
          throw new Error((res && res.error) || '불러오지 못했습니다.');
        }
        state.admin = res;
        state.fetched = true;
        try { KS.writeJSON(sessionStorage, SS_ADMIN, { savedAt: res.readAt, data: res }); } catch (e) {}
        renderPage({ live: true });
        if (!quiet) KS.toast('최신 명부로 새로고침했습니다.');
      })
      .catch(function (err) {
        el.refresh.classList.remove('spin');
        KS.toast(err.message || '새로고침하지 못했습니다.');
      });
  }

  el.refresh.addEventListener('click', function () {
    if (isAdmin()) { loadAdmin(false); loadPending(true); }
    else loadPublic(true);
  });

  /* ── CSV ──────────────────────────────────────────────── */
  el.csv.addEventListener('click', function () {
    var rows = filtered();
    if (!rows.length) { KS.toast('내보낼 회원이 없습니다.'); return; }

    var head = ['순번', '성명', '동', '호수', '연락처', '회원 구분', '직책',
                '관심 사업 분야', '전문 분야 / 경험', '단지 개선 희망 사항', '비고'];
    var lines = [head.join(',')];
    rows.forEach(function (m) {
      lines.push([
        m.no, m.name, m.dong, m.ho, m.tel, m.categoryLabel, m.role,
        m.interests.join(' / '), m.expertise.join(' / '), m.hope, m.note
      ].map(csvCell).join(','));
    });

    var blob = new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    var d = new Date();
    var stamp = d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate());
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = '칸소리_회원명부_' + stamp + '.csv';
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    KS.toast(rows.length + '명을 CSV로 내려받았습니다.');
  });

  function csvCell(v) {
    var s = String(v == null ? '' : v).replace(/\r\n/g, ' ');
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function pad(n) { return n < 10 ? '0' + n : String(n); }

  /* ── 시작 ─────────────────────────────────────────────── */
  el.seg.querySelector('[data-seg="active"]').firstChild.nodeValue = '임원·활동 ';

  // 만료된 임원 세션(24시간)은 열어도 없도록 처음에 청소합니다.
  readToken(false);

  var cachedPub = KS.readJSON(localStorage, LS_PUBLIC);
  if (cachedPub && cachedPub.data) {
    state.pub = cachedPub.data;
    renderPage({ savedAt: cachedPub.savedAt });
  } else {
    renderList();
  }
  loadPublic(false);

  KS.api({ api: 'form' }, { timeout: 12000 }).then(function (res) {
    if (res && res.ok && res.url) {
      el.apply.href = res.url;
      el.apply.target = '_blank';
      el.apply.rel = 'noopener';
      el.apply.hidden = false;
      el.footSep.hidden = false;
    }
  }).catch(function () {});

  if (/[?&#]admin\b/i.test(location.href)) {
    enterAdmin();
  }

  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState !== 'visible' || !state.at) return;
    if (Date.now() - state.at > 300000) {
      if (isAdmin()) loadAdmin(true); else loadPublic(false);
    }
  });
})();
