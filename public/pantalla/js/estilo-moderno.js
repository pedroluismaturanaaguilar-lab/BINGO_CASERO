// ESTILO 2: Bingo moderno iluminado. Mismos datos que el clásico, otra apariencia.
(function () {
  const { LETRAS, letra, esc, reiniciarAnim } = window.BingoComun;
  const bolita = (n) => `<span class="mini b-${letra(n)}"><i>${letra(n)}</i><b>${n}</b></span>`;
  const estilo = {
    montar(root) {
      root.className = 'est-moderno';
      let filas = '';
      LETRAS.forEach((L, i) => {
        filas += `<div class="letra l-${L}"><span>${L}</span></div>`;
        for (let k = 1; k <= 15; k++) { const n = i * 15 + k; filas += `<div class="celda" data-n="${n}">${n}</div>`; }
      });
      root.innerHTML = `
        <div class="tablero">${filas}</div>
        <div class="inferior">
          <section class="recientes"><h3>Últimas bolas</h3><div class="fila" data-r="recientes"></div></section>
          <section class="centro"><div class="bola-grande" data-r="grande"><i data-r="gl"></i><b data-r="gn">—</b></div><div class="banner" data-r="banner"></div></section>
          <section class="datos"><p>Partida: <b data-r="partida"></b></p><p>Bolas: <b data-r="bolas"></b></p><p>Modo: <b data-r="modo"></b></p></section>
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
      root._celdas.forEach((c) => c.classList.toggle('nuevo', Number(c.dataset.n) === e.ultima));
      r.bolas.textContent = `${e.bolas.length} / 75`;
      r.modo.textContent = e.patron;
      r.recientes.innerHTML = e.bolas.slice(-5).reverse().map(bolita).join('') || '<em>Sin bolas todavía</em>';
      r.gl.textContent = e.ultima ? letra(e.ultima) : '';
      r.gn.textContent = e.ultima ?? '—';
      r.grande.dataset.letra = e.ultima ? letra(e.ultima) : '';
      const tipo = e.anuncio?.tipo || 'bienvenida';
      r.banner.dataset.tipo = tipo;
      const gan = ['terna', 'bingo', 'fin'].includes(tipo) ? (e.ganadores || []).filter((g) => g.tipo === (tipo === 'fin' ? 'bingo' : tipo)).map((g) => `${g.nombre} · cartón ${g.carton} · $${Number(g.premio).toLocaleString('es-CO')}`).join('  |  ') : '';
      r.banner.textContent = (tipo === 'bienvenida' || tipo === 'inicio' || tipo === 'reanuda') && e.ultima ? `¡Número ${e.ultima}!` : ((e.anuncio?.texto || '') + (gan ? '  ' + gan : ''));
      if (e.ultima !== root._ult) { if (e.ultima) reiniciarAnim(r.grande, 'entra'); root._ult = e.ultima; }
    },
  };
  (window.BingoEstilos = window.BingoEstilos || {}).moderno = estilo;
})();

