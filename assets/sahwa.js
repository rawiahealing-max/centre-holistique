// Sahwa course page: shows the state of each lesson from its data-video / data-free attributes.
//   no video            → «قريباً»
//   video + free="1"    → «▶ مشاهدة مجانية», plays on this page
//   video + free="0"    → «🔒 للمشتركين» (buyers watch it in account.html → دوراتي)
(function () {
  const yt = u => { const m = (u || '').match(/(?:youtube\.com\/(?:watch\?v=|shorts\/|embed\/|live\/)|youtu\.be\/)([\w-]{6,})/); return m ? `https://www.youtube-nocookie.com/embed/${m[1]}?rel=0&modestbranding=1&autoplay=1` : ''; };
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const player = document.getElementById('sh-player'), frame = document.getElementById('sh-frame'), title = document.getElementById('sh-player-title');

  document.querySelectorAll('.sh-lesson').forEach(li => {
    const v = (li.dataset.video || '').trim(), free = li.dataset.free === '1';
    const b = document.createElement('span');
    if (!v) { b.className = 'sh-badge soon'; b.textContent = 'قريباً'; }
    else if (free) { b.className = 'sh-badge free'; b.textContent = '▶ مشاهدة مجانية'; li.classList.add('can-play'); li.tabIndex = 0; }
    else { b.className = 'sh-badge lock'; b.textContent = '🔒 للمشتركين'; }
    if (li.dataset.pdf === '1') { const k = document.createElement('span'); k.className = 'sh-badge pdf'; k.textContent = '📄 كتيّب'; li.appendChild(k); }
    li.appendChild(b);
    if (v && free) {
      const play = () => {
        const e = yt(v);
        frame.innerHTML = e ? `<iframe src="${esc(e)}" allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen></iframe>`
          : `<video src="${esc(v)}" controls autoplay playsinline controlslist="nodownload"></video>`;
        title.textContent = li.querySelector('.sh-t').textContent;
        player.hidden = false; player.scrollIntoView({ behavior: 'smooth', block: 'center' });
      };
      li.addEventListener('click', play);
      li.addEventListener('keydown', e => { if (e.key === 'Enter') play(); });
    }
  });
  document.getElementById('sh-player-close')?.addEventListener('click', () => { frame.innerHTML = ''; player.hidden = true; });
})();
