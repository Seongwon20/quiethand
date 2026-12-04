// 처음 온 사람을 위한 사용 안내: 다음에 누를 곳 하나에 물결 효과 + 말풍선
// QHCoach.show(el, '말풍선 문구', { place: 'top' | 'top-end' | 'bottom' | 'left', ripple: true }) / QHCoach.clear()
(function () {
  const OFF_KEY = 'qh-coach-off';
  let target = null;
  let tip = null;
  let raf = 0;

  const isOff = () => { try { return localStorage.getItem(OFF_KEY) === '1'; } catch { return false; } };

  function place() {
    raf = 0;
    if (!target || !tip) return;
    const r = target.getBoundingClientRect();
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

  function clear() {
    if (target) target.classList.remove('coach');
    if (tip) tip.remove();
    target = null;
    tip = null;
  }

  function show(el, text, { place: where = 'top', ripple = true } = {}) {
    if (isOff() || !el) return clear();
    if (target === el && tip && tip.querySelector('.coach-text').textContent === text) return schedule();
    clear();
    target = el;
    if (ripple) el.classList.add('coach');
    tip = document.createElement('div');
    tip.className = 'coach-tip';
    tip.dataset.place = where;
    tip.setAttribute('role', 'status');
    tip.innerHTML = '<span class="coach-text"></span><button type="button" class="coach-off" aria-label="안내 끄기">안내 끄기</button>';
    tip.querySelector('.coach-text').textContent = text;
    tip.querySelector('.coach-off').addEventListener('click', () => {
      try { localStorage.setItem(OFF_KEY, '1'); } catch {}
      clear();
    });
    document.body.appendChild(tip);
    place();
  }

  window.QHCoach = { show, clear, isOff };
})();
