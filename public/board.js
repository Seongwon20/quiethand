// 청중 화면과 발표자 화면이 함께 쓰는 질문 목록 로직
(function () {
  const VOTER_KEY = 'qh-voter';
  function voterId() {
    let id = localStorage.getItem(VOTER_KEY);
    if (!id) {
      id = (crypto.randomUUID && crypto.randomUUID()) || String(Math.random()).slice(2) + Date.now();
      localStorage.setItem(VOTER_KEY, id);
    }
    return id;
  }

  async function api(path, { method = 'GET', body, hostKey } = {}) {
    const headers = { 'Content-Type': 'application/json' };
    if (hostKey) headers['X-Host-Key'] = hostKey;
    const res = await fetch(path, { method, headers, body: body ? JSON.stringify(body) : undefined });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(data.error || '요청에 실패했어요.'), { status: res.status });
    return data;
  }

  function timeAgo(ts) {
    const s = Math.max(0, Math.round((Date.now() - ts) / 1000));
    if (s < 60) return '방금';
    if (s < 3600) return `${Math.floor(s / 60)}분 전`;
    return `${Math.floor(s / 3600)}시간 전`;
  }

  // 답변 완료는 항상 아래로, 그 안에서 선택한 기준으로 정렬
  function sortQuestions(list, mode) {
    return [...list].sort((a, b) =>
      (a.answered - b.answered) ||
      (mode === 'top' ? b.likes - a.likes : 0) ||
      b.createdAt - a.createdAt);
  }

  function createBoard({ code, listEl, countEl, liveEl, sortEl, renderItem, onPresence, onRender, currentPage }) {
    const state = new Map();
    let mode = localStorage.getItem('qh-sort') || 'new';
    const savedBtn = sortEl.querySelector(`[data-sort="${mode}"]`);
    if (!savedBtn || savedBtn.hidden) mode = 'new';
    const freshIds = new Set();

    function setMode(m) {
      mode = m;
      localStorage.setItem('qh-sort', m);
      sortEl.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.sort === m)));
      render();
    }
    sortEl.addEventListener('click', (e) => { const b = e.target.closest('button[data-sort]'); if (b) setMode(b.dataset.sort); });

    // FLIP: 순서가 바뀔 때 카드가 미끄러지듯 이동
    function render() {
      const before = new Map([...listEl.children].map((el) => [el.dataset.id, el.getBoundingClientRect().top]));
      const all = [...state.values()];
      const page = currentPage ? currentPage() : null;
      const byPage = mode === 'page' && page != null;
      const items = byPage
        ? sortQuestions(all.filter((q) => q.slide === page), 'top')
        : sortQuestions(all, mode === 'page' ? 'new' : mode);
      listEl.innerHTML = '';
      if (!items.length) {
        listEl.innerHTML = byPage
          ? '<li class="empty">이 페이지에 대한 질문이 아직 없어요.</li>'
          : '<li class="empty">아직 질문이 없어요.<br>첫 질문을 남겨 보세요 🙋</li>';
      }
      for (const q of items) {
        const el = renderItem(q);
        el.dataset.id = q.id;
        if (freshIds.has(q.id)) { el.classList.add('fresh'); freshIds.delete(q.id); }
        listEl.appendChild(el);
      }
      for (const el of listEl.children) {
        const prev = before.get(el.dataset.id);
        if (prev == null) continue;
        const dy = prev - el.getBoundingClientRect().top;
        if (!dy) continue;
        el.animate([{ transform: `translateY(${dy}px)` }, { transform: 'none' }], { duration: 300, easing: 'cubic-bezier(.2,.8,.2,1)' });
      }
      const open = items.filter((q) => !q.answered).length;
      countEl.textContent = `질문 ${items.length}개` + (items.length !== open ? ` · 답변 대기 ${open}` : '');
      onRender && onRender(sortQuestions(all, 'new'));
    }

    async function load() {
      const list = await api(`/api/rooms/${code}/questions?voterId=${encodeURIComponent(voterId())}`);
      state.clear();
      list.forEach((q) => state.set(q.id, q));
      render();
    }

    const socket = io();
    socket.on('connect', () => { liveEl.classList.remove('off'); socket.emit('join', code); load(); });
    socket.on('disconnect', () => { liveEl.classList.add('off'); liveEl.textContent = '재연결 중…'; });
    socket.on('presence', (n) => { liveEl.textContent = `실시간 · ${n}명 접속`; onPresence && onPresence(n); });
    socket.on('question:new', (q) => { freshIds.add(q.id); state.set(q.id, { ...q, likedByMe: false }); render(); });
    socket.on('question:update', (q) => {
      const old = state.get(q.id);
      state.set(q.id, { ...q, likedByMe: old ? old.likedByMe : false });
      render();
    });
    socket.on('question:remove', ({ id }) => { state.delete(id); render(); });
    socket.on('question:restore', () => load());
    setInterval(render, 60000); // "n분 전" 갱신

    setMode(mode);
    return {
      socket,
      get: (id) => state.get(id),
      set: (q) => { state.set(q.id, q); render(); },
      render,
    };
  }

  function escapeText(el, text) { el.textContent = text; return el; }

  window.QH = { voterId, api, timeAgo, createBoard, escapeText };
})();
