// Panel administrador. Todo lo que muestra viene de la API del servidor.
(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const COP = (n) => (n < 0 ? '-$' : '$') + Math.abs(Number(n || 0)).toLocaleString('es-CO');
  const fecha = (s) => (s ? new Date(s.replace(' ', 'T') + 'Z').toLocaleString('es-CO') : '—');
  const hora = (s) => (s ? new Date(s.replace(' ', 'T') + 'Z').toLocaleTimeString('es-CO') : '—');
  const ESTADOS = { disponible: 'Disponible', pendiente: 'Pago pendiente', confirmado: 'Confirmado', bloqueado: 'Bloqueado' };
  const COLORES = { disponible: '#22a95a', pendiente: '#e0b412', confirmado: '#2563eb', bloqueado: '#e04646' };
  const NOMBRES = { clasico: 'Bingo clásico oscuro', moderno: 'Bingo moderno iluminado' };
  const MENU = [
    ['inicio', 'Inicio', '🏠'], ['jugadores', 'Jugadores', '👥'], ['cartones', 'Cartones', '🔢'], ['pagos', 'Pagos', '💵'],
    ['partidas', 'Partidas', '🎲'], ['ternas', 'Ternas y bingos', '🏆'], ['premios', 'Premios', '🎁'], ['ganga', 'Premio Ganga', '🎯'],
    ['garita', 'Garita', '💰'], ['caja', 'Caja', '🧾'], ['historial', 'Historial', '🕘'], ['diseno', 'Diseño de pantalla', '📺'], ['configuracion', 'Configuración', '⚙️'],
  ];
  let yo = null, socket = null, vista = 'inicio', ultimaValidacion = '', debounce = null;

  function aviso(texto, tipo) {
    const t = $('#toast'); t.textContent = texto; t.className = 'ver ' + (tipo || 'bien');
    clearTimeout(aviso.h); aviso.h = setTimeout(() => { t.className = ''; }, 4500);
  }
  async function api(url, { method = 'GET', body } = {}) {
    const o = { method, credentials: 'same-origin', headers: {} };
    if (method !== 'GET') { o.headers['Content-Type'] = 'application/json'; o.body = JSON.stringify(body || {}); }
    const r = await fetch(url, o);
    let d = {}; try { d = await r.json(); } catch (_) {}
    if (r.status === 401 && !url.endsWith('/login')) { yo = null; pintarLogin('Tu sesión terminó. Entra de nuevo.'); throw new Error('sesion'); }
    if (!r.ok) { const e = new Error(d.error || 'Error inesperado'); e.datos = d; throw e; }
    return d;
  }
  const dinero = (el) => { const d = el.value.replace(/\D/g, '').slice(0, 10); el.value = d ? Number(d).toLocaleString('es-CO') : ''; };
  const num = (el) => Number(String(el.value).replace(/\D/g, '')) || 0;
  const hashActual = () => location.hash || '#inicio';

  // ---------- Login ----------
  function pintarLogin(msg) {
    if (socket) { socket.disconnect(); socket = null; }
    $('#raiz').innerHTML = `<main class="login"><form id="f" autocomplete="on">
      <h1>👑 Bingo Casero 75</h1><p>Acceso del administrador</p>
      <label>Usuario<input name="usuario" autocomplete="username" required autofocus></label>
      <label>Contraseña<input name="password" type="password" autocomplete="current-password" required></label>
      <div class="error" id="err">${esc(msg || '')}</div><button class="btn" id="ent">Entrar</button></form></main>`;
    $('#f').onsubmit = async (e) => {
      e.preventDefault(); const f = new FormData(e.target); $('#ent').disabled = true;
      try { await api('/api/admin/login', { method: 'POST', body: { usuario: f.get('usuario'), password: f.get('password') } }); await iniciar(); }
      catch (er) { $('#err').textContent = er.message; $('#ent').disabled = false; }
    };
  }
  function pintarApp() {
    $('#raiz').innerHTML = `<div class="app" id="app"><aside class="lateral"><div class="marca"><span>👑</span>Bingo Casero 75</div><nav id="menu"></nav><hr>
        <a href="#" id="salir"><span>🚪</span>Cerrar sesión</a></aside><div class="velo" id="velo"></div>
      <div class="principal"><header class="barra"><button class="hamb" id="hamb" aria-label="Abrir menú">☰</button><span class="ttl" id="ttl">Inicio</span><span class="usr">👤 ${esc(yo.usuario)}</span></header>
        <main class="contenido" id="cont"></main></div></div>`;
    $('#menu').innerHTML = MENU.map(([id, n, ic]) => `<a href="#${id}" data-v="${id}"><span>${ic}</span>${n}${id === 'inicio' || id === 'pagos' ? `<small id="ins-${id}" style="background:#e0b412;color:#222" hidden></small>` : ''}</a>`).join('');
    $('#hamb').onclick = () => $('#app').classList.toggle('abierto');
    $('#velo').onclick = () => $('#app').classList.remove('abierto');
    $('#salir').onclick = async (e) => { e.preventDefault(); try { await api('/api/admin/logout', { method: 'POST' }); } catch (_) {} yo = null; pintarLogin(); };
  }
  // Una sola cola de dibujo: nunca se pinta una sección vieja encima de la que está abierta.
  let corriendo = false, repetir = false, forzarRep = false, hashPintado = '';
  async function ir(forzar = true) {
    if (!yo) return;
    if (corriendo) { repetir = true; forzarRep = forzarRep || forzar; return; }
    corriendo = true;
    try { do { repetir = false; forzarRep = false; hashPintado = hashActual(); await irReal(); } while (repetir && (forzarRep || hashActual() !== hashPintado)); } finally { corriendo = false; }
  }
  async function irReal() {
    if (!yo) return;
    vista = hashActual().slice(1);
    if (!MENU.some((m) => m[0] === vista)) vista = 'inicio';
    document.querySelectorAll('#menu a').forEach((a) => a.classList.toggle('activo', a.dataset.v === vista));
    $('#app').classList.remove('abierto');
    $('#ttl').textContent = MENU.find((m) => m[0] === vista)[1];
    try { await VISTAS[vista](); } catch (e) { if (e.message !== 'sesion') $('#cont').innerHTML = `<p class="error">${esc(e.message)}</p>`; }
  }
  const refrescarSi = (v) => { if (hashActual().slice(1) === v) ir(); }; // solo actualiza si sigues en la misma sección

  // ---------- Diálogos ----------
  function dialogo(html) {
    document.querySelectorAll('dialog.modal').forEach((d) => d.remove());
    const d = document.createElement('dialog'); d.className = 'modal'; d.innerHTML = html;
    document.body.appendChild(d); d.showModal();
    d.cerrar = () => { try { d.close(); } catch (_) {} d.remove(); };
    d.querySelectorAll('[data-x]').forEach((b) => b.addEventListener('click', d.cerrar));
    return d;
  }

  // ---------- Piezas reutilizables ----------
  const ETQ = { pendiente: 'PENDIENTE DE PAGO', confirmado: 'PAGO CONFIRMADO', rechazado: 'RECHAZADO', cancelado: 'CANCELADO POR EL JUGADOR', vencido: 'RESERVA VENCIDA' };
  function tablaGanadores(tipo, lista, titulo) {
    const pend = lista.filter((g) => g.estado_pago === 'pendiente'), total = pend.reduce((s, g) => s + g.premio, 0);
    return `<section class="caja"><h2>${titulo}</h2>
      ${lista.length ? `<div class="tablewrap"><table class="t"><tr><th>Ganador</th><th>Código</th><th>Tipo</th><th>Cartón</th><th>Partida</th><th>Hora</th><th>Premio</th><th>Estado del pago / fecha</th><th></th></tr>
      ${lista.map((g) => `<tr><td>${esc(g.nombre)}</td><td>${esc(g.codigo || '')}</td><td>${g.tipo === 'terna' ? 'TERNA' : g.modalidad === 'tabla_llena' ? 'TABLA LLENA' : 'BINGO'}</td><td>${g.carton}</td><td>#${g.partida}</td><td>${hora(g.validado_en)}</td>
        <td><b>${g.modalidad === 'tabla_llena' ? '🎁 ' + esc(g.premio_nombre) : COP(g.premio)}</b></td>
        <td>${g.estado_pago === 'pagado' ? `<span class="ok">${g.modalidad === 'tabla_llena' ? 'ENTREGADO' : 'PAGADO'}</span><br><small>${fecha(g.pagado_en)}</small>` : '<b style="color:#b45309">PENDIENTE</b>'}</td>
        <td>${g.estado_pago === 'pendiente' ? `<button class="btn verde" data-pagar="${g.id}">${g.modalidad === 'tabla_llena' ? 'ENTREGAR PREMIO' : 'PAGAR'}</button>` : ''}</td></tr>`).join('')}</table></div>`
      : `<p class="nota">Todavía no hay ganadores de ${tipo}.</p>`}
      <div class="fila-btn"><button class="btn rojo" data-pagartodos="${tipo}" data-total="${total}" data-n="${pend.length}" ${pend.length ? '' : 'disabled'}>PAGAR TODAS LAS ${tipo === 'terna' ? 'TERNAS' : 'BINGOS'} (${COP(total)})</button></div></section>`;
  }
  function enlazarPremios() {
    document.querySelectorAll('[data-pagar]').forEach((b) => b.onclick = async () => {
      const v = hashActual().slice(1); b.disabled = true;
      try { await api(`/api/admin/ganadores/${b.dataset.pagar}/pagar`, { method: 'POST' }); aviso('Premio registrado como entregado.'); } catch (e) { aviso(e.message, 'mal'); }
      refrescarSi(v);
    });
    document.querySelectorAll('[data-pagartodos]').forEach((b) => b.onclick = async () => {
      const tipo = b.dataset.pagartodos, total = Number(b.dataset.total);
      if (!confirm(`Vas a registrar como ENTREGADOS ${b.dataset.n} premio(s) de ${tipo.toUpperCase()} por un total de ${COP(total)}.\n\nCada pago quedará registrado individualmente. ¿Continuar?`)) return;
      const v = hashActual().slice(1); b.disabled = true;
      try { const r = await api('/api/admin/premios/pagar-todos', { method: 'POST', body: { tipo, total } }); aviso(`${r.pagados} premio(s) registrados por ${COP(r.total)}.`); } catch (e) { aviso(e.message, 'mal'); }
      refrescarSi(v);
    });
  }
  function tarjetaPago(p) {
    return `<div class="caja pago"><div class="pago-cab"><b>${esc(p.jugador)}</b><span class="chip ch-${p.estado}">${ETQ[p.estado]}</span></div>
      <p>${p.tipo === 'reserva' ? '📌 <b>Reserva de cartones</b>' : `${p.modalidad === 'tabla_llena' ? '🎁 Tabla Llena' : 'Partida'} <b>#${p.partida_numero}</b>`} · Cartones: <b>${p.cartones.join(', ')}</b></p>
      <p>Cantidad: <b>${p.cantidad}</b> · Precio por cartón: <b>${COP(p.precio_unitario)}</b> · Total: <b style="font-size:18px">${COP(p.total)}</b></p>
      <p class="nota">Solicitado: ${fecha(p.creado_en)}${p.estado === 'pendiente' ? ` · la reserva vence: ${fecha(p.expira_en)}` : ` · ${fecha(p.resuelto_en)}${p.resuelto_por ? ' por ' + esc(p.resuelto_por) : ''}`}</p>
      ${p.estado === 'pendiente' ? `<div class="acciones"><button class="btn verde" data-ok="${p.id}">CONFIRMAR PAGO</button><button class="btn rojo" data-no="${p.id}">RECHAZAR PAGO</button></div>`
        : p.estado === 'confirmado' ? `<button class="btn" data-comp="${p.id}">Ver comprobante</button>${p.devuelto ? ` <b class="mal">Devuelto: ${COP(p.devuelto)}</b>` : ''}` : ''}</div>`;
  }
  function enlazarPagos(lista) {
    const acc = (sel, clave, ruta, msg, ok) => document.querySelectorAll(sel).forEach((b) => b.onclick = async () => {
      const p = lista.find((x) => x.id === Number(b.dataset[clave]));
      if (!confirm(msg(p))) return;
      const v = hashActual().slice(1); document.querySelectorAll('.acciones .btn').forEach((x) => { x.disabled = true; });
      try { await api(`/api/admin/pagos/${p.id}/${ruta}`, { method: 'POST' }); aviso(ok); } catch (e) { aviso(e.message, 'mal'); }
      refrescarSi(v);
    });
    acc('[data-ok]', 'ok', 'confirmar', (p) => `¿Recibiste ${COP(p.total)} de ${p.jugador}? Se habilitarán sus cartones ${p.cartones.join(', ')} ${p.tipo === 'reserva' ? 'como reservados.' : 'para la partida #' + p.partida_numero + '.'}`, 'Pago confirmado. Los cartones quedaron habilitados.');
    acc('[data-no]', 'no', 'rechazar', (p) => `¿Rechazar el pago de ${p.jugador}? Sus cartones volverán a estar disponibles.`, 'Pago rechazado. Los cartones volvieron a estar disponibles.');
    document.querySelectorAll('[data-comp]').forEach((b) => b.onclick = () => comprobante(lista.find((x) => x.id === Number(b.dataset.comp))));
  }
  function comprobante(p) {
    dialogo(`<h2>Comprobante ${esc(p.comprobante)}</h2><p>Jugador: <b>${esc(p.jugador)}</b><br>Partida: <b>#${p.partida_numero}</b><br>Cartones: <b>${p.cartones.join(', ')}</b><br>
      Cantidad: <b>${p.cantidad}</b> × ${COP(p.precio_unitario)}<br>Total: <b>${COP(p.total)}</b><br>Estado: <b>${ETQ[p.estado]}</b><br>Fecha: ${fecha(p.resuelto_en || p.creado_en)}${p.resuelto_por ? '<br>Atendido por: ' + esc(p.resuelto_por) : ''}</p><button class="btn" data-x>Cerrar</button>`);
  }
  const econ = (p) => `<div class="econ"><div><small>Recaudado</small><b>${COP(p.recaudado)}</b></div><div><small>Garita</small><b>${COP(p.garita)}</b></div>
    <div><small>${p.modalidad === 'tabla_llena' ? 'Fondo recaudado para el premio' : 'Fondo de premios'}</small><b>${COP(p.fondo_premios)}</b></div>
    ${p.modalidad === 'tabla_llena' ? '' : `<div><small>Terna (${p.pct_terna}%)</small><b>${COP(p.fondo_terna)}</b></div><div><small>Bingo (${p.pct_bingo}%)</small><b>${COP(p.fondo_bingo)}</b></div>`}</div>`;

  // ---------- Controles de partida (Inicio, Partidas y Premio Ganga) ----------
  const enCurso = (p) => ['en_juego', 'pausada', 'bingo'].includes(p.estado);
  function botonesPartida(p, otraEnCurso) {
    const id = `data-pid="${p.id}" data-num="${p.numero}"`, b = [];
    if (p.estado === 'abierta' || p.estado === 'apuestas_cerradas') {
      if (p.estado === 'abierta') b.push(`<button class="btn grande" data-act="cerrar" ${id} ${p.cartones_reservados ? '' : 'disabled'}>🔒 CERRAR COMPRAS</button>`);
      b.push(`<button class="btn verde grande" data-act="iniciar" ${id} ${p.cartones_reservados && !otraEnCurso ? '' : 'disabled'}>▶ INICIAR PARTIDA</button>`);
    }
    if (p.estado === 'en_juego') b.push(`<button class="btn rojo grande" data-act="pausar" ${id}>⏸ PAUSAR PARTIDA</button>`);
    if (p.estado === 'pausada') b.push(`<button class="btn verde grande" data-act="reanudar" ${id}>▶ REANUDAR PARTIDA</button><button class="btn" data-act="terminar" ${id}>TERMINAR PARTIDA</button>`);
    if (['en_juego', 'pausada'].includes(p.estado)) b.push(`<button class="btn rojo" data-act="cancelar" ${id}>✖ CANCELAR PARTIDA</button>`);
    return b.join('');
  }
  async function accionPartida(act, pid, num) {
    const v = hashActual().slice(1);
    const ir_ = async (ruta, body, ok) => { try { await api(ruta, { method: 'POST', body }); aviso(ok); } catch (e) { aviso(e.message, 'mal'); } refrescarSi(v); };
    if (act === 'cerrar') { if (confirm(`¿Cerrar las compras de la partida #${num}?\n\nNadie podrá comprar más cartones para esta partida. Los pagos que ya estén pendientes se podrán seguir confirmando.`)) await ir_('/api/admin/partida/cerrar-compras', { partida_id: pid }, 'Compras cerradas. Puedes seguir confirmando pagos pendientes.'); }
    else if (act === 'iniciar') { if (confirm(`¿Iniciar la partida #${num}?\n\nSi las compras siguen abiertas se cerrarán. El sorteo comenzará y el televisor mostrará las bolas.`)) await ir_('/api/admin/partida/iniciar', { partida_id: pid }, '¡Partida iniciada!'); }
    else if (act === 'pausar') await ir_('/api/admin/partida/pausar', {}, 'Partida en pausa. Los números que salieron se conservan.');
    else if (act === 'reanudar') await ir_('/api/admin/partida/reanudar', {}, 'La partida continúa.');
    else if (act === 'terminar') { if (confirm('¿Terminar esta partida sin más sorteo? Los ganadores ya validados se conservan.')) await ir_('/api/admin/partida/terminar', {}, 'Partida terminada.'); }
    else if (act === 'cancelar') cancelarFlujo(pid, num);
  }
  // Cancelar: confirmación Sí/No -> segunda ventana: reembolsar o repetir.
  function cancelarFlujo(pid, num) {
    const d = dialogo(`<h2>¿Estás seguro de que deseas cancelar esta partida?</h2><p>Partida #${num}</p><div class="fila-btn"><button class="btn rojo" id="c-si">Sí</button><button class="btn gris" data-x>No</button></div>`);
    d.querySelector('#c-si').onclick = () => {
      const d2 = dialogo(`<h2>Partida #${num}: ¿qué quieres hacer?</h2><div class="fila-btn"><button class="btn rojo grande" id="c-reem">Reembolsar el dinero</button><button class="btn grande" id="c-rep">Repetir partida</button><button class="btn gris" data-x>Volver</button></div>`);
      const terminar = (ok) => { d2.cerrar(); aviso(ok); refrescarSi(hashActual().slice(1)); ir(); };
      d2.querySelector('#c-reem').onclick = async () => {
        try {
          const v = await api(`/api/admin/partidas/${pid}/reembolso`);
          const d3 = dialogo(`<h2>Reembolso de la partida #${num}</h2>${v.jugadores.length ? `<div class="tablewrap"><table class="t"><tr><th>Jugador</th><th>Cartones comprados</th><th>Valor pagado</th><th>A devolver</th></tr>
            ${v.jugadores.map((j) => `<tr><td>${esc(j.nombre)}<br><small>${j.codigo}</small></td><td>${j.cartones.join(', ')}</td><td>${COP(j.pagado)}</td><td><b>${COP(j.devolver)}</b></td></tr>`).join('')}
            <tr><td colspan="2"><b>TOTAL</b></td><td><b>${COP(v.total_pagado)}</b></td><td><b>${COP(v.total_devolver)}</b></td></tr></table></div>` : '<p>Nadie había pagado esta partida: no hay dinero que devolver.</p>'}
            <p class="nota">Solo se devuelve lo pagado en esta partida y no afecta a otras. Al cancelar, cada devolución queda PENDIENTE: tú la registras jugador por jugador cuando entregues el dinero.</p>
            <div class="fila-btn"><button class="btn rojo" id="c-conf">CANCELAR PARTIDA Y PREPARAR DEVOLUCIONES</button><button class="btn gris" data-x>Volver</button></div>`);
          d3.querySelector('#c-conf').onclick = async () => {
            try { await api('/api/admin/partida/cancelar', { method: 'POST', body: { partida_id: pid, opcion: 'reembolso' } }); d3.cerrar(); aviso('Partida cancelada. Registra la devolución a cada jugador.'); ir(); dialogoDevoluciones(); }
            catch (e) { aviso(e.message, 'mal'); }
          };
        } catch (e) { aviso(e.message, 'mal'); }
      };
      d2.querySelector('#c-rep').onclick = () => {
        const d3 = dialogo(`<h2>Repetir la partida #${num}</h2><p>La partida se reiniciará <b>desde cero</b> con los <b>mismos jugadores y los mismos cartones</b>. Nadie pagará otra vez y los pagos originales se conservan. Quedará lista para que presiones INICIAR PARTIDA.</p>
          <div class="fila-btn"><button class="btn" id="c-rep-ok">REPETIR PARTIDA</button><button class="btn gris" data-x>Volver</button></div>`);
        d3.querySelector('#c-rep-ok').onclick = async () => {
          try { const r = await api('/api/admin/partida/cancelar', { method: 'POST', body: { partida_id: pid, opcion: 'repetir' } }); d3.cerrar(); terminar(`Partida repetida como #${r.nueva.numero}. Presiona INICIAR PARTIDA cuando todos estén listos.`); }
          catch (e) { aviso(e.message, 'mal'); }
        };
      };
    };
  }
  document.addEventListener('click', (e) => { const b = e.target.closest('[data-act]'); if (b && !b.disabled) accionPartida(b.dataset.act, Number(b.dataset.pid), Number(b.dataset.num)); });

  // Devoluciones pendientes: no se marcan como realizadas hasta que el administrador las confirma (una sola vez cada una).
  function filasDevoluciones(l) {
    return `<div class="tablewrap"><table class="t"><tr><th>Jugador</th><th>Partida</th><th>Cartones</th><th>Pagó</th><th>Devolver</th><th></th></tr>
      ${l.map((x) => `<tr><td>${esc(x.jugador)}<br><small>${x.codigo}</small></td><td>#${x.partida}</td><td>${x.cartones.join(', ')}</td><td>${COP(x.monto)}</td><td><b>${COP(x.monto)}</b></td>
        <td><button class="btn verde peq" data-dev="${x.id}">REGISTRAR DEVOLUCIÓN</button></td></tr>`).join('')}
      <tr><td colspan="4"><b>TOTAL A DEVOLVER</b></td><td colspan="2"><b>${COP(l.reduce((s, x) => s + x.monto, 0))}</b></td></tr></table></div>`;
  }
  function enlazarDevoluciones(refrescar) {
    document.querySelectorAll('[data-dev]').forEach((b) => b.onclick = async () => {
      if (!confirm('¿Ya le entregaste el dinero a este jugador? Se registrará la devolución y saldrá de la garita.')) return;
      b.disabled = true;
      try { await api(`/api/admin/devoluciones/${b.dataset.dev}/confirmar`, { method: 'POST' }); aviso('Devolución registrada.'); } catch (e) { aviso(e.message, 'mal'); }
      refrescar();
    });
  }
  async function dialogoDevoluciones() {
    const l = await api('/api/admin/devoluciones?estado=pendiente');
    const d = dialogo(`<h2>Devoluciones de dinero</h2>${l.length ? filasDevoluciones(l) : '<p>No quedan devoluciones pendientes. ✔</p>'}<p class="nota">Una devolución solo queda registrada cuando tú la confirmas. También las encuentras en Inicio.</p><div class="fila-btn"><button class="btn" data-x>Cerrar</button></div>`);
    enlazarDevoluciones(() => { d.cerrar(); dialogoDevoluciones(); ir(); });
  }

  function tarjetaPartida(p, titulo, otraEnCurso, extra = '') {
    return `<section class="caja partida ${p.modalidad === 'tabla_llena' ? 'ganga-box' : ''}"><h2>${titulo}</h2>
      <div><span class="num">#${p.numero}</span> <span class="estado-p ep-${p.estado}">${esc(p.etiqueta)}</span>${p.repite_de ? ' <small>(repetición)</small>' : ''}</div>
      ${p.modalidad === 'tabla_llena' ? `<p>🎁 Premio: <b>${esc(p.premio_nombre)}</b> · Modalidad: <b>Tabla Llena</b></p>` : ''}
      <p>Bolas: <b>${p.bolas} / 75</b> · Última bola: <b>${p.ultima ?? '—'}</b> · Patrón: <b>${esc(p.patron || '')}</b></p>
      <p>Cartones: <b>${p.cartones}</b> confirmados${p.cartones_reservados > p.cartones ? ` (${p.cartones_reservados} reservados en total)` : ''} · Jugadores: <b>${p.jugadores}</b> · Pagos pendientes: <b>${p.pagos_pendientes}</b> (${COP(p.dinero_pendiente)})</p>
      <p class="nota">${p.congelada ? 'Valores guardados para esta partida:' : p.estado === 'apuestas_cerradas' ? 'Previsión (se guarda al iniciar, cuando ya no queden pagos pendientes):' : 'Previsión con la configuración actual:'}</p>${econ(p)}
      <div class="fila-btn">${botonesPartida(p, otraEnCurso)}</div>${extra}</section>`;
  }

  // ---------- INICIO ----------
  async function vInicio() {
    const d = await api('/api/admin/inicio'), pr = d.proxima;
    $('#cont').innerHTML = `<h1>Inicio</h1>
      ${d.caja_abierta ? '' : '<div class="cajacerrada">🔒 La caja está CERRADA: los jugadores no pueden comprar ni pagar. Ábrela en el apartado <a href="#caja">Caja</a>.</div>'}
      ${ultimaValidacion ? `<div class="validacion">✅ ${esc(ultimaValidacion)}</div>` : ''}
      <div class="tarjetas">
        <div class="stat s-amarillo"><small>Solicitudes de pago pendientes</small><b>${d.pagos_pendientes.length}</b></div>
        <div class="stat s-verde"><small>Cartones confirmados (próxima partida)</small><b>${pr.cartones}</b></div>
        <div class="stat s-morado"><small>Recaudado confirmado (próxima)</small><b>${COP(pr.recaudado)}</b></div>
        <div class="stat s-rojo"><small>Premios pendientes de entregar</small><b>${COP(d.premios.pendiente_total)}</b></div>
        <div class="stat s-azul"><small>Pantallas / jugadores conectados</small><b>${d.conexiones.pantallas} / ${d.conexiones.jugadores}</b></div></div>
      ${d.devoluciones_pendientes.length ? `<section class="caja" style="border:2px solid var(--rojo)"><h2>Devoluciones de dinero pendientes</h2>${filasDevoluciones(d.devoluciones_pendientes)}<p class="nota">No se marcan como realizadas hasta que las confirmes.</p></section>` : ''}
      <section class="caja"><h2>Accesos</h2><div class="fila-btn"><button class="btn" data-go="partidas">🎲 Partidas</button><button class="btn" data-go="pagos">💵 Pagos y ganadores</button><button class="btn" data-go="jugadores">👥 Jugadores</button><button class="btn" data-go="premios">🎁 Premios</button></div>
        <p class="nota">Cada información está en su sección: las <b>partidas</b> (estado, compras, bolas, recaudo y resultados) en <b>Partidas</b>; los <b>pagos</b> pendientes y confirmados y los <b>ganadores</b> de terna y bingo en <b>Pagos</b>.</p></section>`;
    document.querySelectorAll('[data-go]').forEach((b) => b.onclick = () => { location.hash = '#' + b.dataset.go; });
    enlazarDevoluciones(() => ir());
  }

  // ---------- Jugadores ----------
  let busqueda = '';
  async function vJugadores() {
    const l = await api('/api/admin/jugadores');
    const chip = (c) => `<span class="${c.estado === 'pendiente' ? 'pe' : ''}" title="${c.estado === 'jugando' ? 'Jugando en la partida #' + c.partida : c.estado === 'pendiente' ? 'Pago por confirmar' : 'Reservado para el jugador'}">${c.n} · ${c.estado === 'jugando' ? 'jugando P#' + c.partida : c.estado === 'pendiente' ? 'pago pend.' : 'reservado'}</span>`;
    const filas = (lista) => lista.map((j) => `<tr><td><b>${esc(j.codigo)}</b></td><td>${esc(j.nombre)}</td><td>${j.conectado ? '<span class="on-linea">● Conectado</span>' : '<span class="off-linea">○ Desconectado</span>'}</td>
      <td>${j.cartones_lista.length ? `<div class="chipsc">${j.cartones_lista.map(chip).join('')}</div>` : '—'}</td>
      <td>${COP(j.pagado)}</td><td>${fecha(j.creado_en)}</td><td>${j.bloqueado ? '<b class="mal">Bloqueado</b>' : 'Activo'}</td>
      <td><div class="fila-btn" style="margin:0"><button class="btn ${j.bloqueado ? 'verde' : 'rojo'} peq" data-bloq="${j.id}" data-estado="${j.bloqueado ? 0 : 1}">${j.bloqueado ? 'Desbloquear' : 'Bloquear'}</button>
        <button class="btn rojo peq" data-elim="${j.id}" data-nombre="${esc(j.nombre)}">Eliminar</button></div></td></tr>`).join('');
    const aplicar = () => {
      const q = busqueda.toLowerCase(), f = l.filter((j) => !q || j.nombre.toLowerCase().includes(q) || j.codigo.toLowerCase().includes(q));
      $('#tb').innerHTML = filas(f) || '<tr><td colspan="8">Ningún jugador coincide.</td></tr>';
      document.querySelectorAll('[data-bloq]').forEach((b) => b.onclick = async () => {
        const bloquear = b.dataset.estado === '1';
        if (bloquear && !confirm('¿Bloquear a este jugador?\n\nNo podrá ingresar ni participar y sus cartones volverán a estar disponibles para otros jugadores. La cuenta se conserva y puedes desbloquearla después.')) return;
        try { const r = await api(`/api/admin/jugadores/${b.dataset.bloq}/bloqueo`, { method: 'POST', body: { bloqueado: bloquear } }); aviso(bloquear ? `Jugador bloqueado. Cartones liberados: ${r.liberados}.` : 'Jugador desbloqueado. Ya puede volver a ingresar.'); ir(); } catch (e) { aviso(e.message, 'mal'); }
      });
      document.querySelectorAll('[data-elim]').forEach((b) => b.onclick = async () => {
        if (!confirm(`¿ELIMINAR a ${b.dataset.nombre}?\n\nEs definitivo: no podrá ingresar con esa cuenta y sus cartones volverán a estar disponibles para otras personas. El historial de pagos y partidas se conserva.`)) return;
        try { const r = await api(`/api/admin/jugadores/${b.dataset.elim}/eliminar`, { method: 'POST', body: { confirmar: true } }); aviso(`Jugador eliminado. Cartones liberados: ${r.liberados}.`); ir(); } catch (e) { aviso(e.message, 'mal'); }
      });
    };
    $('#cont').innerHTML = `<h1>Jugadores</h1><section class="caja">${l.length ? `<input id="buscar" placeholder="Buscar por nombre o código" value="${esc(busqueda)}" style="margin-bottom:12px">
      <p class="nota">El código (por ejemplo J-0007) es el que el jugador usa, junto con su nombre y apellido, para volver a entrar a su cuenta. <b>Bloquear</b> es reversible; <b>Eliminar</b> es definitivo. Ninguna de las dos se puede hacer mientras el jugador tenga cartones pagados en una partida sin terminar.</p>
      <div class="tablewrap"><table class="t"><tr><th>Código</th><th>Nombre completo</th><th>Conexión</th><th>Cartones (reservados / jugando)</th><th>Pagado</th><th>Registro</th><th>Estado</th><th></th></tr><tbody id="tb"></tbody></table></div>` : '<p>Todavía no hay jugadores registrados.</p>'}</section>`;
    if (l.length) { aplicar(); $('#buscar').oninput = (e) => { busqueda = e.target.value; aplicar(); }; }
  }

  // ---------- Cartones ----------
  const CATS = { disponible: 'Disponible', reservado: 'Reservado', jugando: 'Jugándose' };
  const COL3 = { disponible: '#22a95a', reservado: '#0d9488', jugando: '#2563eb' };
  async function vCartones() {
    const lista = await api('/api/admin/cartones');
    const n = (k) => lista.filter((c) => c.estado === k).length;
    $('#cont').innerHTML = `<h1>Cartones</h1><section class="caja">
      <div class="leyenda">${Object.entries(CATS).map(([k, t]) => `<span style="--c:${COL3[k]}">${t} (${n(k)})</span>`).join('')}</div>
      <div class="grid100">${lista.map((c) => `<button class="cart" style="background:${COL3[c.estado]}" data-n="${c.numero}" title="Cartón ${c.numero} · ${CATS[c.estado]}${c.jugador ? ' · ' + esc(c.jugador) : ''}">${c.numero}</button>`).join('')}</div>
      <p class="nota"><b>Reservado:</b> está en la colección de un jugador (solo él lo puede usar) o tiene un pago por confirmar. <b>Jugándose:</b> está pagado para una partida. <b>Disponible:</b> se puede comprar. Toca un cartón para ver sus números y su dueño.</p></section><dialog id="dlg"></dialog>`;
    document.querySelectorAll('.cart').forEach((b) => b.onclick = async () => {
      const c = await api(`/api/admin/cartones/${b.dataset.n}`);
      $('#dlg').innerHTML = `<h2 style="margin-top:0">Cartón ${c.numero}</h2><table class="carton"><tr>${'BINGO'.split('').map((l) => `<th>${l}</th>`).join('')}</tr>
        ${c.numeros.map((f) => `<tr>${f.map((x) => x === 0 ? '<td class="libre">★</td>' : `<td>${x}</td>`).join('')}</tr>`).join('')}</table>
        <p>Estado: <b>${CATS[c.estado]}</b>${c.partida ? ` (partida #${c.partida})` : ''}<br>${c.jugador ? `Jugador: <b>${esc(c.jugador)}</b>` : 'Sin dueño'}</p>
        ${c.estado === 'disponible' || (c.bloqueado && !c.jugador) ? `<button class="btn rojo" id="blq">${c.bloqueado ? 'Quitar apartado' : 'Apartar cartón'}</button> ` : ''}
        <button class="btn" onclick="this.closest('dialog').close()">Cerrar</button>`;
      $('#blq')?.addEventListener('click', async () => {
        try { await api(`/api/admin/cartones/${c.numero}/bloqueo`, { method: 'POST', body: { bloqueado: !c.bloqueado } }); $('#dlg').close(); aviso('Cartón actualizado.'); ir(); } catch (e) { aviso(e.message, 'mal'); }
      });
      $('#dlg').showModal();
    });
  }

  // ---------- Pagos ----------
  let filtroPagos = 'pendiente';
  const TABS_PAGOS = [['pendiente', 'Pendientes'], ['porjugar', 'Partidas por jugar'], ['ganadores', 'Ganadores'], ['resueltos', 'Historial de pagos'], ['premios', 'Pagos de premios']];
  async function vPagos() {
    let cuerpo = '', lista = [];
    if (filtroPagos === 'pendiente') {
      lista = await api('/api/admin/pagos?estado=pendiente');
      cuerpo = lista.length ? lista.map(tarjetaPago).join('') : '<section class="caja"><p>No hay pagos pendientes por confirmar.</p></section>';
    } else if (filtroPagos === 'porjugar') {
      const d = await api('/api/admin/inicio'), ps = [d.actual && d.actual.estado === 'apuestas_cerradas' ? d.actual : null, d.proxima, d.ganga].filter(Boolean);
      cuerpo = `<section class="caja"><h2>Partidas por jugar</h2><div class="tablewrap"><table class="t"><tr><th>Partida</th><th>Estado</th><th>Cartones confirmados</th><th>Jugadores</th><th>Recaudado</th><th>Pagos pendientes</th></tr>
        ${ps.map((p) => `<tr><td><b>#${p.numero}</b>${p.modalidad === 'tabla_llena' ? ' 🎁 Tabla Llena' : ''}</td><td><span class="estado-p ep-${p.estado}">${esc(p.etiqueta)}</span></td><td>${p.cartones}</td><td>${p.jugadores}</td><td>${COP(p.recaudado)}</td><td>${p.pagos_pendientes} (${COP(p.dinero_pendiente)})</td></tr>`).join('')}</table></div></section>
        <section class="caja"><h2>Pagos confirmados de esas partidas</h2>${d.pagos_confirmados.length ? `<div class="tablewrap"><table class="t"><tr><th>Comprobante</th><th>Jugador</th><th>Partida</th><th>Cartones</th><th>Total</th><th>Hora</th></tr>
        ${d.pagos_confirmados.map((p) => `<tr><td>${p.comprobante}</td><td>${esc(p.jugador)}</td><td>#${p.partida_numero}</td><td>${p.cartones.join(', ')}</td><td>${COP(p.total)}</td><td>${hora(p.resuelto_en)}</td></tr>`).join('')}</table></div>` : '<p class="nota">Todavía no hay pagos confirmados.</p>'}</section>`;
    } else if (filtroPagos === 'ganadores') {
      const g = await api('/api/admin/ganadores');
      cuerpo = tablaGanadores('terna', g.filter((x) => x.tipo === 'terna'), 'Ganadores de TERNA') + tablaGanadores('bingo', g.filter((x) => x.tipo === 'bingo'), 'Ganadores de BINGO');
    } else if (filtroPagos === 'premios') {
      const g = await api('/api/admin/ganadores?estado=pagado');
      cuerpo = `<section class="caja"><h2>Historial de premios pagados</h2>${g.length ? `<div class="tablewrap"><table class="t"><tr><th>Fecha del pago</th><th>Ganador</th><th>Código</th><th>Tipo</th><th>Partida</th><th>Cartón</th><th>Premio</th><th>Pagado por</th></tr>
        ${g.map((x) => `<tr><td>${fecha(x.pagado_en)}</td><td>${esc(x.nombre)}</td><td>${esc(x.codigo || '')}</td><td>${x.tipo === 'terna' ? 'TERNA' : x.modalidad === 'tabla_llena' ? 'TABLA LLENA' : 'BINGO'}</td><td>#${x.partida}</td><td>${x.carton}</td><td>${x.modalidad === 'tabla_llena' && !x.premio ? esc(x.premio_nombre) : COP(x.premio)}</td><td>${esc(x.pagado_por || '')}</td></tr>`).join('')}</table></div>` : '<p class="nota">Todavía no se ha pagado ningún premio.</p>'}</section>`;
    } else {
      lista = await api('/api/admin/pagos?estado=resueltos');
      cuerpo = lista.length ? lista.map(tarjetaPago).join('') : '<section class="caja"><p>Todavía no hay pagos en el historial.</p></section>';
    }
    $('#cont').innerHTML = `<h1>Pagos</h1><div class="seg">${TABS_PAGOS.map(([k, n]) => `<button class="tab ${filtroPagos === k ? 'on' : ''}" data-f="${k}">${n}</button>`).join('')}</div>${cuerpo}`;
    document.querySelectorAll('.tab').forEach((b) => b.onclick = () => { filtroPagos = b.dataset.f; ir(); });
    enlazarPagos(lista); enlazarPremios();
  }

  // ---------- Partidas: centro de control e historial ----------
  async function recibo(id) {
    const p = await api('/api/admin/partidas/' + id);
    dialogo(`<h2>Recibo · Partida #${p.numero}${p.modalidad === 'tabla_llena' ? ' · Tabla Llena' : ''}</h2>
      <p><span class="estado-p ep-${p.estado}">${esc(p.etiqueta)}</span> ${esc(p.resultado || '')}</p>
      <p>Compras cerradas: ${fecha(p.cerrada_en)} · Iniciada: ${fecha(p.iniciada_en)} · Terminó: ${fecha(p.finalizada_en || p.cancelada_en)}${p.repite_de ? ' · <b>Repetición de una partida cancelada</b>' : ''}</p>
      ${p.congelada ? econ(p) + `<p class="nota">Reglas guardadas para esta partida${p.modalidad === 'tabla_llena' ? '' : `: terna ${p.pct_terna}% · bingo ${p.pct_bingo}%`}. Sobrante de redondeo (a la garita): ${COP(p.sobrante)}.</p>` : ''}
      <h3>Jugadores, cartones y pagos</h3>${p.jugadores_lista.length ? `<div class="tablewrap"><table class="t"><tr><th>Jugador</th><th>Cartones</th><th>Pagado</th></tr>${p.jugadores_lista.map((j) => `<tr><td>${esc(j.nombre)} <small>${j.codigo}</small></td><td>${j.cartones.join(', ')}</td><td>${COP(j.pagado)}</td></tr>`).join('')}</table></div>` : '<p class="nota">Sin cartones confirmados.</p>'}
      <p>Total pagado en esta partida: <b>${COP(p.pagos.t)}</b>${p.devoluciones.length ? ` · Devuelto: <b class="mal">${COP(p.devoluciones.filter((x) => x.estado === 'realizada').reduce((s, x) => s + x.monto, 0))}</b>` : ''}</p>
      <h3>Números sorteados (en orden)</h3><div class="bolas">${p.numeros.map((n) => `<span>${'BINGO'[Math.min(4, Math.floor((n - 1) / 15))]}${n}</span>`).join('') || '<em>Ninguno</em>'}</div>
      <h3>Ganadores y premios</h3>${p.ganadores_lista.length ? `<table class="t"><tr><th>Tipo</th><th>Nombre</th><th>Cartón</th><th>Premio</th><th>Pago</th></tr>${p.ganadores_lista.map((g) => `<tr><td>${g.tipo.toUpperCase()}</td><td>${esc(g.nombre)}</td><td>${g.carton}</td><td>${p.modalidad === 'tabla_llena' && !g.premio ? esc(p.premio_nombre) : COP(g.premio)}</td><td>${g.estado_pago}</td></tr>`).join('')}</table>` : '<p class="nota">Sin ganadores.</p>'}
      <div class="fila-btn"><button class="btn" data-x>Cerrar</button></div>`);
  }
  async function vPartidas() {
    const [l, d] = await Promise.all([api('/api/admin/partidas'), api('/api/admin/inicio')]);
    const act = d.actual, pr = d.proxima, g = d.ganga, otra = l.some((p) => enCurso(p)), cerradaEspera = !!(act && act.estado === 'apuestas_cerradas');
    $('#cont').innerHTML = `<h1>Partidas</h1>
      ${act ? tarjetaPartida(act, 'Partida actual', false) : ''}
      ${tarjetaPartida(pr, act && !['finalizada', 'cancelada'].includes(act.estado) ? 'Siguiente partida (compras abiertas)' : 'Partida (compras abiertas)', otra || cerradaEspera)}
      ${g ? tarjetaPartida(g, '🎁 Premio Ganga · Tabla Llena (compras abiertas)', otra || cerradaEspera) : ''}
      <section class="caja"><h2>Historial de partidas</h2><div class="tablewrap"><table class="t"><tr><th>#</th><th>Fecha y hora</th><th>Estado</th><th>Cartones vendidos</th><th>Recaudo</th><th>Bolas</th><th>Ganadores</th><th>Premios entregados</th><th>Resultado</th><th></th></tr>
      ${l.map((p) => `<tr><td><b>#${p.numero}</b>${p.modalidad === 'tabla_llena' ? '<br><small>🎁 Tabla Llena</small>' : ''}${p.repite_de ? '<br><small>(repetición)</small>' : ''}</td><td>${fecha(p.fecha)}</td><td><span class="estado-p ep-${p.estado}">${esc(p.etiqueta)}</span></td><td>${p.cartones}</td>
        <td>${p.congelada ? COP(p.recaudado) : '—'}</td><td>${p.bolas}</td><td>${p.ganadores}</td><td>${COP(p.premios_entregados)}</td><td>${esc(p.resultado || '')}</td><td><button class="btn peq" data-rec="${p.id}">Ver recibo</button></td></tr>`).join('')}</table></div>
      <p class="nota">Cada partida guarda su propio recibo: jugadores, cartones, pagos, bolas, ganadores, premios y resultado.</p></section><dialog id="dlg"></dialog>`;
    document.querySelectorAll('[data-rec]').forEach((b) => b.onclick = () => recibo(b.dataset.rec).catch((e) => aviso(e.message, 'mal')));
  }
  // ---------- Ternas y bingos ----------
  async function vTernas() {
    const [g, rc] = await Promise.all([api('/api/admin/ganadores'), api('/api/admin/reclamaciones')]);
    $('#cont').innerHTML = `<h1>Ternas y bingos</h1>${tablaGanadores('terna', g.filter((x) => x.tipo === 'terna'), 'Ganadores de TERNA')}${tablaGanadores('bingo', g.filter((x) => x.tipo === 'bingo'), 'Ganadores de BINGO')}
      <section class="caja"><h2>Reclamaciones de jugadores en modo manual</h2>${rc.length ? `<div class="tablewrap"><table class="t"><tr><th>Hora</th><th>Jugador</th><th>Cartón</th><th>Partida</th><th>Tipo</th><th>Resultado</th></tr>
      ${rc.map((x) => `<tr><td>${hora(x.creada_en)}</td><td>${esc(x.nombre)}</td><td>${x.carton_numero}</td><td>#${x.partida}</td><td>${x.tipo.toUpperCase()}</td><td>${x.valida ? '<span class="ok">VÁLIDA</span>' : `<span class="mal">RECHAZADA</span><br><small>${esc(x.motivo || '')}</small>`}</td></tr>`).join('')}</table></div>` : '<p class="nota">Aún no hay reclamaciones.</p>'}</section>`;
    enlazarPremios();
  }
  // ---------- Premios ----------
  async function vPremios() {
    const [g, r] = await Promise.all([api('/api/admin/ganadores'), api('/api/admin/premios/resumen')]);
    $('#cont').innerHTML = `<h1>Premios</h1><div class="tarjetas"><div class="stat s-rojo"><small>Pendiente de entregar</small><b>${COP(r.pendiente_total)}</b></div>
      <div class="stat s-amarillo"><small>Terna pendiente</small><b>${COP(r.terna.pendiente)}</b></div><div class="stat s-azul"><small>Bingo pendiente</small><b>${COP(r.bingo.pendiente)}</b></div>
      <div class="stat s-verde"><small>Entregado (histórico)</small><b>${COP(r.terna.pagado + r.bingo.pagado)}</b></div></div>
      ${tablaGanadores('terna', g.filter((x) => x.tipo === 'terna'), 'Premios de TERNA')}${tablaGanadores('bingo', g.filter((x) => x.tipo === 'bingo'), 'Premios de BINGO')}`;
    enlazarPremios();
  }

  // ---------- Premio Ganga (Tabla Llena) ----------
  async function vGanga() {
    const [d, cr, hist] = await Promise.all([api('/api/admin/inicio'), api('/api/admin/configuracion'), api('/api/admin/ganga/historial')]);
    const c = cr.config, activaCfg = c.ganga_activa !== 'false', valor = Number(c.ganga_valor) || 0;
    const g = d.ganga || (d.actual && d.actual.modalidad === 'tabla_llena' && !['finalizada', 'cancelada'].includes(d.actual.estado) ? d.actual : null);
    const lista = g ? (await api('/api/admin/partidas/' + g.id)).jugadores_lista : [];
    const gan = (await api('/api/admin/ganadores')).filter((x) => x.modalidad === 'tabla_llena');
    const listo = activaCfg && String(c.ganga_nombre || '').trim();
    $('#cont').innerHTML = `<h1>Premio Ganga · Tabla Llena</h1>
      <section class="caja ganga-box"><h2>Premio configurado</h2>
        <p>Premio: <b>${c.ganga_nombre ? '🎁 ' + esc(c.ganga_nombre) : '<span class="mal">sin nombre</span>'}</b> · Tipo: <b>${c.ganga_tipo === 'dinero' ? 'Dinero' : 'Objeto / mercado'}</b> · Valor: <b>${valor ? COP(valor) : '—'}</b></p>
        ${c.ganga_descripcion ? `<p>${esc(c.ganga_descripcion)}</p>` : ''}${c.ganga_condiciones ? `<p class="nota">Condiciones: ${esc(c.ganga_condiciones)}</p>` : ''}
        <p>Valor de cada cartón: <b>${COP(Number(c.ganga_precio))}</b> · Garita (casa): <b>${COP(Number(c.ganga_garita))}</b> · Tabla Llena: <b>${activaCfg ? 'habilitada' : '<span class="mal">deshabilitada</span>'}</b></p>
        <p class="nota">Se cambia en <a href="#configuracion">Configuración → Premio especial / Tabla Llena</a>. Gana el primer jugador que complete TODOS los números de un cartón y no se paga dos veces.</p>
        <div class="fila-btn">${g ? '' : `<button class="btn grande" id="g-act" ${listo ? '' : 'disabled'}>🎯 ACTIVAR TABLA LLENA</button>`}${g && g.estado === 'abierta' ? '<button class="btn rojo grande" id="g-des">DESACTIVAR TABLA LLENA</button>' : ''}</div>
        ${g || listo ? '' : '<p class="mal">Escribe el nombre del premio y habilita Tabla Llena en Configuración.</p>'}
        <p class="nota">Al activarla y al desactivarla, el televisor lo anuncia por voz. Los jugadores compran cartones de Tabla Llena sin afectar las partidas normales.</p></section>
      ${g ? tarjetaPartida(g, '🎁 Tabla Llena en curso', d.actual && enCurso(d.actual) && d.actual.id !== g.id) : ''}
      ${g ? `<section class="caja"><h2>Jugadores de Tabla Llena</h2>${lista.length ? `<table class="t"><tr><th>Jugador</th><th>Cartones</th><th>Pagado</th></tr>${lista.map((j) => `<tr><td>${esc(j.nombre)} <small>${j.codigo}</small></td><td>${j.cartones.join(', ')}</td><td>${COP(j.pagado)}</td></tr>`).join('')}</table>` : '<p class="nota">Todavía no hay cartones confirmados.</p>'}</section>` : ''}
      ${tablaGanadores('bingo', gan, 'Ganadores de Tabla Llena')}
      <section class="caja"><h2>Historial de Tabla Llena</h2>${hist.length ? `<div class="tablewrap"><table class="t"><tr><th>Fecha</th><th>Evento</th><th>Partida</th><th>Detalle</th><th>Por</th></tr>${hist.map((h) => `<tr><td>${fecha(h.creado_en)}</td><td>${esc(h.evento)}</td><td>${h.partida ? '#' + h.partida : ''}</td><td>${esc(h.detalle || '')}</td><td>${esc(h.creado_por || '')}</td></tr>`).join('')}</table></div>` : '<p class="nota">Aún no hay movimientos: aquí quedan cuándo se activó, cuándo se desactivó y quién ganó.</p>'}</section>`;
    $('#g-act')?.addEventListener('click', async () => { try { await api('/api/admin/ganga/activar', { method: 'POST' }); aviso('Tabla Llena activada. El televisor anunció el premio.'); ir(); } catch (e) { aviso(e.message, 'mal'); } });
    $('#g-des')?.addEventListener('click', async () => { if (!confirm('¿Desactivar Tabla Llena? Se anunciará en el televisor.')) return; try { await api('/api/admin/ganga/desactivar', { method: 'POST' }); aviso('Tabla Llena desactivada.'); ir(); } catch (e) { aviso(e.message, 'mal'); } });
    enlazarPremios();
  }

  // ---------- Garita: dinero disponible y movimientos ----------
  let timerGarita = null;
  async function vGarita() {
    const g = await api('/api/admin/garita'), r = g.reservas;
    clearTimeout(timerGarita);
    const subHoy = g.hoy_estado === 'jornada_abierta' ? 'Jornada actual (desde que abriste la caja)' : g.hoy_estado === 'cierre_reciente' ? `Caja cerrada: se limpia en ${g.hoy_limpia_en} s` : 'Sin jornada abierta';
    if (g.hoy_estado === 'cierre_reciente') timerGarita = setTimeout(() => { if (hashActual() === '#garita') ir(); }, (g.hoy_limpia_en + 2) * 1000); // a los 2 minutos vuelve a cero
    $('#cont').innerHTML = `<h1>Garita</h1>
      <div class="tarjetas"><div class="stat s-azul"><small>Dinero disponible en la garita</small><b>${g.caja_abierta ? COP(g.disponible) : 'Caja cerrada'}</b></div>
      <div class="stat s-gris"><small>Hora de apertura de la caja</small><b>${g.apertura_en ? hora(g.apertura_en) : '—'}</b></div>
      <div class="stat s-verde"><small>Ganancia de la casa hoy</small><b>${COP(g.cobrada.hoy.t)}</b><small>${subHoy}</small></div>
      <div class="stat s-morado"><small>Ganancia de esta semana</small><b>${COP(g.cobrada.semana.t)}</b><small>De lunes a domingo</small></div>
      <div class="stat s-amarillo"><small>Ganancia de este mes</small><b>${COP(g.cobrada.mes.t)}</b><small>Mes actual</small></div></div>
      <section class="caja"><h2>💼 DINERO DE RESERVAS</h2>
        <div class="econ"><div><small>Personas que reservaron</small><b>${r.personas}</b></div><div><small>Cartones reservados</small><b>${r.cartones}</b></div>
          <div><small>Dinero recibido por reservas</small><b>${COP(r.dinero_total)}</b></div><div><small>De esta jornada</small><b>${COP(r.dinero_jornada)}</b></div><div><small>Reservas por confirmar</small><b>${r.pendientes}</b></div></div>
        <p>Números reservados: <b>${r.numeros.length ? r.numeros.join(', ') : '—'}</b></p>
        <p class="nota">Este dinero se maneja aparte de la garita y se cuenta por separado al cerrar la caja. Se actualiza solo con cada reserva.</p></section>
      ${g.resumen ? `<section class="caja"><h2>Resumen de la jornada (garita)</h2><div class="econ"><div><small>Ventas (pagos confirmados)</small><b>${COP(g.resumen.ventas)}</b></div><div><small>Devoluciones</small><b>${COP(g.resumen.devoluciones)}</b></div>
        <div><small>Premios entregados</small><b>${COP(g.resumen.premios_pagados)}</b></div><div><small>Premios por entregar</small><b>${COP(g.resumen.premios_pendientes)}</b></div>
        <div><small>Otros ingresos</small><b>${COP(g.resumen.otros_ingresos)}</b></div><div><small>Otros egresos</small><b>${COP(g.resumen.otros_egresos)}</b></div></div></section>
        <section class="caja"><h2>Otros ingresos y egresos autorizados</h2><div class="fila-cfg"><label>Tipo<select id="mt"><option value="ingreso">Ingreso</option><option value="egreso">Egreso</option></select></label>
          <label>Concepto<input id="mc" maxlength="120"></label><label>Valor<input id="mv" inputmode="numeric" placeholder="$ 0"></label><div style="align-self:end"><button class="btn" id="madd">Registrar movimiento</button></div></div></section>` : '<p class="nota">La caja está cerrada. Ábrela en el apartado Caja para empezar a registrar movimientos.</p>'}
      <section class="caja"><h2>Movimientos de dinero</h2>${g.movimientos.length ? `<div class="tablewrap"><table class="t"><tr><th>Hora</th><th>Tipo</th><th>Detalle</th><th>Valor</th></tr>
        ${g.movimientos.map((m) => `<tr><td>${fecha(m.fecha)}</td><td>${m.tipo}</td><td>${esc(m.detalle)}</td><td class="${m.monto < 0 ? 'neg' : 'pos'}">${m.monto < 0 ? '-' : '+'}${COP(Math.abs(m.monto))}</td></tr>`).join('')}</table></div>` : '<p class="nota">Aún no hay movimientos.</p>'}</section>`;
    $('#mv')?.addEventListener('input', (e) => dinero(e.target));
    $('#madd')?.addEventListener('click', async () => { try { await api('/api/admin/garita/movimiento', { method: 'POST', body: { tipo: $('#mt').value, concepto: $('#mc').value, monto: num($('#mv')) } }); aviso('Movimiento registrado.'); ir(); } catch (e) { aviso(e.message, 'mal'); } });
  }

  // ---------- Caja: abrir y cerrar la jornada ----------
  const tablaCierres = (h) => h.length ? `<div class="tablewrap"><table class="t"><tr><th>Fecha</th><th>Apertura</th><th>Cierre</th><th>Garita registrada</th><th>Garita contada</th><th>Reservas registradas</th><th>Reservas contadas</th><th>Ventas</th><th>Devoluciones</th><th>Premios entregados</th><th>Ganancia</th><th>Diferencia</th><th>Cerró</th></tr>
    ${h.map((x) => `<tr><td>${x.fecha}</td><td>${hora(x.apertura_en)}</td><td>${fecha(x.cierre_en)}</td><td>${COP(x.esperado)}</td><td>${COP(x.contado)}</td><td>${x.reservas_esperado == null ? '—' : COP(x.reservas_esperado)}</td><td>${x.reservas_contado == null ? '—' : COP(x.reservas_contado)}</td><td>${COP(x.recaudado)}</td><td>${COP(x.devoluciones)}</td><td>${COP(x.premios_pagados)}</td><td class="${x.ganancia < 0 ? 'neg' : 'pos'}">${COP(x.ganancia)}</td><td class="${x.diferencia ? 'mal' : 'ok'}">${COP(x.diferencia)}</td><td>${esc(x.cerrada_por)}</td></tr>`).join('')}</table></div>` : '<p class="nota">Aún no hay cierres de caja.</p>';
  async function vCaja() {
    const [c, h] = await Promise.all([api('/api/admin/caja'), api('/api/admin/caja/historial')]);
    $('#cont').innerHTML = `<h1>Caja</h1><section class="caja">${c.abierta ? `
        <h2>Caja ABIERTA</h2><p>Hora de apertura: <b>${hora(c.caja.apertura_en)}</b> (${fecha(c.caja.apertura_en)}) · Dinero inicial: <b>${COP(c.caja.dinero_inicial)}</b></p>
        <p class="nota">Los jugadores pueden comprar y pagar mientras la caja esté abierta. Cerrar la caja finaliza el registro del dinero de la jornada (no es lo mismo que cerrar compras).</p>
        <div class="fila-btn"><button class="btn rojo grande" id="cerrar-caja">CERRAR CAJA</button></div><div id="cc" style="margin-top:12px"></div>`
      : `<h2>Caja CERRADA</h2><p>Mientras esté cerrada, los jugadores no pueden comprar cartones ni registrar pagos: verán el aviso «Por favor, acércate al administrador para que habilite el juego».</p>
        <label style="max-width:320px">Dinero inicial en caja (opcional)<input id="ini" inputmode="numeric" placeholder="$ 0"></label><div class="fila-btn"><button class="btn verde grande" id="abrir">ABRIR CAJA</button></div>`}</section>
      <section class="caja"><h2>Historial de cierres de caja</h2>${tablaCierres(h)}</section>`;
    $('#ini')?.addEventListener('input', (e) => dinero(e.target));
    $('#abrir')?.addEventListener('click', async () => { try { await api('/api/admin/caja/abrir', { method: 'POST', body: { inicial: num($('#ini')) } }); aviso('Caja abierta. Los jugadores ya pueden comprar.'); ir(); } catch (e) { aviso(e.message, 'mal'); } });
    $('#cerrar-caja')?.addEventListener('click', () => {
      $('#cc').innerHTML = `<p><b>Por favor, ingresa la cantidad de dinero que tienes en la garita y el dinero de reservas para realizar el cierre de caja.</b></p>
        <div class="fila-cfg"><label>DINERO CONTADO FÍSICAMENTE DE LA GARITA<input id="cont-din" inputmode="numeric" placeholder="$ 250.000"></label>
        <label>DINERO CONTADO FÍSICAMENTE DE RESERVAS DE CARTONES<input id="cont-res" inputmode="numeric" placeholder="$ 0" value="0"></label></div>
        <p class="nota">Si no hay dinero de reservas, déjalo en cero. Cada concepto se registra por separado en el mismo cierre.</p>
        <div class="fila-btn"><button class="btn grande" id="verif">VERIFICAR</button></div><div id="res" style="margin-top:12px"></div>`;
      $('#cont-din').addEventListener('input', (e) => dinero(e.target)); $('#cont-res').addEventListener('input', (e) => dinero(e.target)); $('#cont-din').focus();
      let verifId = 0;
      $('#verif').addEventListener('click', async () => {
        const contado = num($('#cont-din')), contadoRes = num($('#cont-res')), mi = ++verifId;
        if (!$('#cont-din').value) { $('#res').innerHTML = '<div class="validacion" style="background:#fee2e2;border-color:var(--rojo)">Ingresa el dinero que tienes en la garita para poder cerrar la caja.</div>'; return; }
        try {
          const v = await api('/api/admin/caja/verificar', { method: 'POST', body: { contado, contado_reservas: contadoRes } });
          if (mi !== verifId) return;
          const det = `${v.garita.coincide ? '' : (v.falta ? `Garita: faltan ${COP(Math.abs(v.diferencia))}. ` : `Garita: sobran ${COP(v.diferencia)}. `)}${v.reservas.coincide ? '' : (v.reservas_falta ? `Reservas: faltan ${COP(Math.abs(v.reservas_diferencia))}.` : `Reservas: sobran ${COP(v.reservas_diferencia)}.`)}`;
          $('#res').innerHTML = v.coincide ? `<div class="validacion">${esc(v.mensaje)}</div><p><b>¿DESEAS CERRAR LA CAJA DEL DÍA?</b></p><div class="fila-btn"><button class="btn verde" id="si-cerrar">SÍ, CERRAR CAJA</button><button class="btn gris" id="no-cerrar">NO, VOLVER</button></div>`
            : `<div class="validacion" style="background:#fee2e2;border-color:var(--rojo)">${esc(v.mensaje)}<br><small>${det}</small></div><p class="nota">No se puede cerrar la caja hasta que ambos valores coincidan. Si corresponde, registra el movimiento que falta en Garita y vuelve a contar.</p>`;
          $('#no-cerrar')?.addEventListener('click', () => { $('#res').innerHTML = ''; });
          $('#si-cerrar')?.addEventListener('click', async () => {
            try { await api('/api/admin/caja/cerrar', { method: 'POST', body: { contado, contado_reservas: contadoRes } }); aviso('Caja cerrada. El registro quedó guardado.'); ir(); } catch (e) { aviso(e.message, 'mal'); }
          });
        } catch (e) { aviso(e.message, 'mal'); }
      });
    });
  }

  // ---------- Historial (con limpieza confirmada) ----------
  let tabHist = 'partidas', verOcultos = false;
  const LIMPIAR = { partidas: 'partidas', pagos: 'pagos', premios: 'premios', cierres: 'cierres de caja' };
  async function vHistorial() {
    const o = verOcultos ? '&ocultos=1' : '';
    const seg = `<div class="seg">${[['partidas', 'Partidas'], ['pagos', 'Pagos'], ['premios', 'Premios'], ['cierres', 'Cierres de caja'], ['auditoria', 'Acciones del administrador']].map(([k, n]) => `<button class="tab ${tabHist === k ? 'on' : ''}" data-h="${k}">${n}</button>`).join('')}</div>`;
    let cuerpo = '';
    if (tabHist === 'partidas') { const l = await api('/api/admin/partidas?x=1' + o); cuerpo = `<table class="t"><tr><th>#</th><th>Estado</th><th>Inicio</th><th>Fin</th><th>Recaudado</th><th>Terna</th><th>Bingo</th><th>Bolas</th><th></th></tr>${l.filter((p) => verOcultos || !['abierta'].includes(p.estado)).map((p) => `<tr><td>#${p.numero}${p.modalidad === 'tabla_llena' ? ' 🎁' : ''}</td><td>${esc(p.etiqueta)}</td><td>${fecha(p.iniciada_en)}</td><td>${fecha(p.finalizada_en || p.cancelada_en)}</td><td>${p.congelada ? COP(p.recaudado) : '—'}</td><td>${p.congelada ? COP(p.fondo_terna) : '—'}</td><td>${p.congelada ? COP(p.fondo_bingo) : '—'}</td><td>${p.bolas}</td><td><button class="btn peq" data-rec="${p.id}">Ver recibo</button></td></tr>`).join('')}</table>`; }
    if (tabHist === 'pagos') { const l = await api('/api/admin/pagos?estado=todos' + o); cuerpo = `<table class="t"><tr><th>Comprobante</th><th>Jugador</th><th>Partida</th><th>Cartones</th><th>Total</th><th>Estado</th><th>Fecha</th></tr>${l.map((p) => `<tr><td>${p.comprobante}</td><td>${esc(p.jugador)}</td><td>#${p.partida_numero}</td><td>${p.cartones.join(', ')}</td><td>${COP(p.total)}${p.devuelto ? ` <small class="mal">(devuelto ${COP(p.devuelto)})</small>` : ''}</td><td>${ETQ[p.estado]}</td><td>${fecha(p.creado_en)}</td></tr>`).join('')}</table>`; }
    if (tabHist === 'premios') { const l = await api('/api/admin/ganadores?x=1' + o); cuerpo = `<table class="t"><tr><th>Tipo</th><th>Ganador</th><th>Código</th><th>Cartón</th><th>Partida</th><th>Premio</th><th>Pago</th><th>Pagado por</th></tr>${l.map((g) => `<tr><td>${g.tipo.toUpperCase()}</td><td>${esc(g.nombre)}</td><td>${esc(g.codigo || '')}</td><td>${g.carton}</td><td>#${g.partida}</td><td>${g.modalidad === 'tabla_llena' ? esc(g.premio_nombre) : COP(g.premio)}</td><td>${g.estado_pago === 'pagado' ? fecha(g.pagado_en) : 'PENDIENTE'}</td><td>${esc(g.pagado_por || '')}</td></tr>`).join('')}</table>`; }
    if (tabHist === 'cierres') cuerpo = tablaCierres(await api('/api/admin/caja/historial?x=1' + o));
    if (tabHist === 'auditoria') { const l = await api('/api/admin/auditoria'); cuerpo = `<table class="t"><tr><th>Fecha</th><th>Administrador</th><th>Acción</th><th>Detalle</th></tr>${l.map((a) => `<tr><td>${fecha(a.creado_en)}</td><td>${esc(a.admin_usuario || '')}</td><td>${esc(a.accion)}</td><td>${esc(a.detalle || '')}</td></tr>`).join('')}</table>`; }
    const puede = LIMPIAR[tabHist];
    $('#cont').innerHTML = `<h1>Historial</h1>${seg}<section class="caja">${puede ? `<div class="fila-btn sep" style="margin:0 0 10px"><button class="btn rojo peq" id="limpiar">🧹 LIMPIAR HISTORIAL DE ${puede.toUpperCase()}</button>
        <button class="btn gris peq" id="ocultos">${verOcultos ? 'Ver los visibles' : 'Ver los ocultos'}</button>${verOcultos ? '<button class="btn peq" id="restaurar">Restaurar los ocultos</button>' : ''}</div>
        <p class="nota">Limpiar oculta los registros ya terminados. Siguen guardados y siguen contando para la caja, los pagos pendientes, las devoluciones y las ganancias.</p>` : ''}<div class="tablewrap">${cuerpo}</div></section>`;
    document.querySelectorAll('[data-h]').forEach((b) => b.onclick = () => { tabHist = b.dataset.h; verOcultos = false; ir(); });
    document.querySelectorAll('[data-rec]').forEach((b) => b.onclick = () => recibo(b.dataset.rec).catch((e) => aviso(e.message, 'mal')));
    $('#ocultos')?.addEventListener('click', () => { verOcultos = !verOcultos; ir(); });
    $('#limpiar')?.addEventListener('click', async () => {
      try {
        const { n } = await api('/api/admin/historial/previa?tipo=' + tabHist);
        if (!n) return aviso('No hay registros que se puedan limpiar todavía.');
        if (!confirm(`Se ocultarán ${n} registro(s) del historial de ${puede}.\n\nNo se borran: siguen guardados y siguen contando para la caja, pagos, devoluciones y ganancias. Los pagos pendientes y lo que está en juego no se tocan.\n\n¿Quieres continuar?`)) return;
        const r = await api('/api/admin/historial/limpiar', { method: 'POST', body: { tipo: tabHist } }); aviso(`${r.ocultados} registro(s) ocultados.`); ir();
      } catch (e) { aviso(e.message, 'mal'); }
    });
    $('#restaurar')?.addEventListener('click', async () => { try { const r = await api('/api/admin/historial/restaurar', { method: 'POST', body: { tipo: tabHist } }); aviso(`${r.restaurados} registro(s) restaurados.`); verOcultos = false; ir(); } catch (e) { aviso(e.message, 'mal'); } });
  }

  // ---------- Diseño de pantalla ----------
  const mini = (mod) => {
    const sal = new Set([5, 20, 24, 54, 66, 70, 73]); let h = '';
    for (let f = 0; f < 5; f++) { h += `<i class="L${f + 1}"></i>`; for (let k = 1; k <= 15; k++) h += `<u class="${sal.has(f * 15 + k) ? 's' : ''}"></u>`; }
    return `<div class="mini ${mod ? 'mod' : ''}" aria-hidden="true">${h}</div>`;
  };
  async function vDiseno() {
    const info = await api('/api/admin/estilo');
    $('#cont').innerHTML = `<h1>Diseño de pantalla principal</h1><section class="caja"><div class="estilos">${['clasico', 'moderno'].map((k) => `
      <div class="opcion ${info.activo === k ? 'activa' : ''}">${mini(k === 'moderno')}<h3>${NOMBRES[k]} ${info.activo === k ? '<span class="etiqueta">ESTILO ACTIVO</span>' : ''}</h3>
        <button class="btn" data-estilo="${k}" ${info.activo === k ? 'disabled' : ''}>${info.activo === k ? 'Estilo activo' : 'Activar este estilo'}</button></div>`).join('')}</div>
      <p class="nota">Último cambio: ${fecha(info.cambiado_en)}${info.cambiado_por ? ' por ' + esc(info.cambiado_por) : ''}. El cambio es inmediato, también con una partida en juego, y no reinicia el sorteo.</p>
      <p class="nota">Pantalla del televisor: <a href="/pantalla/" target="_blank" rel="noopener">abrir /pantalla/</a></p></section>`;
    document.querySelectorAll('[data-estilo]').forEach((b) => b.onclick = async () => {
      b.disabled = true;
      try { const r = await api('/api/admin/estilo', { method: 'POST', body: { estilo: b.dataset.estilo } }); aviso(r.mensaje); ir(); } catch (e) { aviso(e.message, 'mal'); b.disabled = false; }
    });
  }

  // ---------- Configuración ----------
  const velocidades = (sel) => { let h = ''; for (let v = 1; v <= 10; v += 0.5) h += `<option value="${v}" ${Number(sel) === v ? 'selected' : ''}>${String(v).replace('.', ',')} segundos</option>`; return h; };
  const voces = () => { const v = 'speechSynthesis' in window ? speechSynthesis.getVoices() : [], es = v.filter((x) => /^es/i.test(x.lang)); return es.length ? es : v; };
  function hablarAqui(texto, nombreVoz, vol, tono) {
    if (!('speechSynthesis' in window)) return aviso('Este navegador no puede reproducir voces.', 'mal');
    const lista = voces(), u = new SpeechSynthesisUtterance(texto), v = lista.find((x) => x.name === nombreVoz) || lista[0];
    if (v) { u.voice = v; u.lang = v.lang; } else { u.lang = 'es-ES'; aviso('No hay voces en español instaladas en este equipo: se usará la voz predeterminada.', 'mal'); }
    u.volume = Math.max(0, Math.min(1, vol / 100)); u.pitch = tono; u.rate = 0.95;
    speechSynthesis.cancel(); speechSynthesis.resume(); speechSynthesis.speak(u);
  }
  async function vConfig() {
    const { config: c } = await api('/api/admin/configuracion');
    const t = (k) => c[k] === 'true';
    $('#cont').innerHTML = `<h1>Configuración general</h1><section class="caja"><form id="cfg">
      <h3>Dinero</h3><div class="fila-cfg">
        <label>Precio de cada cartón (COP)<input name="precio_carton" type="number" min="0" step="1" value="${esc(c.precio_carton)}"></label>
        <label>Garita fija por partida (COP)<input name="garita_fija" type="number" min="0" step="1" value="${esc(c.garita_fija)}"></label>
        <label>Garita adicional (% de la recaudación)<input name="garita_pct" type="number" min="0" max="100" step="1" value="${esc(c.garita_pct)}"></label>
        <label>% del premio para TERNA<input name="pct_terna" id="pt" type="number" min="0" max="100" step="1" value="${esc(c.pct_terna)}"></label>
        <label>% del premio para BINGO<input name="pct_bingo" id="pb" type="number" min="0" max="100" step="1" value="${esc(c.pct_bingo)}"></label></div>
      <p class="nota">Terna + Bingo siempre suman 100 % del fondo de premios. La garita se descuenta antes. Al cerrar las compras, cada partida guarda su propia copia de estas reglas.</p>
      <h3>Partida y sorteo</h3><div class="fila-cfg">
        <label>Minutos de reserva de cartones sin pagar<input name="reserva_minutos" type="number" min="1" max="240" step="1" value="${esc(c.reserva_minutos)}"></label>
        <label>Velocidad de extracción<select name="velocidad_segundos">${velocidades(c.velocidad_segundos)}</select></label>
        <label>Pausa al anunciar una terna (segundos)<input name="pausa_terna_segundos" type="number" min="0" max="60" step="1" value="${esc(c.pausa_terna_segundos)}"></label>
        <label>Tiempo para reclamar tras el primer bingo (segundos)<input name="gracia_bingo_segundos" type="number" min="5" max="120" step="1" value="${esc(c.gracia_bingo_segundos)}"></label></div>
      <p class="nota"><b>Bingo:</b> las cinco modalidades están activas siempre y todas son válidas: línea horizontal, línea vertical, línea diagonal, cuatro esquinas y cartón completo. <b>Terna:</b> tres números de una misma fila, columna o diagonal.</p>
      <h3>📌 Configuración de reservas</h3><div class="fila-cfg">
        <label class="interruptor"><input type="checkbox" name="reservas_activa" ${c.reservas_activa !== 'false' ? 'checked' : ''}>Reservas activadas</label><span></span>
        <label>Precio de reserva por cartón (COP)<input name="reserva_precio" type="number" min="0" step="1" value="${esc(c.reserva_precio)}"></label>
        <label>Límite máximo de cartones que puede reservar cada jugador<input name="reserva_max" type="number" min="0" max="100" step="1" value="${esc(c.reserva_max)}"></label>
        <label>Cantidad máxima de cartones permitidos por jugador<input name="max_cartones_jugador" type="number" min="1" max="100" step="1" value="${esc(c.max_cartones_jugador)}"></label></div>
      <p class="nota" id="res-ej"></p>
      <h3>🎯 Premio especial / Tabla Llena</h3><div class="fila-cfg">
        <label class="interruptor"><input type="checkbox" name="ganga_activa" ${c.ganga_activa !== 'false' ? 'checked' : ''}>Premio especial habilitado</label><span></span>
        <label>Nombre del premio<input name="ganga_nombre" maxlength="80" placeholder="Ej.: una lavadora" value="${esc(c.ganga_nombre)}"></label>
        <label>Tipo de premio<select name="ganga_tipo"><option value="objeto" ${c.ganga_tipo !== 'dinero' ? 'selected' : ''}>Objeto, mercado u otro</option><option value="dinero" ${c.ganga_tipo === 'dinero' ? 'selected' : ''}>Dinero</option></select></label>
        <label>Valor del premio (COP)<input name="ganga_valor" type="number" min="0" step="1" value="${esc(c.ganga_valor)}"></label>
        <label>Valor de cada cartón de Tabla Llena (COP)<input name="ganga_precio" type="number" min="0" step="1" value="${esc(c.ganga_precio)}"></label>
        <label>Valor de la casa o garita (COP)<input name="ganga_garita" type="number" min="0" step="1" value="${esc(c.ganga_garita)}"></label>
        <label>Descripción<input name="ganga_descripcion" maxlength="300" value="${esc(c.ganga_descripcion)}"></label>
        <label>Condiciones del premio<input name="ganga_condiciones" maxlength="300" value="${esc(c.ganga_condiciones)}"></label></div>
      <div class="fila-btn"><button type="button" class="btn grande" id="cfg-gact">🎯 ACTIVAR TABLA LLENA</button><button type="button" class="btn rojo grande" id="cfg-gdes">DESACTIVAR TABLA LLENA</button></div>
      <p class="nota">Al activar, se guardan estos datos y el televisor anuncia el premio por voz. Al desactivar también se anuncia. Quedan registrados cuándo se activó, cuándo se desactivó y quién ganó (en Premio Ganga).</p>
      <h3>Voces del televisor</h3><div class="fila-cfg">
        <label class="interruptor"><input type="checkbox" name="voz_activa" ${t('voz_activa') ? 'checked' : ''}>Voces activadas (general)</label><span></span>
        <label class="interruptor"><input type="checkbox" name="voz_numeros_activa" ${c.voz_numeros_activa !== 'false' ? 'checked' : ''}>Voz MASCULINA (números)</label>
        <label>Volumen: <b id="vn">${esc(c.vol_numeros)}</b>%<input name="vol_numeros" type="range" min="0" max="100" value="${esc(c.vol_numeros)}"></label>
        <label>Voz que se usará para los números<select name="voz_numeros_nombre" id="sel-vn"></select></label>
        <div class="fila-btn" style="align-self:end"><button type="button" class="btn peq" id="p-n-aqui">🔊 Probar aquí</button><button type="button" class="btn peq" id="p-n-tv">📺 Probar en el televisor</button></div>
        <label class="interruptor"><input type="checkbox" name="voz_ganadores_activa" ${c.voz_ganadores_activa !== 'false' ? 'checked' : ''}>Voz FEMENINA (ganadores y anuncios)</label>
        <label>Volumen: <b id="vg">${esc(c.vol_ganadores)}</b>%<input name="vol_ganadores" type="range" min="0" max="100" value="${esc(c.vol_ganadores)}"></label>
        <label>Voz que se usará para los anuncios<select name="voz_ganadores_nombre" id="sel-vg"></select></label>
        <div class="fila-btn" style="align-self:end"><button type="button" class="btn peq" id="p-g-aqui">🔊 Probar aquí</button><button type="button" class="btn peq" id="p-g-tv">📺 Probar en el televisor</button><button type="button" class="btn peq" id="p-ga-tv">🎯 Probar anuncio Premio Ganga</button></div></div>
      <p class="nota">Si no escuchas nada: (1) en la pantalla del televisor toca una vez «ACTIVAR SONIDO»; (2) prueba aquí con 🔊; (3) en Windows revisa que tengas una voz en español instalada (Configuración → Hora e idioma → Voz). Elige una voz de la lista y guarda.</p>
      <div class="fila-btn"><button class="btn verde grande">Guardar cambios</button></div></form></section>`;
    const f = $('#cfg'), q = (n) => f.querySelector(`[name=${n}]`), nm = (k) => Number(q(k).value), bo = (k) => q(k).checked;
    const llenar = () => {
      const lista = voces();
      for (const [id, k] of [['#sel-vn', 'voz_numeros_nombre'], ['#sel-vg', 'voz_ganadores_nombre']]) {
        $(id).innerHTML = `<option value="">Automática</option>` + lista.map((v) => `<option value="${esc(v.name)}" ${c[k] === v.name ? 'selected' : ''}>${esc(v.name)} (${esc(v.lang)})</option>`).join('');
      }
    };
    llenar(); if ('speechSynthesis' in window) speechSynthesis.onvoiceschanged = llenar;
    const ejemplo = () => { const p = nm('reserva_precio'); $('#res-ej').textContent = `Ejemplo: si un cartón cuesta ${COP(p)}, tres cartones costarán ${COP(p * 3)}.`; };
    ejemplo(); q('reserva_precio').oninput = ejemplo;
    $('#pt').oninput = () => { $('#pb').value = Math.max(0, 100 - Number($('#pt').value)); };
    $('#pb').oninput = () => { $('#pt').value = Math.max(0, 100 - Number($('#pb').value)); };
    q('vol_numeros').oninput = (e) => { $('#vn').textContent = e.target.value; }; q('vol_ganadores').oninput = (e) => { $('#vg').textContent = e.target.value; };
    $('#p-n-aqui').onclick = () => hablarAqui('Be, doce', q('voz_numeros_nombre').value, nm('vol_numeros'), 0.6);
    $('#p-g-aqui').onclick = () => hablarAqui('¡Atención! Pedro ha conseguido TERNA.', q('voz_ganadores_nombre').value, nm('vol_ganadores'), 1.4);
    const enTv = (rol) => async () => { try { const r = await api('/api/admin/voz/probar', { method: 'POST', body: { rol } }); aviso(r.pantallas ? `Prueba enviada a ${r.pantallas} pantalla(s). Si no suena, toca «ACTIVAR SONIDO» en el televisor.` : 'No hay ninguna pantalla del televisor conectada.', r.pantallas ? '' : 'mal'); } catch (e) { aviso(e.message, 'mal'); } };
    $('#p-n-tv').onclick = enTv('numero'); $('#p-g-tv').onclick = enTv('ganador'); $('#p-ga-tv').onclick = enTv('ganga');
    const cuerpo = () => ({
      precio_carton: nm('precio_carton'), garita_fija: nm('garita_fija'), garita_pct: nm('garita_pct'), pct_terna: nm('pct_terna'), pct_bingo: nm('pct_bingo'),
      max_cartones_jugador: nm('max_cartones_jugador'), reserva_minutos: nm('reserva_minutos'), velocidad_segundos: nm('velocidad_segundos'),
      pausa_terna_segundos: nm('pausa_terna_segundos'), gracia_bingo_segundos: nm('gracia_bingo_segundos'),
      reservas_activa: bo('reservas_activa'), reserva_precio: nm('reserva_precio'), reserva_max: nm('reserva_max'),
      ganga_activa: bo('ganga_activa'), ganga_nombre: q('ganga_nombre').value, ganga_tipo: q('ganga_tipo').value, ganga_valor: nm('ganga_valor'), ganga_precio: nm('ganga_precio'),
      ganga_garita: nm('ganga_garita'), ganga_descripcion: q('ganga_descripcion').value, ganga_condiciones: q('ganga_condiciones').value,
      voz_activa: bo('voz_activa'), voz_numeros_activa: bo('voz_numeros_activa'), vol_numeros: nm('vol_numeros'), voz_numeros_nombre: q('voz_numeros_nombre').value,
      voz_ganadores_activa: bo('voz_ganadores_activa'), vol_ganadores: nm('vol_ganadores'), voz_ganadores_nombre: q('voz_ganadores_nombre').value,
    });
    $('#cfg-gact').onclick = async () => { try { await api('/api/admin/configuracion', { method: 'PUT', body: cuerpo() }); await api('/api/admin/ganga/activar', { method: 'POST' }); aviso('Tabla Llena activada. El televisor anunció el premio.'); } catch (er) { aviso(er.message, 'mal'); } };
    $('#cfg-gdes').onclick = async () => { if (!confirm('¿Desactivar Tabla Llena? Se anunciará en el televisor.')) return; try { await api('/api/admin/ganga/desactivar', { method: 'POST' }); aviso('Tabla Llena desactivada.'); } catch (er) { aviso(er.message, 'mal'); } };
    f.onsubmit = async (e) => {
      e.preventDefault();
      try { await api('/api/admin/configuracion', { method: 'PUT', body: cuerpo() }); aviso('Configuración guardada.'); } catch (er) { aviso(er.message, 'mal'); }
    };
  }
  const VISTAS = { inicio: vInicio, jugadores: vJugadores, cartones: vCartones, pagos: vPagos, partidas: vPartidas, ternas: vTernas, premios: vPremios, ganga: vGanga, garita: vGarita, caja: vCaja, historial: vHistorial, diseno: vDiseno, configuracion: vConfig };

  // ---------- Tiempo real ----------
  async function insignia() {
    try {
      const n = (await api('/api/admin/pagos?estado=pendiente')).length;
      for (const id of ['inicio', 'pagos']) { const el = $('#ins-' + id); if (el) { el.textContent = n; el.hidden = !n; } }
    } catch (_) {}
  }
  function conectar() {
    socket = io({ auth: { rol: 'admin' } });
    socket.on('estadisticas', () => {
      insignia();
      clearTimeout(debounce);
      debounce = setTimeout(() => {
        const escribiendo = document.activeElement?.matches?.('input,textarea,select');
        if (['inicio', 'cartones', 'jugadores', 'pagos', 'partidas', 'ternas', 'premios', 'ganga', 'garita'].includes(hashActual().slice(1)) && !document.querySelector('dialog[open]') && !escribiendo) ir();
      }, 500);
    });
    socket.on('pago-nuevo', (d) => aviso(`💵 Nueva solicitud de pago: ${d.jugador} · ${d.cantidad} cartón(es) · ${COP(d.total)}`));
    socket.on('validacion', (d) => { ultimaValidacion = d.texto; aviso('✅ ' + d.texto); });
  }
  async function iniciar() {
    try { yo = await api('/api/admin/me'); } catch (_) { pintarLogin(); return; }
    pintarApp(); conectar(); ir(); insignia();
  }
  addEventListener('hashchange', () => ir(false));
  iniciar();
})();

