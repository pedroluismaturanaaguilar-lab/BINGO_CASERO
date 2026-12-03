// Utilidades compartidas por los dos estilos del televisor.
window.BingoComun = {
  LETRAS: ['B', 'I', 'N', 'G', 'O'],
  letra(n) { return 'BINGO'[Math.min(4, Math.floor((n - 1) / 15))]; },
  esc(t) { return String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); },
  reiniciarAnim(el, clase) { el.classList.remove(clase); void el.offsetWidth; el.classList.add(clase); },
};

