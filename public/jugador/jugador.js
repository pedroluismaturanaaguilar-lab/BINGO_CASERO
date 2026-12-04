// Panel del jugador: Inicio (cartones a pantalla completa), Elegir cartones, Reservar cartones, Comprobantes, Estadísticas.
(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const COP = (n) => (n < 0 ? '-$' : '$') + Math.abs(Number(n)).toLocaleString('es-CO');
  const fecha = (s) => (s ? new Date(s.replace(' ', 'T') + 'Z').toLocaleString('es-CO') : '');
  const guardado = (k, d) => { try { return localStorage.getItem(k) ?? d; } catch (_) { return d; } };
  const guardar = (k, v) => { try { localStorage.setItem(k, v); } catch (_) {} }; // solo preferencias de pantalla; todo lo importante vive en el servidor
  let yo = null, cartones = [], sel = new Set(), socket = null, cargando = false, sinConexion = false, ultimoAnuncio = null, epoca = 0;
  const versionVista = guardado('bingo_vista_version', '');
  if (!versionVista) { guardar('bingo_vista', '4'); guardar('bingo_vista_version', '4'); }
  let vistaN = Number(guardado('bingo_vista', '4')), pag = 0, modalidad = 'normal', compOcultos = false;
  let modoElegir = 'anadir', selElim = new Set(), cambiarDe = null, selRes = new Set(), datosRes = null;
  if (![1, 2, 3, 4, 5, 6].includes(vistaN)) vistaN = 2;

  function aviso(txt, tipo) {
    const t = $('#toast'); t.textContent = txt; t.className = 'ver ' + (tipo || '');
    clearTimeout(aviso.h); aviso.h = setTimeout(() => { t.className = ''; }, 4500);
  }
  async function api(url, method = 'GET', body) {
    const o = { method, credentials: 'same-origin', headers: {} };
    if (method !== 'GET') { o.headers['Content-Type'] = 'application/json'; o.body = JSON.stringify(body || {}); }
    const r = await fetch(url, o);
    let d = {}; try { d = await r.json(); } catch (_) {}
    if (!r.ok) { const e = new Error(d.error || 'Ocurrió un error. Intenta de nuevo.'); e.status = r.status; e.datos = d; throw e; }
    return d;
  }
  const ruta = () => (['inicio', 'configuracion', 'elegir', 'reservar', 'comprobantes', 'estadisticas'].includes((location.hash || '').slice(1)) ? location.hash.slice(1) : 'inicio');

  // ---------- Modal ----------
  function abrirModal(html) { const m = $('#modal'); m.innerHTML = `<div class="hoja" role="dialog" aria-modal="true">${html}</div>`; m.hidden = false; }
  function cerrarModal() { const m = $('#modal'); m.hidden = true; m.innerHTML = ''; }
  $('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal') cerrarModal(); });

  // ---------- Registro / reingreso ----------
  const formatearDinero = (el) => { const d = el.value.replace(/\D/g, '').slice(0, 9); el.value = d ? Number(d).toLocaleString('es-CO') : ''; };
  function pintarRegistro(msg, modoEntrar) {
    cerrarBarra(); $('#menu')?.remove(); document.body.classList.remove('sin-scroll');
    $('#app').innerHTML = modoEntrar ? `<main class="entrada"><form id="f" novalidate>
        <h1>VOLVER A ENTRAR</h1><p>Escribe tu nombre, tu apellido y tu código de jugador (por ejemplo J-0007). Si lo olvidaste, pregúntale al administrador.</p>
        <label>Nombre<input name="nombre" maxlength="40" autocomplete="given-name"></label>
        <label>Apellido<input name="apellido" maxlength="40" autocomplete="family-name"></label>
        <label>Código de jugador<input name="codigo" maxlength="10" autocapitalize="characters" placeholder="J-0007"></label>
        <p class="error" id="err">${esc(msg || '')}</p>
        <button class="btn" id="entrar">ENTRAR</button><button type="button" class="enlace" id="nuevo">Soy nuevo, quiero registrarme</button></form></main>`
      : `<main class="entrada"><form id="f" novalidate>
        <h1>¡BIENVENIDO AL BINGO!</h1><p>POR FAVOR, INGRESA TU NOMBRE PARA CONTINUAR.</p>
        <label>Nombre<input name="nombre" maxlength="40" autocomplete="given-name" autofocus></label>
        <label>Apellido<input name="apellido" maxlength="40" autocomplete="family-name"></label>
        <label>¿Con cuánto dinero vas a jugar? (opcional)<input name="capital" inputmode="numeric" placeholder="$ 20.000" autocomplete="off"></label>
        <p class="error" id="err">${esc(msg || '')}</p>
        <button class="btn" id="entrar">ENTRAR</button><button type="button" class="enlace" id="ya">Ya tengo cuenta</button></form></main>`;
    const campo = (n) => $('#f').querySelector(`[name=${n}]`);
    if (!modoEntrar) campo('capital').addEventListener('input', (e) => formatearDinero(e.target));
    $(modoEntrar ? '#nuevo' : '#ya').onclick = () => pintarRegistro('', !modoEntrar);
    $('#f').onsubmit = async (e) => {
      e.preventDefault();
      const nombre = campo('nombre').value.trim(), apellido = campo('apellido').value.trim();
      if (!nombre) { $('#err').textContent = 'Escribe tu nombre para continuar.'; campo('nombre').focus(); return; }
      if (!apellido) { $('#err').textContent = 'Escribe también tu apellido para continuar.'; campo('apellido').focus(); return; }
      $('#entrar').disabled = true;
      try {
        if (modoEntrar) await api('/api/jugador/entrar', 'POST', { nombre, apellido, codigo: campo('codigo').value.trim() });
        else { await api('/api/jugador/registro', 'POST', { nombre, apellido, capital: campo('capital').value }); location.hash = '#elegir'; }
        await arrancar();
      } catch (er) { $('#err').textContent = er.message; $('#entrar').disabled = false; }
    };
  }
  function pintarBloqueado(msg) {
    cerrarBarra(); $('#menu')?.remove(); document.body.classList.remove('sin-scroll');
    $('#app').innerHTML = `<main class="entrada"><div class="bloqueado-pantalla" style="background:#fff;border-radius:18px;max-width:420px"><div><h2>Cuenta bloqueada</h2><p>${esc(msg)}</p><button class="btn" id="salir-bloq">Salir</button></div></div></main>`;
    $('#salir-bloq').onclick = async () => { try { await api('/api/jugador/salir', 'POST'); } catch (_) {} epoca++; location.hash = ''; pintarRegistro(); };
  }

  // ---------- Piezas comunes ----------
  const cartonHTML = (filas) => `<table class="carton"><thead><tr>${'BINGO'.split('').map((l) => `<th>${l}</th>`).join('')}</tr></thead><tbody>
    ${filas.map((f) => `<tr>${f.map((n) => (n === 0 ? '<td class="libre">★</td>' : `<td>${n}</td>`)).join('')}</tr>`).join('')}</tbody></table>`;
  function cerrarBarra() { $('#barra')?.remove(); }
  function marco(contenido, clase) {
    document.body.classList.toggle('sin-scroll', clase === 'inicio');
    document.body.classList.toggle('vista-cuatro', clase === 'inicio' && vistaN === 4);
    const p = yo?.juego?.partida;
    const enJuego = !!p && !yo.juego.coleccion && ['en_juego', 'pausada', 'bingo'].includes(p.estado);
    const mostrarConfig = !enJuego && ruta() !== 'configuracion';
    $('#app').innerHTML = `<header><button class="hamb" id="hamb" aria-label="Menú">☰</button><h1>BINGO CASERO 75</h1>
      ${mostrarConfig ? '<button class="config-header" data-ir="configuracion">CONFIGURACIÓN</button>' : ''}
      <span id="wifi" class="${sinConexion ? '' : 'on'}"></span><div class="quien">${esc(yo.jugador.nombre)}<br>${esc(yo.jugador.codigo)}</div></header>
      <main class="${clase || ''}">${contenido}</main>`;
    let m = $('#menu'); if (!m) { m = document.createElement('nav'); m.id = 'menu'; m.hidden = true; document.body.appendChild(m); }
    const r = ruta();
    const rutas = [['inicio', '🏠 Inicio']];
    if (!enJuego) rutas.push(['configuracion', '⚙️ Configuración']);
    rutas.push(['elegir', '🎟️ Elegir cartones']);
    m.innerHTML = rutas.map(([k, n]) => `<button data-ir="${k}" class="${r === k ? 'on' : ''}">${n}</button>`).join('')
      + '<button data-pagarmenu>💳 Comprar / Pagar</button>'
      + [['reservar', '📌 Reservar cartones'], ['comprobantes', '🧾 Comprobantes'], ['estadisticas', '📊 Estadísticas']].map(([k, n]) => `<button data-ir="${k}" class="${r === k ? 'on' : ''}">${n}</button>`).join('')
      + '<button class="salir" id="salir">🚪 Cerrar sesión</button><button class="salir" id="eliminar">🗑️ Cerrar y eliminar cuenta</button>';
    $('#hamb').onclick = () => { m.hidden = !m.hidden; };
  }
  document.addEventListener('click', (e) => { const m = $('#menu'); if (m && !m.hidden && !e.target.closest('#menu') && !e.target.closest('#hamb')) m.hidden = true; });

  // Avisos de pago: se muestran en Elegir cartones y Reservar cartones (no en Inicio).
  function avisoPago() {
    const a = yo.aviso; if (!a) return '';
    const res = a.pago_tipo === 'reserva';
    const msg = {
      confirmado: ['ok', res ? '¡RESERVA CONFIRMADA! TUS CARTONES QUEDARON RESERVADOS PARA TI.' : '¡PAGO CONFIRMADO! TUS CARTONES YA ESTÁN HABILITADOS PARA JUGAR.', res ? `Cartones: ${a.cartones.join(', ')}.` : `Cartones: ${a.cartones.join(', ')} para la partida #${a.partida}.`],
      rechazado: ['mal', res ? 'Tu reserva no fue confirmada.' : 'Tu pago no fue confirmado.', 'Habla con el administrador si es un error.'],
      vencido: ['mal', 'Tu solicitud venció.', 'Pasó el tiempo para pagar. Puedes intentarlo de nuevo.'],
    }[a.tipo];
    return msg ? `<div class="tarjeta ${msg[0]}"><h3>${msg[1]}</h3><p style="margin:4px 0 10px">${msg[2]}</p><button class="btn gris" data-visto="${a.id}">Entendido</button></div>` : '';
  }
  function pendienteHTML() {
    const p = yo.pendiente; if (!p) return '';
    const res = p.tipo === 'reserva';
    return `<div class="tarjeta pend"><h3>${res ? 'TU SOLICITUD DE RESERVA HA SIDO REGISTRADA.' : 'TU SOLICITUD HA SIDO REGISTRADA.'}</h3>
      <p style="margin:4px 0"><b>POR FAVOR, ACÉRCATE A LA VENTANILLA Y ENTREGA EL DINERO.</b></p>
      <p style="margin:6px 0">${res ? 'RESERVA DE CARTONES' : `PARTIDA #${p.partida_numero}${p.modalidad === 'tabla_llena' ? ' · TABLA LLENA' : ''}`} · ESTADO: <span class="estado">PENDIENTE DE CONFIRMACIÓN</span></p>
      <div class="chips">${p.cartones.map((n) => `<button class="chip" data-ver="${n}">${n}</button>`).join('')}</div>
      <div class="info"><span>${p.cantidad} cartón(es) × ${COP(p.precio_unitario)}</span><b>TOTAL: ${COP(p.total)}</b></div>
      <p style="margin:6px 0">Tu solicitud vence en <span class="cuenta" id="cuenta">--:--</span></p>
      <p class="info" style="margin:0 0 10px">Esta pantalla se actualiza sola cuando el administrador confirme.</p>
      <button class="btn gris" id="cancelar">Cancelar solicitud</button></div>`;
  }

  // ---------- INICIO: solo los cartones, a pantalla completa ----------
  function listaInicio() {
    const j = yo.juego, base = j.cartones.map((c) => ({ ...c, jugable: !j.coleccion && c.estado !== 'pendiente', pendiente: c.estado === 'pendiente' }));
    const extra = (j.pendientes || []).filter((p) => !base.some((b) => b.numero === p.numero)).map((p) => ({ numero: p.numero, numeros: p.numeros, marcas: [], jugable: false, pendiente: true }));
    return base.concat(extra);
  }
  function cartonJuego(c, j, drawn, manual) {
    const letras = 'BINGO'.split('').map((l, i) => `<div class="ce th l${i}">${l}</div>`).join('');
    const celdas = c.numeros.flat().map((n) => {
      if (n === 0) return '<div class="ce libre">★</div>';
      const marcado = manual ? c.marcas.includes(n) : drawn.has(n);
      const cl = ['ce', marcado ? (manual ? 'man' : 'm') : '', drawn.has(n) ? 'sal' : '', c.jugable && n === j.ultima ? 'ult' : ''].filter(Boolean).join(' ');
      return manual ? `<div class="${cl}" data-celda="${c.numero},${n}"><button data-marca="${c.numero},${n}">${n}</button></div>` : `<div class="${cl}">${n}</div>`;
    }).join('');
    return `<div class="cj${c.pendiente ? ' pend' : ''}"><h3>Cartón ${c.numero}${c.pendiente ? ' · pago pendiente' : ''}</h3><div class="cgrid">${letras}${celdas}</div></div>`;
  }
  function ladoHTML(j, manual, iniciada, total) {
    const b = (txt, attrs, cls) => `<button class="mini ${cls || ''}" ${attrs}>${txt}</button>`;
    const gestionar = j.coleccion && !yo.pendiente;
    return `<aside class="lado ${iniciada ? 'en-juego' : 'pre-juego'}">
      ${gestionar ? `<div class="grp acciones-inicio">${b('PAGAR', 'data-pagarcol')}${b('AÑADIR CARTÓN', 'data-ir="elegir"')}${b('QUITAR CARTÓN', 'data-elimcol')}</div>` : ''}
      ${total > vistaN ? `<div class="grp paginacion"><small>${pag + 1}-${Math.min(total, pag + vistaN)} / ${total}</small><div class="fila2">${b('‹', `data-pag="-1" ${pag <= 0 ? 'disabled' : ''}`)}${b('›', `data-pag="1" ${pag + vistaN >= total ? 'disabled' : ''}`)}</div></div>` : ''}
      ${!j.coleccion && manual && iniciada ? `<div class="grp cantar">${b('CANTAR TERNA', `data-reclamar="terna" ${j.partida.modalidad !== 'tabla_llena' ? '' : 'disabled'}`, 'verde')}${b('CANTAR BINGO', `data-reclamar="bingo"`, 'rojo')}</div>` : ''}
    </aside>`;
  }
  function pintarInicio() {
    cerrarBarra();
    const j = yo.juego, p = j.partida, drawn = new Set(j.bolas), manual = j.modo === 'manual', lista = listaInicio(), total = lista.length;
    const iniciada = !j.coleccion && ['en_juego', 'pausada', 'bingo'].includes(p.estado);
    if (pag >= total) pag = Math.max(0, total - vistaN);
    pag = Math.floor(pag / vistaN) * vistaN;
    const visibles = lista.slice(pag, pag + vistaN);
    const centro = !total
      ? '<div class="vacio"><h3>Todavía no tienes cartones</h3><p>Añade tus cartones para empezar a jugar.</p><button class="btn" data-ir="elegir">Añadir cartón</button></div>'
      : `<div class="cartones v${vistaN}">${visibles.map((c) => cartonJuego(c, j, c.jugable ? drawn : new Set(), manual && c.jugable)).join('')}</div>`;
    const franja = j.coleccion ? '' : p.estado === 'pausada' ? '<div class="franja pausa">⏸ PARTIDA EN PAUSA</div>' : p.estado === 'cancelada' ? '<div class="franja canc">PARTIDA CANCELADA</div>' : '';
    marco(`<div class="inicio-wrap">${franja}<div class="inicio-grid ${iniciada ? 'jugando' : ''}"><div class="zona">${centro}</div>${ladoHTML(j, manual, iniciada, total)}</div></div>`, 'inicio');
  }

  function pintarConfiguracion() {
    const j = yo.juego, p = j.partida;
    const iniciada = !j.coleccion && ['en_juego', 'pausada', 'bingo'].includes(p.estado);
    if (iniciada) { location.hash = '#inicio'; return; }
    cerrarBarra();
    const manual = j.modo === 'manual';
    marco(`<button class="btn gris volver-juego" data-ir="inicio">← Volver a mis cartones</button>
      <h2>Configuración del jugador</h2>
      <section class="config-panel">
        <h3>Forma de jugar</h3>
        <p>Elige tu modo antes de que comience la partida. Se conservará durante toda la ronda.</p>
        <div class="config-modos">
          <button class="${manual ? '' : 'on'}" data-modo="automatico">AUTOMÁTICO<small>El sistema valida tus cartones.</small></button>
          <button class="${manual ? 'on' : ''}" data-modo="manual">MANUAL<small>Tú marcas los números y cantas terna o bingo.</small></button>
        </div>
        <h3>Cartones visibles</h3>
        <p>Selecciona cuántos quieres mostrar a la vez durante la partida.</p>
        <div class="config-vistas">${[1, 2, 3, 4, 5, 6].map((n) => `<button class="mini ${vistaN === n ? 'on' : ''}" data-vista="${n}">${n}</button>`).join('')}</div>
        <p class="nota-config">Durante la partida podrás pasar al siguiente grupo de cartones desde la pantalla principal.</p>
      </section>`, 'configuracion');
  }

  // ---------- Pagar de nuevo / eliminar cartones de MI colección ----------
  async function accionPagar() { try { abrirPagarCol((await api('/api/jugador/coleccion')).cartones); } catch (e) { aviso(e.message, 'mal'); } }
  async function accionQuitar() { try { abrirEliminarCol((await api('/api/jugador/coleccion')).cartones); } catch (e) { aviso(e.message, 'mal'); } }
  function abrirPagarCol(lista) {
    const libres = lista.filter((c) => c.estado === 'reservado');
    if (!libres.length) return aviso('No tienes cartones disponibles para pagar ahora: están jugando o ya tienen un pago pendiente.', 'mal');
    const precio = yo.config.precio_carton;
    abrirModal(`<h2>Comprar / Pagar</h2><p class="info" style="justify-content:center;text-align:center">Pagas de nuevo por tus mismos cartones para jugar la siguiente partida.<br><b>${esc(yo.compra.etiqueta)}</b></p>
      <div class="radios">${libres.map((c) => `<label><input type="checkbox" data-pc="${c.numero}" checked> Cartón ${c.numero}</label>`).join('')}</div>
      <div class="dato"><span>Cantidad</span><b id="pc-n">${libres.length}</b></div><div class="dato"><span>Precio por cartón</span><b>${COP(precio)}</b></div><div class="dato"><span>TOTAL A PAGAR</span><b id="pc-t">${COP(libres.length * precio)}</b></div>
      <div class="fila"><button class="btn verde" id="pc-si">SÍ, PAGAR</button><button class="btn gris" data-cerrar>Cancelar</button></div>`);
    const marcados = () => [...document.querySelectorAll('#modal [data-pc]:checked')].map((x) => Number(x.dataset.pc));
    document.querySelectorAll('#modal [data-pc]').forEach((x) => x.addEventListener('change', () => { const n = marcados().length; $('#pc-n').textContent = n; $('#pc-t').textContent = COP(n * precio); }));
    $('#pc-si').onclick = async (e) => {
      const lst = marcados(); if (!lst.length) return aviso('Marca al menos un cartón.', 'mal');
      e.target.disabled = true;
      try { await api('/api/jugador/compra', 'POST', { cartones: lst, modalidad: 'normal' }); cerrarModal(); location.hash = '#inicio'; await recargar(); aviso('Solicitud registrada. Acércate a la ventanilla a pagar.'); }
      catch (er) { cerrarModal(); aviso(er.message, 'mal'); await recargar(); }
    };
  }
  function abrirEliminarCol(lista) {
    const libres = lista.filter((c) => c.estado === 'reservado');
    if (!libres.length) return aviso('No hay cartones que se puedan eliminar ahora (los que están jugando no se pueden quitar).', 'mal');
    abrirModal(`<h2>Eliminar cartón</h2><p style="text-align:center">Marca los cartones que quieres sacar de tu colección. Los demás no se tocan.</p>
      <div class="radios">${libres.map((c) => `<label><input type="checkbox" data-el="${c.numero}"> Cartón ${c.numero}</label>`).join('')}</div>
      <div class="fila"><button class="btn rojo" id="el-sig">Eliminar seleccionados</button><button class="btn gris" data-cerrar>Cancelar</button></div>`);
    $('#el-sig').onclick = () => {
      const nums = [...document.querySelectorAll('#modal [data-el]:checked')].map((x) => Number(x.dataset.el));
      if (!nums.length) return aviso('Marca al menos un cartón.', 'mal');
      confirmarEliminar(nums);
    };
  }
  function confirmarEliminar(nums) {
    abrirModal(`<h2>¿Eliminar ${nums.length === 1 ? `el cartón ${nums[0]}` : nums.length + ' cartones'}?</h2><div class="chips" style="justify-content:center">${nums.map((n) => `<span class="chip">${n}</span>`).join('')}</div>
      <p style="text-align:center">Saldrán de tu colección y quedarán disponibles para que otra persona los compre. Podrás volver a comprarlos si siguen disponibles.</p>
      <div class="fila"><button class="btn rojo" id="el-ok">Sí, eliminar</button><button class="btn gris" data-cerrar>No</button></div>`);
    $('#el-ok').onclick = async () => {
      try { await api('/api/jugador/coleccion/liberar', 'POST', { cartones: nums, accion: 'eliminar' }); selElim.clear(); cerrarModal(); aviso(nums.length === 1 ? `Cartón ${nums[0]} eliminado.` : 'Cartones eliminados.'); await recargar(); }
      catch (er) { cerrarModal(); aviso(er.message, 'mal'); }
    };
  }
  function confirmarCambio(de, a) {
    abrirModal(`<h2>¿Cambiar el cartón ${de} por el ${a}?</h2><p style="text-align:center">El cartón ${de} quedará disponible para otras personas y el ${a} pasará a tu colección.</p>
      <div class="fila"><button class="btn verde" id="ch-ok">Sí, cambiar</button><button class="btn gris" data-cerrar>No</button></div>`);
    $('#ch-ok').onclick = async () => {
      try { await api('/api/jugador/coleccion/cambiar', 'POST', { de, a }); cambiarDe = null; cerrarModal(); aviso(`Cambiaste el cartón ${de} por el ${a}.`); await recargar(); }
      catch (er) { cerrarModal(); aviso(er.message, 'mal'); await recargar(); }
    };
  }

  // ---------- ELEGIR CARTONES: añadir, eliminar y cambiar ----------
  const ganga = () => yo.compra.ganga;
  const precioActual = () => (modalidad === 'tabla_llena' && ganga() ? ganga().precio : yo.config.precio_carton);
  const puedeElegir = () => !yo.jugador.bloqueado && !yo.pendiente && yo.compra.caja_abierta;
  function pintarElegir() {
    if (modalidad === 'tabla_llena' && !ganga()) modalidad = 'normal';
    const g = ganga();
    const pista = modoElegir === 'eliminar' ? 'Toca tus cartones (azules) para marcarlos y luego pulsa «Eliminar». Los demás no se tocan.'
      : modoElegir === 'cambiar' ? (cambiarDe === null ? 'Toca uno de tus cartones (azul) y después un cartón disponible (verde).' : `Elegiste el cartón ${cambiarDe}. Ahora toca un cartón disponible (verde). Toca otra vez el tuyo para cancelar.`)
      : 'Selecciona los cartones disponibles que quieras comprar y se añadirán a tu colección.';
    marco(`${avisoPago()}${pendienteHTML()}
      ${yo.compra.caja_abierta ? '' : `<div class="cajacerrada">${esc(yo.compra.mensaje_caja)}</div>`}
      ${g ? `<div class="mod"><button data-mod="normal" class="${modalidad === 'normal' ? 'on' : ''}">Partida normal #${yo.compra.partida}</button><button data-mod="tabla_llena" class="${modalidad === 'tabla_llena' ? 'on' : ''}">🎁 Premio Ganga: ${esc(g.nombre)}</button></div>` : ''}
      <div class="tarjeta ${yo.compra.hay_en_curso ? 'pend' : ''}"><b>${modalidad === 'tabla_llena' && g ? `Estás comprando para TABLA LLENA (Premio Ganga): ${esc(g.nombre)}. Gana quien complete un cartón entero.` : esc(yo.compra.etiqueta)}</b></div>
      ${yo.jugador.bloqueado ? '<div class="tarjeta mal"><h3>Tu acceso está bloqueado.</h3><p style="margin:0">Habla con el administrador.</p></div>' : ''}
      <h2>${yo.pendiente ? 'Cartones' : 'Elige tus cartones'}</h2>
      <div class="modos3"><button data-modoel="anadir" class="${modoElegir === 'anadir' ? 'on' : ''}">Añadir cartón</button><button data-modoel="eliminar" class="${modoElegir === 'eliminar' ? 'on' : ''}">Eliminar cartón</button><button data-modoel="cambiar" class="${modoElegir === 'cambiar' ? 'on' : ''}">Cambiar cartón</button></div>
      <div class="pista">${pista}</div>
      <div class="info"><span>Precio por cartón: <b>${COP(precioActual())}</b></span><span>Máximo: <b>${yo.config.max_cartones_jugador}</b></span></div>
      <div class="leyenda"><span style="--c:var(--verde)">Disponible</span><span style="--c:#facc15">Reservado por otro</span><span style="--c:#9f1239">Comprado por otro</span><span style="--c:var(--azul)">Tuyo</span><span style="--c:#7dd3fc">Tu solicitud</span><span style="--c:var(--m2)">Elegido</span></div>
      <div class="grid ${modoElegir === 'anadir' && !puedeElegir() ? 'deshab' : ''}" id="grid">${cartones.map((c) => `<button class="c ${c.estado}${c.mio ? ' mio' : ''}${sel.has(c.numero) || selElim.has(c.numero) || cambiarDe === c.numero ? ' sel' : ''}" data-n="${c.numero}" aria-label="Cartón ${c.numero}">${c.numero}</button>`).join('')}</div>`);
    pintarBarra(); arrancarCuenta();
  }
  function pintarBarra() {
    cerrarBarra();
    if (ruta() !== 'elegir') return;
    const b = document.createElement('div'); b.id = 'barra';
    if (modoElegir === 'eliminar' && selElim.size) {
      b.innerHTML = `<div class="t">${selElim.size} cartón(es)<small>para eliminar</small></div><button class="btn rojo" id="elim-ir">Eliminar</button>`;
      document.body.appendChild(b); $('#elim-ir').onclick = () => confirmarEliminar([...selElim].sort((x, y) => x - y));
    } else if (modoElegir === 'anadir' && sel.size && puedeElegir()) {
      b.innerHTML = `<div class="t">${sel.size} cartón(es)<small>Total: ${COP(sel.size * precioActual())}</small></div><button class="btn" id="continuar">Continuar</button>`;
      document.body.appendChild(b); $('#continuar').onclick = abrirConfirmacion;
    }
  }
  async function tocarCarton(n) {
    const c = cartones.find((x) => x.numero === n); if (!c) return;
    if (modoElegir === 'eliminar') {
      if (!c.mio || c.estado === 'pendiente') return aviso('En este modo solo puedes marcar tus propios cartones.', 'mal');
      selElim.has(n) ? selElim.delete(n) : selElim.add(n); return pintarElegir();
    }
    if (modoElegir === 'cambiar') {
      if (c.mio) { if (c.estado === 'pendiente') return aviso('Ese cartón tiene un pago pendiente.', 'mal'); cambiarDe = cambiarDe === n ? null : n; return pintarElegir(); }
      if (cambiarDe === null) return aviso('Primero toca uno de tus cartones (azul).', 'mal');
      if (c.estado !== 'disponible') return aviso('Ese cartón no está disponible.', 'mal');
      return confirmarCambio(cambiarDe, n);
    }
    return verCarton(n);
  }
  async function verCarton(n) {
    const c = cartones.find((x) => x.numero === n); if (!c) return;
    if (!c.mio && c.estado !== 'disponible') return aviso(c.estado === 'pendiente' ? 'Ese cartón está reservado por otro jugador.' : 'Ese cartón ya fue comprado por otro jugador.', 'mal');
    if (!c.mio && !puedeElegir()) return aviso(!yo.compra.caja_abierta ? yo.compra.mensaje_caja : yo.jugador.bloqueado ? 'Tu acceso está bloqueado.' : 'Espera la confirmación de tu pago antes de elegir más cartones.', 'mal');
    try {
      const d = await api('/api/jugador/cartones/' + n), elegido = sel.has(n);
      const botones = d.mio ? '<button class="btn gris" data-cerrar>Cerrar</button>' : elegido
        ? '<button class="btn rojo" id="quitar">Quitar de mi selección</button><button class="btn gris" data-cerrar>Volver</button>'
        : '<button class="btn verde" id="elegir">Seleccionar este cartón</button><button class="btn gris" data-cerrar>Volver</button>';
      abrirModal(`<h2>Cartón ${d.numero}</h2>${cartonHTML(d.numeros)}
        <p class="info" style="justify-content:center">${d.mio ? (d.estado === 'pendiente' ? 'Pago pendiente.' : 'Es tuyo.') : `Precio: ${COP(precioActual())}`}</p><div class="fila">${botones}</div>`);
      $('#elegir')?.addEventListener('click', () => {
        if (sel.size + 1 > yo.config.max_cartones_jugador) return aviso(`Puedes tener máximo ${yo.config.max_cartones_jugador} cartones.`, 'mal');
        sel.add(n); cerrarModal(); pintar(); aviso(`Cartón ${n} agregado. Puedes elegir otro o continuar.`);
      });
      $('#quitar')?.addEventListener('click', () => { sel.delete(n); cerrarModal(); pintar(); });
    } catch (e) { aviso(e.message, 'mal'); recargar(); }
  }
  function abrirConfirmacion() {
    const lista = [...sel].sort((a, b) => a - b), total = lista.length * precioActual(), g = ganga();
    abrirModal(`<h2>¿ESTÁS SEGURO DE QUE DESEAS JUGAR CON ESTOS CARTONES?</h2>
      <p class="info" style="justify-content:center;text-align:center"><b>${modalidad === 'tabla_llena' && g ? `Tabla Llena (Premio Ganga): ${esc(g.nombre)}` : esc(yo.compra.etiqueta)}</b></p>
      <div class="chips" style="justify-content:center">${lista.map((n) => `<span class="chip">${n}</span>`).join('')}</div>
      <div class="dato"><span>Cantidad</span><b>${lista.length}</b></div><div class="dato"><span>Precio por cartón</span><b>${COP(precioActual())}</b></div>
      <div class="dato"><span>TOTAL A PAGAR</span><b>${COP(total)}</b></div>
      <div class="fila"><button class="btn verde" id="si">SÍ, CONTINUAR</button><button class="btn gris" data-cerrar>NO, MODIFICAR COMPRA</button></div>`);
    $('#si').onclick = async (e) => {
      e.target.disabled = true;
      try {
        await api('/api/jugador/compra', 'POST', { cartones: lista, modalidad });
        sel.clear(); cerrarModal(); location.hash = '#inicio'; // después de comprar se va directo al inicio
        await recargar(); window.scrollTo(0, 0); aviso('Solicitud registrada. Acércate a la ventanilla a pagar.');
      } catch (er) { cerrarModal(); aviso(er.message, 'mal'); if (er.datos?.carton) sel.delete(er.datos.carton); await recargar(); }
    };
  }

  // ---------- RESERVAR CARTONES (voluntario y de pago) ----------
  async function pintarReservar() { cerrarBarra(); datosRes = await api('/api/jugador/reservas'); dibujarReservar(); }
  function dibujarReservar() {
    const d = datosRes, lista = d.cartones, n = selRes.size;
    marco(`${avisoPago()}${pendienteHTML()}<h2>Reservar cartones</h2>
      ${d.caja_abierta ? '' : `<div class="cajacerrada">${esc(d.mensaje_caja)}</div>`}
      ${d.activa ? '' : '<div class="tarjeta">Las reservas están desactivadas por ahora.</div>'}
      <p class="info" style="display:block">Reservar es <b>voluntario</b>. Al pagar la reserva, tus cartones quedan asociados a tu cuenta y bloqueados para los demás: nadie más puede comprarlos ni usarlos, aunque cierres sesión.</p>
      <div class="info"><span>Valor por cartón: <b>${COP(d.precio)}</b></span><span>Máximo reservables: <b>${d.max}</b></span></div>
      ${lista.length ? `<div class="leyenda"><span style="--c:#0d9488">Reservado</span><span style="--c:#64748b">Sin reservar</span><span style="--c:var(--m2)">Seleccionado</span></div>
        <div class="grid" id="grid-res">${lista.map((c) => `<button class="c ${c.reservado ? 'resok' : 'sinres'} ${selRes.has(c.numero) ? 'sel' : ''}" data-selres="${c.numero}" ${c.reservado ? 'disabled' : ''} aria-label="Cartón ${c.numero}">${c.numero}</button>`).join('')}</div>
        <div class="totalres"><span>${n} cartón(es) · Valor a pagar</span><b>${COP(n * d.precio)}</b></div>
        <button class="btn verde" id="res-ir" ${n && d.activa && d.caja_abierta && !yo.pendiente ? '' : 'disabled'}>Reservar cartones</button>`
        : '<div class="tarjeta">Todavía no tienes cartones. Añádelos en «Elegir cartones» y luego podrás reservarlos.<br><br><button class="btn" data-ir="elegir">Elegir cartones</button></div>'}`);
    arrancarCuenta();
    $('#res-ir')?.addEventListener('click', () => {
      const nums = [...selRes].sort((a, b) => a - b);
      abrirModal(`<h2>Reservar cartones</h2><div class="chips" style="justify-content:center">${nums.map((x) => `<span class="chip">${x}</span>`).join('')}</div>
        <div class="dato"><span>Cantidad</span><b>${nums.length}</b></div><div class="dato"><span>Valor por cartón</span><b>${COP(d.precio)}</b></div><div class="dato"><span>TOTAL A PAGAR</span><b>${COP(nums.length * d.precio)}</b></div>
        <p style="text-align:center;margin:8px 0">Al confirmar se crea la solicitud y debes entregar el dinero en la ventanilla. El administrador confirmará el pago.</p>
        <div class="fila"><button class="btn verde" id="res-si">CONFIRMAR PAGO DE LA RESERVA</button><button class="btn gris" data-cerrar>Cancelar</button></div>`);
      $('#res-si').onclick = async (e) => {
        e.target.disabled = true;
        try { await api('/api/jugador/reservar', 'POST', { cartones: nums }); selRes.clear(); cerrarModal(); await recargar(); aviso('Solicitud de reserva registrada. Acércate a la ventanilla.'); }
        catch (er) { cerrarModal(); aviso(er.message, 'mal'); await recargar(); }
      };
    });
  }

  // ---------- COMPROBANTES ----------
  async function pintarComprobantes() {
    cerrarBarra();
    const l = await api('/api/jugador/comprobantes');
    if (compOcultos) return marco(`<h2>Comprobantes</h2><div class="tarjeta">Cerraste la vista de comprobantes. Tus pagos siguen guardados.<br><br><button class="btn" data-vercomp>Ver mis comprobantes</button></div>`);
    marco(`<div style="display:flex;justify-content:space-between;align-items:center;gap:8px"><h2 style="margin:6px 0">Comprobantes</h2>${l.length ? '<button class="chip" data-cerrarcomp style="background:#6b7390">Cerrar</button>' : ''}</div>${l.length ? l.map((c) => `<div class="tarjeta"><div style="display:flex;justify-content:space-between;gap:8px"><b>${esc(c.comprobante)}</b><span class="estado" style="background:${c.estado_pago === 'Confirmado' ? '#bbf7d0' : c.estado_pago === 'Pendiente' ? '#fde68a' : '#fecaca'}">${esc(c.estado_pago)}</span></div>
      <p class="info" style="margin:6px 0 2px">${fecha(c.fecha)} · ${c.tipo === 'reserva' ? 'Reserva de cartones' : c.modalidad === 'tabla_llena' ? `Tabla Llena (${esc(c.premio)})` : `Partida #${c.partida}`}</p>
      <p style="margin:2px 0">Cartones: <b>${c.cartones.join(', ')}</b> (${c.cantidad})</p>
      <p style="margin:2px 0">Valor: <b>${COP(c.total)}</b> · ${esc(c.estado_compra)}</p><button class="chip" data-comp="${c.id}" style="margin-top:6px">Ver detalle</button></div>`).join('')
      : '<div class="tarjeta">Todavía no tienes compras.</div>'}`);
  }
  // ---------- ESTADÍSTICAS ----------
  async function pintarEstadisticas() {
    cerrarBarra();
    const s = await api('/api/jugador/estadisticas');
    const cls = { 'PÉRDIDA': 'perdida', 'GANANCIA': 'ganancia', 'RECUPERACIÓN': 'recup', 'SIN MOVIMIENTOS': 'nada' }[s.estado];
    marco(`<h2>Estadísticas</h2>
      <div class="neto ${cls}">${esc(s.estado)}<b>${s.estado === 'SIN MOVIMIENTOS' ? '' : (s.neto > 0 ? '+' : '') + COP(s.neto)}</b><small>Resultado neto</small></div>
      <div class="cifras"><div class="cifra"><small>Capital inicial declarado</small><b>${s.capital_declarado === null ? '—' : COP(s.capital_declarado)}</b></div>
        <div class="cifra"><small>Saldo actual estimado</small><b>${s.saldo_estimado === null ? '—' : COP(s.saldo_estimado)}</b></div>
        <div class="cifra"><small>Total gastado</small><b>${COP(s.gastado)}</b></div><div class="cifra"><small>Total ganado (pagado)</small><b>${COP(s.ganado)}</b></div></div>
      ${s.premios_por_cobrar ? `<div class="premio">Tienes <b>${COP(s.premios_por_cobrar)}</b> en premios pendientes de entrega. No cuentan como ganancia hasta que te los entreguen.</div>` : ''}
      <button class="btn gris" id="capital">${s.capital_declarado === null ? 'Declarar con cuánto juego' : 'Cambiar capital declarado'}</button>
      <p class="info" style="margin-top:8px">El capital es solo una referencia personal: no es dinero entregado al administrador.</p>
      <h2>Historial por partida</h2>${s.partidas.length ? `<div class="tarjeta" style="overflow-x:auto"><table class="t"><tr><th>Partida</th><th>Cartones</th><th>Gastado</th><th>Ganado</th></tr>
        ${s.partidas.map((p) => `<tr><td>#${p.numero}</td><td>${p.cartones}</td><td>${COP(p.gastado)}</td><td>${COP(p.ganado)}${p.pendiente ? `<br><small>(+${COP(p.pendiente)} por cobrar)</small>` : ''}</td></tr>`).join('')}</table></div>` : '<div class="tarjeta">Aún no tienes partidas con pago confirmado.</div>'}`);
  }

  function pintar() {
    if (!yo) return;
    const r = ruta();
    if (r === 'inicio') pintarInicio(); else if (r === 'configuracion') pintarConfiguracion(); else if (r === 'elegir') pintarElegir();
    else if (r === 'reservar') pintarReservar().catch((e) => aviso(e.message, 'mal'));
    else if (r === 'comprobantes') pintarComprobantes().catch((e) => aviso(e.message, 'mal'));
    else pintarEstadisticas().catch((e) => aviso(e.message, 'mal'));
  }
  addEventListener('hashchange', () => { $('#menu') && ($('#menu').hidden = true); pintar(); window.scrollTo(0, 0); });

  let timerCuenta = null;
  function arrancarCuenta() {
    clearInterval(timerCuenta);
    if (!yo.pendiente) return;
    const fin = Date.now() + Math.max(0, yo.pendiente.segundos_restantes) * 1000;
    const poner = () => {
      const s = Math.max(0, Math.round((fin - Date.now()) / 1000)), el = $('#cuenta');
      if (el) el.textContent = String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
      if (s <= 0) { clearInterval(timerCuenta); setTimeout(recargar, 1500); }
    };
    poner(); timerCuenta = setInterval(poner, 1000);
  }

  // ---------- Eventos ----------
  document.addEventListener('click', async (e) => {
    const t = e.target.closest('button'); if (!t) return;
    try {
      if (t.dataset.cerrar !== undefined) return cerrarModal();
      if (t.dataset.ir) { location.hash = '#' + t.dataset.ir; return; }
      if (t.dataset.pagarmenu !== undefined) { $('#menu').hidden = true; return accionPagar(); }
      if (t.dataset.n) return tocarCarton(Number(t.dataset.n));
      if (t.dataset.ver) return verCarton(Number(t.dataset.ver));
      if (t.dataset.modoel) { modoElegir = t.dataset.modoel; sel.clear(); selElim.clear(); cambiarDe = null; return pintarElegir(); }
      if (t.dataset.mod) { modalidad = t.dataset.mod; sel.clear(); return pintarElegir(); }
      if (t.dataset.selres) { const n = Number(t.dataset.selres); selRes.has(n) ? selRes.delete(n) : selRes.add(n); return dibujarReservar(); }
      if (t.dataset.pagarcol !== undefined) return accionPagar();
      if (t.dataset.elimcol !== undefined) return accionQuitar();
      if (t.dataset.vista) { vistaN = Number(t.dataset.vista); guardar('bingo_vista', vistaN); pag = Math.floor(pag / vistaN) * vistaN; return ruta() === 'configuracion' ? pintarConfiguracion() : pintarInicio(); }
      if (t.dataset.pag) { const tot = listaInicio().length; pag = Math.max(0, Math.min(tot - 1, pag + Number(t.dataset.pag) * vistaN)); return pintarInicio(); }
      if (t.dataset.visto) { await api('/api/jugador/aviso/visto', 'POST', { id: Number(t.dataset.visto) }).catch(() => {}); return recargar(); }
      if (t.dataset.modo) { await api('/api/jugador/modo', 'POST', { modo: t.dataset.modo }); return recargar(); }
      if (t.dataset.marca) { // marca o desmarca al instante; el servidor guarda las marcas
        const [c, n] = t.dataset.marca.split(',').map(Number), cart = yo.juego.cartones.find((x) => x.numero === c), celda = t.closest('.ce');
        const antes = cart.marcas.slice(), marcar = !antes.includes(n);
        cart.marcas = marcar ? [...antes, n] : antes.filter((x) => x !== n); celda.classList.toggle('man', marcar);
        try { const r = await api('/api/jugador/marcar', 'POST', { carton: c, numero: n, marcado: marcar }); cart.marcas = r.marcas; }
        catch (er) { cart.marcas = antes; celda.classList.toggle('man', !marcar); aviso(er.message, 'mal'); }
        return;
      }
      if (t.dataset.reclamar) {
        const c = listaInicio().slice(pag, pag + vistaN).find((x) => x.jugable);
        if (!c) return aviso('No hay un cartón habilitado a la vista.', 'mal');
        t.disabled = true;
        const r = await api('/api/jugador/reclamar', 'POST', { carton: c.numero, tipo: t.dataset.reclamar });
        aviso(`${r.mensaje} (cartón ${c.numero})`, r.ok ? '' : 'mal'); await recargar(); return;
      }
      if (t.dataset.cerrarcomp !== undefined) { compOcultos = true; return pintar(); }
      if (t.dataset.vercomp !== undefined) { compOcultos = false; return pintar(); }
      if (t.dataset.comp) {
        const c = await api('/api/jugador/comprobante/' + t.dataset.comp);
        const ET = { confirmado: 'Confirmado', pendiente: 'Pendiente', rechazado: 'Rechazado', vencido: 'Vencido', cancelado: 'Cancelado' };
        abrirModal(`<h2>Comprobante ${esc(c.comprobante)}</h2><div class="dato"><span>Jugador</span><b>${esc(c.jugador)}</b></div>
          <div class="dato"><span>Concepto</span><b>${c.tipo === 'reserva' ? 'Reserva de cartones' : `Partida #${c.partida}${c.modalidad === 'tabla_llena' ? ' · Tabla Llena' : ''}`}</b></div><div class="dato"><span>Cartones</span><b>${c.cartones.join(', ')}</b></div>
          <div class="dato"><span>Cantidad</span><b>${c.cantidad}</b></div><div class="dato"><span>Valor por cartón</span><b>${COP(c.precio_unitario)}</b></div>
          <div class="dato"><span>Total</span><b>${COP(c.total)}</b></div><div class="dato"><span>Estado del pago</span><b>${ET[c.estado]}</b></div>
          <div class="dato"><span>Fecha</span><b>${fecha(c.fecha)}</b></div><div class="fila"><button class="btn gris" data-cerrar>Cerrar</button></div>`);
        return;
      }
      if (t.id === 'capital') {
        abrirModal(`<h2>¿Con cuánto dinero vas a jugar?</h2><label class="capital">Capital declarado (opcional)<input id="cap" inputmode="numeric" placeholder="$ 20.000" autocomplete="off"></label>
          <div class="fila"><button class="btn verde" id="gcap">Guardar</button><button class="btn gris" data-cerrar>Cancelar</button></div>`);
        $('#cap').addEventListener('input', (ev) => formatearDinero(ev.target));
        $('#gcap').onclick = async () => { try { await api('/api/jugador/capital', 'POST', { capital: $('#cap').value }); cerrarModal(); pintar(); } catch (er) { aviso(er.message, 'mal'); } };
        return;
      }
      if (t.id === 'cancelar') {
        if (!confirm('¿Cancelar tu solicitud? Se liberará lo que habías pedido.')) return;
        await api('/api/jugador/compra/cancelar', 'POST'); aviso('Solicitud cancelada.'); return recargar();
      }
      if (t.id === 'salir') {
        await api('/api/jugador/salir', 'POST'); epoca++; yo = null; sel.clear(); socket?.disconnect(); socket = null;
        location.hash = ''; pintarRegistro('Cerraste sesión. Tus cartones y comprobantes siguen guardados: vuelve a entrar con tu nombre, tu apellido y tu código.', true);
      }
      if (t.id === 'eliminar') {
        $('#menu').hidden = true;
        abrirModal(`<h2>¿Eliminar tu cuenta?</h2><p style="text-align:center">Tu cuenta se eliminará y podrás registrarte de nuevo desde cero. Tus pagos y premios anteriores se conservan para la administración.</p>
          <div class="fila"><button class="btn rojo" id="si-eliminar">Sí, eliminar mi cuenta</button><button class="btn gris" data-cerrar>No, volver</button></div>`);
        return;
      }
      if (t.id === 'si-eliminar') {
        try { await api('/api/jugador/eliminar-cuenta', 'POST', { confirmar: true }); } catch (er) { cerrarModal(); return aviso(er.message, 'mal'); }
        cerrarModal(); epoca++; yo = null; sel.clear(); socket?.disconnect(); socket = null; location.hash = '';
        pintarRegistro('Tu cuenta fue eliminada. Puedes registrarte de nuevo cuando quieras.');
      }
    } catch (er) { aviso(er.message, 'mal'); if (t.dataset.reclamar) recargar(); }
  });

  // ---------- Datos y tiempo real ----------
  async function recargar() {
    if (cargando) return (recargar.otra = true);
    cargando = true;
    const mia = epoca;
    try {
      const [y, c] = await Promise.all([api('/api/jugador/yo'), api('/api/jugador/cartones')]);
      if (mia !== epoca) { cargando = false; return; }
      const habiaPendiente = !!yo?.pendiente;
      yo = y; cartones = c;
      if (ultimoAnuncio === null) ultimoAnuncio = y.juego.anuncio.id;
      if (habiaPendiente && !y.pendiente && y.aviso && y.aviso.tipo === 'confirmado') { // el aviso de pago confirmado sale como mensaje corto, no como recuadro en el inicio
        aviso(y.aviso.pago_tipo === 'reserva' ? '¡Reserva confirmada! Tus cartones quedaron reservados.' : '¡Pago confirmado! Tus cartones ya están habilitados.');
        api('/api/jugador/aviso/visto', 'POST', { id: y.aviso.id }).catch(() => {}); y.aviso = null;
      }
      for (const n of [...sel]) { const k = cartones.find((x) => x.numero === n); if (!k || k.estado !== 'disponible') { sel.delete(n); aviso(`El cartón ${n} ya no está disponible.`, 'mal'); } }
      pintar();
    } catch (e) {
      if (mia === epoca && e.status === 401) { yo = null; pintarRegistro(); }
      else if (mia === epoca && e.status === 403 && e.datos?.bloqueado) { yo = null; socket?.disconnect(); socket = null; pintarBloqueado(e.message); }
    }
    cargando = false;
    if (recargar.otra) { recargar.otra = false; recargar(); }
  }
  function alEstadoJuego(e) {
    if (!yo) return;
    const j = yo.juego;
    if (!e.partida || e.partida.numero !== j.partida.numero || e.partida.estado !== j.partida.estado) recargar();
    else { j.bolas = e.bolas; j.ultima = e.ultima; if (ruta() === 'inicio') pintarInicio(); }
    if (e.anuncio && e.anuncio.id !== ultimoAnuncio) {
      if (ultimoAnuncio !== null && ['terna', 'bingo', 'cancelada', 'ganga'].includes(e.anuncio.tipo)) aviso(e.anuncio.texto);
      ultimoAnuncio = e.anuncio.id;
    }
  }
  function conectar() {
    if (socket) socket.disconnect();
    socket = io({ auth: { rol: 'jugador' } });
    let t = null;
    const pronto = () => { clearTimeout(t); t = setTimeout(recargar, 150); };
    socket.on('connect', () => { sinConexion = false; pronto(); });
    socket.on('disconnect', () => { sinConexion = true; $('#wifi')?.classList.remove('on'); });
    socket.on('cartones-actualizados', pronto);
    socket.on('mi-estado', pronto);
    socket.on('estado-juego', alEstadoJuego);
  }
  // Respaldo: si el tiempo real falla, se consulta cada pocos segundos.
  setInterval(() => { if (yo && (yo.pendiente || sinConexion)) recargar(); }, 4000);

  async function arrancar() {
    await recargar();
    if (yo) conectar(); else if (!$('#f')) pintarRegistro();
  }
  arrancar();
})();

