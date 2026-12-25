// courses page: filter chips (all / recorded online / in person or live)
(function () {
  const bar = document.querySelector('.cx-filters'); if (!bar) return;
  let cur = 'all';
  function apply() {
    const cards = document.querySelectorAll('#formations-row .ccard');
    let shown = 0;
    cards.forEach(c => { const ok = cur === 'all' || c.dataset.kind === cur; c.classList.toggle('hide', !ok); if (ok) shown++; });
    const e = document.getElementById('cx-empty'); if (e) e.hidden = !!shown || !cards.length;
  }
  bar.addEventListener('click', e => {
    const b = e.target.closest('button[data-f]'); if (!b) return;
    cur = b.dataset.f; bar.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); apply();
  });
  const row = document.getElementById('formations-row');
  if (row) new MutationObserver(apply).observe(row, { childList: true });
})();
