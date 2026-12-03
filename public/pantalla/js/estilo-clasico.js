// ESTILO 1: Bingo clásico oscuro. Solo dibuja; los datos vienen del servidor.
(function () {
  const { LETRAS, letra, esc, reiniciarAnim } = window.BingoComun;
  const estilo = {
    montar(root) {
      root.className = 'est-clasico';
      let filas = '';
      LETRAS.forEach((L, i) => {
        filas += `<div class="letra l-${L}"><span>${L}</span></div>`;
        for (let k = 1; k <= 15; k++) { const n = i * 15 + k; filas += `<div class="celda" data-n="${n}"><span class="bola">${n}</span></div>`; }
      });
      root.innerHTML = `
        <div class="tablero">${filas}</div>
        <div class="inferior">
          <section class="panel info"><p>Partida: <b data-r="partida"></b></p><p>Bolas: <b data-r="bolas"></b></p><p>Modo: <b data-r="modo"></b></p><p class="recientes" data-r="recientes"></p></section>
          <section class="panel ultima"><h2>Última bola</h2><div class="esfera" data-r="esfera"><span class="disco" data-r="ultima">—</span></div></section>
          <section class="panel mensaje" data-r="mensaje"><p data-r="texto"></p><small data-r="gan"></small></section>
        </div>`;
      root._r = {};
      root.querySelectorAll('[data-r]').forEach((e) => { root._r[e.dataset.r] = e; });
      root._celdas = [...root.querySelectorAll('.celda')];
      root._ult = null;
    },
    actualizar(root, e) {
      const r = root._r, set = new Set(e.bolas);
      root._celdas.forEach((c) => c.classList.toggle('salio', set.has(Number(c.dataset.n))));
      r.partida.textContent = e.partida ? '#' + e.partida.numero : '—';
      r.bolas.textContent = `${e.bolas.length} / 75`;
      r.modo.textContent = e.patron;
      r.recientes.innerHTML = e.bolas.length ? '<span>Últimas:</span>' + e.bolas.slice(-6).reverse().map((n) => `<i>${letra(n)}${n}</i>`).join('') : '';
      root._celdas.forEach((c) => c.classList.toggle('nuevo', Number(c.dataset.n) === e.ultima));
      r.ultima.textContent = e.ultima ?? '—';
      if (e.ultima !== root._ult) { if (e.ultima) reiniciarAnim(r.esfera, 'entra'); root._ult = e.ultima; }
      r.texto.textContent = e.anuncio?.texto || '';
      r.gan.textContent = ['terna', 'bingo', 'fin'].includes(e.anuncio?.tipo) ? (e.ganadores || []).filter((g) => g.tipo === (e.anuncio.tipo === 'fin' ? 'bingo' : e.anuncio.tipo)).map((g) => `${g.nombre} (cartón ${g.carton}): $${Number(g.premio).toLocaleString('es-CO')}`).join(' · ') : '';
      r.mensaje.dataset.tipo = e.anuncio?.tipo || 'bienvenida';
    },
  };
  (window.BingoEstilos = window.BingoEstilos || {}).clasico = estilo;
})();

