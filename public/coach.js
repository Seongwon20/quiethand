// 처음 온 사람을 위한 사용 안내: 다음에 누를 곳 하나에 물결 효과 + 말풍선
// QHCoach.show(el, '말풍선 문구', { place, ripple, step: '3/15', next: '다음', onNext })
//   place: 'top' | 'top-end' | 'bottom' | 'left'
//   el은 같은 사이트의 iframe(휴대폰 미리보기) 안 요소여도 된다
// QHCoach.clear(), QHCoach.isOff(), QHCoach.turnOn()
(function () {
  const OFF_KEY = 'qh-coach-off';
  let target = null;
  let tip = null;
  let key = '';
  let raf = 0;
  let watchedDoc = null;

  const isOff = () => { try { return localStorage.getItem(OFF_KEY) === '1'; } catch { return false; } };
  const turnOn = () => { try { localStorage.removeItem(OFF_KEY); } catch {} };

  // 요소가 iframe 안에 있으면 그 iframe의 위치만큼 더해서 이 화면 기준 좌표를 만든다
  function rectOf(el) {
    const r = el.getBoundingClientRect();
    if (el.ownerDocument === document) return r;
    const frame = [...document.querySelectorAll('iframe')].find((f) => {
      try { return f.contentDocument === el.ownerDocument; } catch { return false; }
    });
    if (!frame) return r;
    const f = frame.getBoundingClientRect();
    const x = f.left + frame.clientLeft;
    const y = f.top + frame.clientTop;
    return { left: r.left + x, right: r.right + x, top: r.top + y, bottom: r.bottom + y, width: r.width, height: r.height };
  }

  function place() {
    raf = 0;
    if (!target || !tip) return;
    if (!target.isConnected) return clear();
    const r = rectOf(target);
    const hidden = r.width === 0 && r.height === 0;
    tip.style.visibility = hidden ? 'hidden' : '';
    if (hidden) return;
    const t = tip.getBoundingClientRect();
    const gap = 12;
    const where = tip.dataset.place;
    let x, y;
    if (where === 'left') {
      x = r.left - t.width - gap;
      y = r.top + r.height / 2 - t.height / 2;
    } else {
      x = where === 'top-end' ? r.right - t.width - 16 : r.left + r.width / 2 - t.width / 2;
      y = where === 'bottom' ? r.bottom + gap : r.top - t.height - gap;
    }
    x = Math.max(8, Math.min(x, window.innerWidth - t.width - 8));
    y = Math.max(8, Math.min(y, window.innerHeight - t.height - 8));
    tip.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
  }
  const schedule = () => { if (!raf) raf = requestAnimationFrame(place); };
  window.addEventListener('scroll', schedule, true);
  window.addEventListener('resize', schedule);

  function watch(doc) {
    if (watchedDoc === doc || doc === document) return;
    if (watchedDoc) watchedDoc.removeEventListener('scroll', schedule, true);
    watchedDoc = doc;
    doc.addEventListener('scroll', schedule, true);
  }

  // 화면 밖이거나 아래쪽 고정 입력창에 가려질 위치면 가운데로 부드럽게 스크롤
  const BOTTOM_BAR = 140;
  function reveal(el) {
    const r = el.getBoundingClientRect();
    const view = el.ownerDocument.defaultView;
    const fixed = el.closest && el.closest('.composer'); // 고정 입력창 자체는 스크롤할 필요 없음
    if (!fixed && (r.top < 0 || r.bottom > view.innerHeight - BOTTOM_BAR)) el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    if (el.ownerDocument !== document) {
      const fr = rectOf(el);
      if (fr.top < 0 || fr.bottom > window.innerHeight) window.scrollBy({ top: fr.top - window.innerHeight / 2, behavior: 'smooth' });
    }
  }

  function clear() {
    if (target) target.classList.remove('coach');
    if (tip) tip.remove();
    target = null;
    tip = null;
    key = '';
  }

  function show(el, text, { place: where = 'top', ripple = true, step = '', next = '', onNext } = {}) {
    if (isOff() || !el) return clear();
    const k = [text, where, ripple, step, next].join('|');
    if (target === el && tip && key === k) return schedule();
    clear();
    target = el;
    key = k;
    if (ripple) el.classList.add('coach');
    watch(el.ownerDocument);
    tip = document.createElement('div');
    tip.className = 'coach-tip';
    tip.dataset.place = where;
    tip.setAttribute('role', 'status');
    tip.innerHTML = '<span class="coach-step"></span><span class="coach-text"></span>' +
      '<button type="button" class="coach-next"></button><button type="button" class="coach-off">안내 끄기</button>';
    tip.querySelector('.coach-text').textContent = text;
    tip.querySelector('.coach-step').textContent = step;
    tip.querySelector('.coach-step').hidden = !step;
    const nextBtn = tip.querySelector('.coach-next');
    nextBtn.textContent = next;
    nextBtn.hidden = !next;
    nextBtn.addEventListener('click', () => onNext && onNext());
    tip.querySelector('.coach-off').addEventListener('click', () => {
      try { localStorage.setItem(OFF_KEY, '1'); } catch {}
      clear();
    });
    document.body.appendChild(tip);
    reveal(el);
    place();
  }

  window.QHCoach = { show, clear, isOff, turnOn };
})();
