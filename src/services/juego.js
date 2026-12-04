// Motor del bingo: cerrar compras, iniciar, sorteo, validación de terna/bingo, premios, cancelar/repetir y Tabla Llena.
// Todo se decide en el servidor. Los clientes solo ven el resultado.
const crypto = require('crypto');
const db = require('../database');
const cfg = require('./config');
const eco = require('./economia');
const PT = require('./patrones');
const P = require('./partidas');
const caja = require('./caja');
const compras = require('./compras');
const { ErrorHttp } = require('../utils/errores');
const audit = require('./auditoria');
const col = require('./coleccion');

let io = null, timer = null, finTimer = null;
let anuncio = { id: 0, tipo: 'bienvenida', texto: '¡Bienvenidos al Bingo!' };

const bolasDe = (pid) => db.prepare('SELECT numero FROM bolas WHERE partida_id = ? ORDER BY orden').all(pid).map((r) => r.numero);
const mapaOrden = (bolas) => new Map(bolas.map((n, i) => [n, i + 1]));
const NOMBRE = "TRIM(j.nombre || ' ' || COALESCE(j.apellido, ''))";
const ganadoresDe = (pid) => db.prepare(`SELECT g.id, g.tipo, g.carton_numero AS carton, g.premio, g.estado_pago, g.validado_en, g.origen, g.bola_orden, ${NOMBRE} AS nombre
  FROM ganadores g JOIN jugadores j ON j.id = g.jugador_id WHERE g.partida_id = ? ORDER BY g.id`).all(pid);

function setAnuncio(tipo, texto) { anuncio = { id: anuncio.id + 1, tipo, texto }; }
function lista(nombres) { return nombres.length < 2 ? nombres.join('') : nombres.slice(0, -1).join(', ') + ' y ' + nombres.at(-1); }
const esGanga = (p) => p.modalidad === 'tabla_llena';
function textoGanadores(tipo, g, p) {
  const nombres = [...new Set(g.map((x) => x.nombre))], verbo = nombres.length > 1 ? 'han' : 'ha';
  if (p && esGanga(p)) return `¡Atención! ${lista(nombres)} ${verbo} conseguido TABLA LLENA y se lleva ${p.premio_nombre}.`;
  const cab = g.length > 1 && tipo === 'bingo' ? `¡Tenemos ${g.length} ganadores de bingo! ` : '';
  return `${cab}¡Atención! ${lista(nombres)} ${verbo} conseguido ${tipo.toUpperCase()}.`;
}
const fraseGanga = (nombre, valor) => `¡Atención, jugadores! Prepárense para jugar Tabla Llena. El primer jugador que complete su cartón con todos los números se llevará ${nombre}${Number(valor) > 0 ? `, por un valor de ${Number(valor).toLocaleString('es-CO')} pesos` : ''}.`;
const FRASE_GANGA_FIN = 'Atención, jugadores. La modalidad de tabla llena ha sido desactivada.';
// Las cinco modalidades de bingo están siempre activas (Tabla Llena solo vale con el cartón completo). La terna: 3 números de una fila, columna o diagonal.
const gruposDe = (p, tipo) => (tipo === 'terna' ? PT.TERNAS : esGanga(p) ? PT.PATRONES.completo : PT.BINGO_TODOS);
const logGanga = (pid, evento, detalle, por) => db.prepare('INSERT INTO premios_especiales_log (partida_id, evento, detalle, creado_por) VALUES (?, ?, ?, ?)').run(pid, evento, detalle || null, por || null);

// ---------- Estado que ven la pantalla y los jugadores ----------
function estadoPublico() {
  const c = cfg.obtenerTodo(), p = P.paraMostrar(), bolas = p ? bolasDe(p.id) : [];
  const gAb = P.abierta('tabla_llena');
  const eco_ = p && p.fondo_premios != null ? { recaudado: p.recaudado, garita: p.garita, fondo_premios: p.fondo_premios, fondo_terna: p.fondo_terna, fondo_bingo: p.fondo_bingo } : null;
  return {
    estilo: c.estilo_pantalla, config: cfg.configPublica(),
    partida: p ? { numero: p.numero, estado: p.estado, etiqueta: P.ETIQUETAS[p.estado], modalidad: p.modalidad, premio: p.premio_nombre || null, repetida: !!p.repite_de } : null,
    patron: p && esGanga(p) ? 'Tabla llena (cartón completo)' : cfg.ETIQUETA_BINGO,
    bolas, ultima: bolas.length ? bolas[bolas.length - 1] : null,
    ganga: { abierta: !!gAb, nombre: gAb?.premio_nombre || (p && esGanga(p) ? p.premio_nombre : null) },
    anuncio, ganadores: p ? ganadoresDe(p.id) : [], economia: eco_, generado_en: new Date().toISOString(),
  };
}
function emitir() {
  if (!io) return;
  io.emit('estado-juego', estadoPublico());
  io.to('admins').emit('estadisticas');
}
const refrescarTodos = () => { io?.emit('cartones-actualizados'); emitir(); };

// ---------- Economía ----------
function economiaDe(p) {
  const rec = db.prepare("SELECT COALESCE(SUM(total), 0) t FROM pagos WHERE partida_id = ? AND estado = 'confirmado'").get(p.id).t;
  if (esGanga(p)) { const gar = Math.min(p.garita_fija || 0, rec); return { recaudado: rec, garita: gar, fondo_premios: rec - gar, fondo_terna: 0, fondo_bingo: 0 }; } // garita = parte de la casa; el resto es lo recaudado para el premio
  return eco.calcular(rec, { garita_fija: p.garita_fija ?? 0, garita_pct: p.garita_pct ?? 0, pct_terna: p.pct_terna ?? 40 });
}
// Previsión (para mostrar al administrador): usa las reglas guardadas al cerrar compras, o la configuración actual.
function proyeccion(p) {
  if (p.fondo_premios != null) return { recaudado: p.recaudado, garita: p.garita, fondo_premios: p.fondo_premios, fondo_terna: p.fondo_terna, fondo_bingo: p.fondo_bingo, pct_terna: p.pct_terna, pct_bingo: p.pct_bingo };
  const c = cfg.obtenerTodo(), cong = p.pct_terna != null;
  const e = economiaDe({ ...p, garita_fija: cong ? p.garita_fija : Number(c.garita_fija), garita_pct: cong ? p.garita_pct : Number(c.garita_pct), pct_terna: cong ? p.pct_terna : Number(c.pct_terna) });
  return { ...e, pct_terna: cong ? p.pct_terna : Number(c.pct_terna), pct_bingo: cong ? p.pct_bingo : Number(c.pct_bingo) };
}

// ---------- Cerrar compras (no inicia la partida ni cierra la caja) ----------
function cerrarComprasInterno(pid, admin) {
  return db.transaction(() => {
    const p = P.porId(pid);
    if (!p || p.estado !== 'abierta') throw new ErrorHttp('Esta partida ya no está recibiendo compras.', 409);
    const n = db.prepare('SELECT COUNT(*) n FROM partida_cartones WHERE partida_id = ?').get(p.id).n;
    if (!n) throw new ErrorHttp('Todavía no hay cartones reservados ni comprados para esta partida.', 409);
    const c = cfg.obtenerTodo();
    if (!esGanga(p)) {
      db.prepare("UPDATE partidas SET estado = 'apuestas_cerradas', patron = ?, precio_carton = ?, garita_fija = ?, garita_pct = ?, pct_terna = ?, pct_bingo = ?, cerrada_en = datetime('now'), cerrada_por = ? WHERE id = ?")
        .run('todas', Number(c.precio_carton), Number(c.garita_fija), Number(c.garita_pct), Number(c.pct_terna), Number(c.pct_bingo), admin, p.id); // reglas guardadas para esta partida
      P.abierta('normal'); // las compras nuevas ya van a la siguiente
    } else {
      db.prepare("UPDATE partidas SET estado = 'apuestas_cerradas', cerrada_en = datetime('now'), cerrada_por = ? WHERE id = ?").run(admin, p.id);
    }
    return P.porId(p.id);
  })();
}
function cerrarCompras(admin, pid) {
  const p = cerrarComprasInterno(pid || P.abierta('normal').id, admin);
  audit.registrar(admin, 'cerrar_compras', `partida ${p.numero}`);
  setAnuncio('compras', `Compras cerradas para la partida ${p.numero}.`);
  refrescarTodos();
  return p;
}

// ---------- Control de la partida ----------
function programar(ms) { clearTimeout(timer); timer = setTimeout(tick, ms); }
function velocidadMs() { return Math.round(Number(cfg.obtenerTodo().velocidad_segundos) * 1000); }

// Iniciar: si las compras todavía estaban abiertas, las cierra primero. Exige que no queden pagos pendientes.
function iniciar(admin, pid) {
  let p = pid ? P.porId(pid) : (P.cerrada() || P.abierta('normal'));
  if (!p) throw new ErrorHttp('Partida no encontrada.', 404);
  if (P.enCurso() && ['abierta', 'apuestas_cerradas'].includes(p.estado)) throw new ErrorHttp('Ya hay una partida en curso. Espera a que termine.', 409); // antes de tocar nada
  if (p.estado === 'abierta') p = cerrarComprasInterno(p.id, admin);
  if (p.estado !== 'apuestas_cerradas') throw new ErrorHttp('Esta partida ya empezó o ya terminó.', 409);
  if (P.enCurso()) throw new ErrorHttp('Ya hay una partida en curso. Espera a que termine.', 409);
  const pend = db.prepare("SELECT COUNT(*) n FROM pagos WHERE partida_id = ? AND estado = 'pendiente'").get(p.id).n;
  if (pend) throw new ErrorHttp(`Hay ${pend} pago(s) pendiente(s) de esta partida. Confírmalos o recházalos antes de iniciar.`, 409);
  const conf = db.prepare("SELECT COUNT(*) n, COUNT(DISTINCT jugador_id) j FROM partida_cartones WHERE partida_id = ? AND estado = 'confirmado'").get(p.id);
  if (!conf.n) throw new ErrorHttp('No hay cartones con pago confirmado para esta partida.', 409);
  db.transaction(() => {
    if (p.fondo_premios == null) { // la recaudación final se calcula al iniciar, con las reglas guardadas al cerrar compras
      const e = economiaDe(p);
      db.prepare('UPDATE partidas SET recaudado = ?, garita = ?, fondo_premios = ?, fondo_terna = ?, fondo_bingo = ? WHERE id = ?').run(e.recaudado, e.garita, e.fondo_premios, e.fondo_terna, e.fondo_bingo, p.id);
    }
    db.prepare("UPDATE partidas SET estado = 'en_juego', iniciada_en = datetime('now'), iniciada_por = ?, cartones_jugando = ?, jugadores_jugando = ? WHERE id = ?").run(admin, conf.n, conf.j, p.id);
  })();
  const q = P.porId(p.id);
  audit.registrar(admin, 'iniciar_partida', `partida ${q.numero} · recaudado $${q.recaudado} · fondo premios $${q.fondo_premios}`);
  setAnuncio('inicio', esGanga(q) ? `¡Comienza Tabla Llena! El primer jugador que complete su cartón se lleva ${q.premio_nombre}.` : `¡Comienza la partida ${q.numero}!`);
  programar(3000);
  refrescarTodos();
  return q;
}
function pausar(admin) {
  const p = P.enCurso();
  if (!p || p.estado !== 'en_juego') throw new ErrorHttp('No hay un sorteo en marcha para pausar.', 409);
  clearTimeout(timer); timer = null;
  db.prepare("UPDATE partidas SET estado = 'pausada' WHERE id = ?").run(p.id);
  audit.registrar(admin, 'pausar_partida', `partida ${p.numero}`);
  setAnuncio('pausa', 'Sorteo en pausa.');
  emitir();
}
function reanudar(admin) {
  const p = P.enCurso();
  if (!p || p.estado !== 'pausada') throw new ErrorHttp('No hay una partida pausada.', 409);
  db.prepare("UPDATE partidas SET estado = 'en_juego' WHERE id = ?").run(p.id);
  audit.registrar(admin, 'reanudar_partida', `partida ${p.numero}`);
  setAnuncio('reanuda', 'El sorteo continúa.');
  programar(1500);
  emitir();
}
function terminar(admin) {
  const p = P.enCurso();
  if (!p || p.estado === 'en_juego') throw new ErrorHttp('Pausa el sorteo antes de terminar la partida.', 409);
  audit.registrar(admin, 'terminar_partida', `partida ${p.numero}`);
  finalizar(p.id);
}
function finalizar(pid) {
  clearTimeout(timer); clearTimeout(finTimer); timer = finTimer = null;
  const r = db.prepare("UPDATE partidas SET estado = 'finalizada', finalizada_en = datetime('now') WHERE id = ? AND estado IN ('en_juego','pausada','bingo')").run(pid);
  if (r.changes !== 1) return;
  db.prepare('DELETE FROM marcas WHERE partida_id = ?').run(pid); // se limpian las marcas; los cartones siguen intactos en la colección
  const p = P.porId(pid), g = ganadoresDe(pid).filter((x) => x.tipo === 'bingo'), nombres = lista([...new Set(g.map((x) => x.nombre))]);
  if (esGanga(p)) logGanga(pid, g.length ? 'ganador' : 'sin_ganador', g.length ? `${nombres} · cartón(es) ${g.map((x) => x.carton).join(', ')}` : 'terminó sin ganador', null);
  setAnuncio('fin', esGanga(p) ? (g.length ? `Fin de Tabla Llena. Ganador: ${nombres}. Se lleva ${p.premio_nombre}.` : 'Fin de Tabla Llena.')
    : g.length ? `Fin de la partida ${p.numero}. Ganador(es) de bingo: ${nombres}. Acérquense a la ventanilla a reclamar su dinero.` : `Fin de la partida ${p.numero}.`);
  P.abierta('normal');
  refrescarTodos();
}

// ---------- Cancelar: reembolsar el dinero o repetir sin cobrar de nuevo ----------
const ESTADOS_CANCELABLES = ['abierta', 'apuestas_cerradas', 'en_juego', 'pausada'];
function premiosPagados(pid) { return db.prepare("SELECT COUNT(*) n FROM ganadores WHERE partida_id = ? AND estado_pago = 'pagado' AND premio > 0").get(pid).n; }
// Lista de lo que se devolvería: por jugador, solo los pagos CONFIRMADOS de esa partida (nunca de otras).
function reembolsoVista(pid) {
  const p = P.porId(pid); if (!p) throw new ErrorHttp('Partida no encontrada.', 404);
  const filas = db.prepare(`SELECT p.id, p.jugador_id, p.total, ${NOMBRE} AS nombre, j.id AS jid,
      (SELECT 1 FROM devoluciones dv WHERE dv.pago_id = p.id) AS ya FROM pagos p JOIN jugadores j ON j.id = p.jugador_id WHERE p.partida_id = ? AND p.estado = 'confirmado' ORDER BY j.id, p.id`).all(pid);
  const por = new Map();
  for (const f of filas) {
    const x = por.get(f.jugador_id) || { jugador_id: f.jugador_id, nombre: f.nombre, codigo: 'J-' + String(f.jid).padStart(4, '0'), cartones: [], pagado: 0, devolver: 0 };
    x.cartones.push(...db.prepare('SELECT carton_numero n FROM pago_cartones WHERE pago_id = ? ORDER BY carton_numero').all(f.id).map((c) => c.n));
    x.pagado += f.total; if (!f.ya) x.devolver += f.total;
    por.set(f.jugador_id, x);
  }
  const jugadores = [...por.values()].map((x) => ({ ...x, cartones: x.cartones.sort((a, b) => a - b) }));
  return { partida: p.numero, estado: p.estado, jugadores, total_pagado: jugadores.reduce((s, x) => s + x.pagado, 0), total_devolver: jugadores.reduce((s, x) => s + x.devolver, 0) };
}
function cancelar(admin, pid, opcion) {
  if (!['reembolso', 'repetir'].includes(opcion)) throw new ErrorHttp('Elige una opción: reembolsar el dinero o repetir la partida.');
  const p0 = P.porId(pid); if (!p0) throw new ErrorHttp('Partida no encontrada.', 404);
  if (!ESTADOS_CANCELABLES.includes(p0.estado)) throw new ErrorHttp(p0.estado === 'bingo' ? 'Ya hay bingo: espera a que termine el tiempo de reclamaciones.' : 'Esta partida ya terminó o fue cancelada.', 409);
  if (premiosPagados(pid)) throw new ErrorHttp('En esta partida ya se entregaron premios: no se puede cancelar.', 409);
  if (opcion === 'repetir' && p0.estado === 'abierta') throw new ErrorHttp('Esta partida todavía no empezó: ciérrala o inícialo normalmente. Repetir es para partidas con compras cerradas.', 409);
  clearTimeout(timer); clearTimeout(finTimer); timer = finTimer = null;
  let nueva = null, devuelto = 0;
  db.transaction(() => {
    for (const x of db.prepare("SELECT id FROM pagos WHERE partida_id = ? AND estado = 'pendiente'").all(pid)) compras.cerrarPendiente(x.id, 'rechazado', admin); // lo que no se pagó se libera
    if (opcion === 'reembolso') {
      for (const f of db.prepare("SELECT id, jugador_id, total FROM pagos WHERE partida_id = ? AND estado = 'confirmado' AND id NOT IN (SELECT pago_id FROM devoluciones)").all(pid)) {
        db.prepare("INSERT INTO devoluciones (partida_id, jugador_id, pago_id, monto, creado_por, estado) VALUES (?, ?, ?, ?, ?, 'pendiente')").run(pid, f.jugador_id, f.id, f.total, admin);
        devuelto += f.total;
      }
    } else {
      const c = cfg.obtenerTodo(), e = p0.fondo_premios != null ? { recaudado: p0.recaudado, garita: p0.garita, fondo_premios: p0.fondo_premios, fondo_terna: p0.fondo_terna, fondo_bingo: p0.fondo_bingo } : economiaDe(p0);
      const conf = db.prepare("SELECT COUNT(*) n, COUNT(DISTINCT jugador_id) j FROM partida_cartones WHERE partida_id = ? AND estado = 'confirmado'").get(pid);
      if (!conf.n) throw new ErrorHttp('No hay cartones pagados para repetir.', 409);
      const numero = db.prepare('SELECT COALESCE(MAX(numero), 0) m FROM partidas').get().m + 1;
      const id = Number(db.prepare(`INSERT INTO partidas (numero, estado, modalidad, premio_nombre, patron, precio_carton, garita_fija, garita_pct, pct_terna, pct_bingo,
        recaudado, garita, fondo_premios, fondo_terna, fondo_bingo, cartones_jugando, jugadores_jugando, repite_de, cerrada_en, cerrada_por)
        VALUES (?, 'apuestas_cerradas', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), ?)`)
        .run(numero, p0.modalidad, p0.premio_nombre, p0.patron || c.patron_bingo, p0.precio_carton ?? Number(c.precio_carton), p0.garita_fija ?? Number(c.garita_fija), p0.garita_pct ?? Number(c.garita_pct),
          p0.pct_terna ?? Number(c.pct_terna), p0.pct_bingo ?? Number(c.pct_bingo), e.recaudado, e.garita, e.fondo_premios, e.fondo_terna, e.fondo_bingo, conf.n, conf.j, pid, admin).lastInsertRowid);
      // Mismos jugadores, mismos cartones y mismos pagos originales: nadie paga otra vez.
      db.prepare("INSERT INTO partida_cartones (partida_id, carton_numero, jugador_id, pago_id, estado) SELECT ?, carton_numero, jugador_id, pago_id, 'confirmado' FROM partida_cartones WHERE partida_id = ? AND estado = 'confirmado'").run(id, pid);
      db.prepare('INSERT INTO modos (partida_id, jugador_id, modo) SELECT ?, jugador_id, modo FROM modos WHERE partida_id = ?').run(id, pid);
      nueva = id;
    }
    db.prepare("UPDATE partidas SET estado = 'cancelada', cancelacion = ?, cancelada_en = datetime('now'), cancelada_por = ? WHERE id = ?").run(opcion === 'reembolso' ? 'reembolso' : 'repetida', admin, pid);
    db.prepare('DELETE FROM marcas WHERE partida_id = ?').run(pid); // marcas limpias; los cartones siguen en la colección de cada jugador
    if (!esGanga(p0)) P.abierta('normal');
  })();
  const q = P.porId(pid), n = nueva ? P.porId(nueva) : null;
  if (esGanga(p0)) logGanga(pid, 'cancelada', opcion, admin);
  audit.registrar(admin, 'cancelar_partida', `partida ${q.numero} · ${opcion === 'reembolso' ? `reembolso por registrar $${devuelto}` : `repetida como #${n.numero}`}`);
  setAnuncio('cancelada', opcion === 'reembolso' ? `La partida ${q.numero} fue cancelada. Se devolverá el dinero a los jugadores.` : `La partida ${q.numero} fue cancelada y se repetirá desde cero con los mismos cartones.`);
  refrescarTodos();
  return { partida: q, nueva: n, devuelto };
}

// ---------- Tabla Llena (Premio Ganga) ----------
function activarGanga(admin) {
  const c = cfg.obtenerTodo();
  if (c.ganga_activa === 'false') throw new ErrorHttp('Tabla Llena está desactivada en Ajustes. Actívala primero.', 409);
  const nombre = String(c.ganga_nombre || '').trim();
  if (!nombre) throw new ErrorHttp('Escribe el nombre del premio en Ajustes antes de activar Tabla Llena.', 409);
  if (db.prepare("SELECT 1 FROM partidas WHERE modalidad = 'tabla_llena' AND estado IN ('abierta','apuestas_cerradas','en_juego','pausada','bingo')").get()) throw new ErrorHttp('Ya hay una Tabla Llena activa.', 409);
  const numero = db.prepare('SELECT COALESCE(MAX(numero), 0) m FROM partidas').get().m + 1, valor = Number(c.ganga_valor) || 0, tipo = c.ganga_tipo === 'dinero' ? 'dinero' : 'objeto';
  const id = Number(db.prepare(`INSERT INTO partidas (numero, modalidad, premio_nombre, patron, precio_carton, garita_fija, premio_tipo, premio_valor, premio_descripcion, premio_condiciones)
    VALUES (?, 'tabla_llena', ?, 'completo', ?, ?, ?, ?, ?, ?)`).run(numero, nombre, Number(c.ganga_precio), Number(c.ganga_garita), tipo, valor, c.ganga_descripcion || null, c.ganga_condiciones || null).lastInsertRowid);
  logGanga(id, 'activada', `${nombre}${valor ? ' · valor $' + valor : ''} · cartón $${Number(c.ganga_precio)} · garita $${Number(c.ganga_garita)}`, admin);
  audit.registrar(admin, 'activar_tabla_llena', `partida ${numero} · premio: ${nombre}`);
  setAnuncio('ganga', fraseGanga(nombre, valor));
  refrescarTodos();
  return P.abierta('tabla_llena');
}
// Desactivar: solo mientras las compras siguen abiertas y nadie ha pagado. Si ya hay pagos confirmados, se usa Cancelar partida (con reembolso).
function desactivarGanga(admin) {
  const g = db.prepare("SELECT * FROM partidas WHERE modalidad = 'tabla_llena' AND estado IN ('abierta','apuestas_cerradas','en_juego','pausada','bingo') ORDER BY numero LIMIT 1").get();
  if (!g) throw new ErrorHttp('Tabla Llena no está activa en este momento.', 409);
  if (g.estado !== 'abierta') throw new ErrorHttp('Tabla Llena ya cerró compras o está en juego: usa Pausar o Cancelar partida.', 409);
  if (db.prepare("SELECT COUNT(*) n FROM pagos WHERE partida_id = ? AND estado = 'confirmado'").get(g.id).n) throw new ErrorHttp('Ya hay pagos confirmados de Tabla Llena: cancela la partida con reembolso para desactivarla.', 409);
  db.transaction(() => {
    for (const x of db.prepare("SELECT id FROM pagos WHERE partida_id = ? AND estado = 'pendiente'").all(g.id)) compras.cerrarPendiente(x.id, 'rechazado', admin);
    db.prepare("UPDATE partidas SET estado = 'cancelada', cancelacion = 'desactivada', cancelada_en = datetime('now'), cancelada_por = ? WHERE id = ?").run(admin, g.id);
    logGanga(g.id, 'desactivada', g.premio_nombre, admin);
  })();
  audit.registrar(admin, 'desactivar_tabla_llena', `partida ${g.numero}`);
  setAnuncio('ganga', FRASE_GANGA_FIN);
  refrescarTodos();
  return P.porId(g.id);
}

// ---------- Premios ----------
function repartirPremios(pid, tipo) {
  const p = P.porId(pid);
  if (esGanga(p)) { // Tabla Llena: si el premio es en dinero se reparte entre los ganadores; si es un objeto, no hay dinero
    if (p.premio_tipo !== 'dinero' || tipo !== 'bingo') return;
    const gg = db.prepare('SELECT id, estado_pago FROM ganadores WHERE partida_id = ? AND tipo = ? ORDER BY id').all(pid, tipo);
    if (gg.some((x) => x.estado_pago === 'pagado')) return;
    const rr = eco.repartir(p.premio_valor || 0, gg.length);
    for (const x of gg) db.prepare('UPDATE ganadores SET premio = ? WHERE id = ?').run(rr.cada, x.id);
    db.prepare('UPDATE partidas SET sobrante_bingo = ? WHERE id = ?').run(gg.length ? rr.sobrante : 0, pid);
    return;
  }
  const fondo = tipo === 'terna' ? p.fondo_terna : p.fondo_bingo;
  const g = db.prepare('SELECT id, estado_pago FROM ganadores WHERE partida_id = ? AND tipo = ? ORDER BY id').all(pid, tipo);
  if (g.some((x) => x.estado_pago === 'pagado')) return;
  const { cada, sobrante } = eco.repartir(fondo || 0, g.length);
  for (const x of g) db.prepare('UPDATE ganadores SET premio = ? WHERE id = ?').run(cada, x.id);
  db.prepare(`UPDATE partidas SET ${tipo === 'terna' ? 'sobrante_terna' : 'sobrante_bingo'} = ? WHERE id = ?`).run(g.length ? sobrante : 0, pid);
}
const hayPagados = (pid, tipo) => !!db.prepare("SELECT 1 FROM ganadores WHERE partida_id = ? AND tipo = ? AND estado_pago = 'pagado'").get(pid, tipo);

// ---------- Sorteo ----------
function cartonesEnJuego(pid, soloAuto) {
  const f = db.prepare(`SELECT pc.carton_numero n, pc.jugador_id, c.numeros, COALESCE(m.modo, 'automatico') modo
    FROM partida_cartones pc JOIN cartones c ON c.numero = pc.carton_numero
    LEFT JOIN modos m ON m.partida_id = pc.partida_id AND m.jugador_id = pc.jugador_id
    WHERE pc.partida_id = ? AND pc.estado = 'confirmado'`).all(pid).map((x) => ({ ...x, filas: JSON.parse(x.numeros) }));
  return soloAuto ? f.filter((x) => x.modo === 'automatico') : f;
}
// Busca ganadores en TODOS los cartones automáticos (nunca se detiene en el primero).
function detectar(p, tipo, orden) {
  const grupos = gruposDe(p, tipo);
  const ya = db.prepare('SELECT carton_numero, jugador_id, bola_orden FROM ganadores WHERE partida_id = ? AND tipo = ?').all(p.id, tipo);
  const premiada = ya.length ? Math.min(...ya.map((x) => x.bola_orden)) : null;
  const tienen = new Set(ya.map((x) => x.carton_numero));
  const jugadoresGanadores = new Set(ya.map((x) => x.jugador_id));
  const porJugador = new Map();
  for (const c of cartonesEnJuego(p.id, true)) {
    if (tienen.has(c.n) || jugadoresGanadores.has(c.jugador_id)) continue;
    const co = PT.ordenCompletado(c.filas, grupos, orden, null);
    if (co === null || (premiada !== null && co > premiada)) continue;
    const candidato = { carton: c.n, jugador: c.jugador_id, co };
    const anterior = porJugador.get(c.jugador_id);
    if (!anterior || co < anterior.co || (co === anterior.co && c.n < anterior.carton)) porJugador.set(c.jugador_id, candidato);
  }
  const nuevos = [...porJugador.values()];
  if (nuevos.length && !hayPagados(p.id, tipo)) {
    const ins = db.prepare("INSERT INTO ganadores (partida_id, tipo, carton_numero, jugador_id, bola_orden, origen) VALUES (?, ?, ?, ?, ?, 'automatico')");
    for (const n of nuevos) ins.run(p.id, tipo, n.carton, n.jugador, n.co);
    repartirPremios(p.id, tipo);
    return nuevos.map((n) => n.carton);
  }
  return [];
}
function tick() {
  timer = null;
  const p = db.prepare("SELECT * FROM partidas WHERE estado = 'en_juego' LIMIT 1").get();
  if (!p) return;
  let r;
  try { r = db.transaction(() => extraer(p))(); } catch (e) { console.error('Error en el sorteo:', e); programar(velocidadMs()); return; }
  const de = (cartones, tipo) => ganadoresDe(p.id).filter((g) => cartones.includes(g.carton) && g.tipo === tipo);
  const gT = r.ternas.length ? de(r.ternas, 'terna') : [], gB = r.bingos.length ? de(r.bingos, 'bingo') : [], partes = [];
  if (gT.length) partes.push(textoGanadores('terna', gT, p));
  if (gB.length) partes.push(textoGanadores('bingo', gB, p));
  if (partes.length) { setAnuncio(gB.length ? 'bingo' : 'terna', partes.join(' ')); io?.to('admins').emit('validacion', { texto: partes.map((x) => x.replace('¡Atención! ', 'Validación exitosa. ')).join(' ') }); }
  if (gB.length) iniciarGracia(p.id);
  else if (r.fin) finalizar(p.id);
  else programar(gT.length ? Math.max(velocidadMs(), Number(cfg.obtenerTodo().pausa_terna_segundos) * 1000) : velocidadMs());
  emitir();
}
function extraer(p) {
  const usados = bolasDe(p.id);
  const libres = []; for (let n = 1; n <= 75; n++) if (!usados.includes(n)) libres.push(n);
  if (!libres.length) return { fin: true, ternas: [], bingos: [] };
  const numero = libres[crypto.randomInt(libres.length)], ord = usados.length + 1;
  db.prepare('INSERT INTO bolas (partida_id, orden, numero) VALUES (?, ?, ?)').run(p.id, ord, numero);
  const orden = mapaOrden([...usados, numero]);
  const ternas = esGanga(p) ? [] : detectar(p, 'terna', orden), bingos = detectar(p, 'bingo', orden); // Tabla Llena no tiene terna
  if (bingos.length) db.prepare("UPDATE partidas SET estado = 'bingo' WHERE id = ?").run(p.id);
  return { fin: libres.length === 1 && !bingos.length, ternas, bingos };
}
// Tras el primer bingo la máquina se detiene; durante unos segundos aún se aceptan reclamaciones de la misma bola.
function iniciarGracia(pid) {
  clearTimeout(timer); timer = null; clearTimeout(finTimer);
  finTimer = setTimeout(() => finalizar(pid), Number(cfg.obtenerTodo().gracia_bingo_segundos) * 1000);
}

// ---------- Modo del jugador, marcas y reclamaciones ----------
const tieneCartones = (pid, jid, estado) => !!db.prepare(`SELECT 1 FROM partida_cartones WHERE partida_id = ? AND jugador_id = ? ${estado ? "AND estado = 'confirmado'" : ''}`).get(pid, jid);
// Partida que ve el jugador en su INICIO: la activa donde tiene cartones; si no, la próxima donde tiene cartones; si no, la que esté en curso.
// Los cartones de partidas ya terminadas NUNCA se muestran como cartones de una partida nueva.
function partidaDelJugador(jugadorId) {
  const act = db.prepare(`SELECT * FROM partidas WHERE estado IN ('en_juego','pausada','bingo','apuestas_cerradas') ORDER BY CASE estado WHEN 'apuestas_cerradas' THEN 1 ELSE 0 END, numero`).all();
  const mia = jugadorId && act.find((p) => tieneCartones(p.id, jugadorId, true));
  if (mia) return mia;
  for (const mod of ['normal', 'tabla_llena']) { const a = P.abierta(mod); if (a && jugadorId && tieneCartones(a.id, jugadorId, true)) return a; }
  return act[0] || P.abierta('normal') || P.ultimaTerminada();
}
function cambiarModo(jugadorId, modo) {
  if (!['automatico', 'manual'].includes(modo)) throw new ErrorHttp('Modo no válido.');
  const p = partidaDelJugador(jugadorId);
  if (!['abierta', 'apuestas_cerradas'].includes(p.estado)) throw new ErrorHttp('El modo solo se puede cambiar antes de que empiece la partida.', 409);
  db.prepare('INSERT INTO modos (partida_id, jugador_id, modo) VALUES (?, ?, ?) ON CONFLICT(partida_id, jugador_id) DO UPDATE SET modo = excluded.modo').run(p.id, jugadorId, modo);
  return modo;
}
function carton(jugadorId, pid, n) {
  const c = db.prepare(`SELECT c.numeros FROM partida_cartones pc JOIN cartones c ON c.numero = pc.carton_numero
    WHERE pc.partida_id = ? AND pc.carton_numero = ? AND pc.jugador_id = ? AND pc.estado = 'confirmado'`).get(pid, n, jugadorId);
  if (!c) throw new ErrorHttp('Ese cartón no está habilitado para ti en esta partida.', 403);
  return JSON.parse(c.numeros);
}
const marcasDe = (pid, n) => db.prepare('SELECT numero FROM marcas WHERE partida_id = ? AND carton_numero = ?').all(pid, n).map((x) => x.numero);
function marcar(jugadorId, n, numero, marcado) {
  const p = partidaDelJugador(jugadorId);
  if (!['en_juego', 'pausada', 'bingo'].includes(p.estado)) throw new ErrorHttp('La partida todavía no ha empezado.', 409);
  const filas = carton(jugadorId, p.id, n);
  if (!filas.flat().includes(numero) || numero === 0) throw new ErrorHttp('Ese número no está en tu cartón.');
  if (marcado) db.prepare('INSERT OR IGNORE INTO marcas (partida_id, carton_numero, numero) VALUES (?, ?, ?)').run(p.id, n, numero);
  else db.prepare('DELETE FROM marcas WHERE partida_id = ? AND carton_numero = ? AND numero = ?').run(p.id, n, numero);
  return marcasDe(p.id, n);
}
// El servidor comprueba los números extraídos Y las casillas que el jugador marcó. Presionar el botón no basta.
function reclamar(jugadorId, n, tipo) {
  if (!['terna', 'bingo'].includes(tipo)) throw new ErrorHttp('Tipo de reclamación no válido.');
  const p = P.enCurso();
  if (!p) throw new ErrorHttp('No hay una partida en juego.', 409);
  if (tipo === 'terna' && esGanga(p)) throw new ErrorHttp('Tabla Llena no tiene terna: solo se canta BINGO con el cartón completo.', 409);
  const filas = carton(jugadorId, p.id, n);
  const modo = db.prepare('SELECT modo FROM modos WHERE partida_id = ? AND jugador_id = ?').get(p.id, jugadorId)?.modo || 'automatico';
  if (modo === 'automatico') throw new ErrorHttp('Estás en modo automático: el sistema valida tus cartones por ti.', 409);
  const nombre = db.prepare(`SELECT ${NOMBRE} n FROM jugadores j WHERE j.id = ?`).get(jugadorId).n;
  const T = esGanga(p) ? 'TABLA LLENA' : tipo.toUpperCase();
  return db.transaction(() => {
    if (db.prepare('SELECT 1 FROM ganadores WHERE partida_id = ? AND tipo = ? AND carton_numero = ?').get(p.id, tipo, n)) return { ok: false, duplicada: true, mensaje: `Este cartón ya fue validado para ${T}.` };
    const orden = mapaOrden(bolasDe(p.id)), marcas = new Set(marcasDe(p.id, n));
    const grupos = gruposDe(p, tipo);
    const co = PT.ordenCompletado(filas, grupos, orden, marcas);
    const ya = db.prepare('SELECT bola_orden FROM ganadores WHERE partida_id = ? AND tipo = ?').all(p.id, tipo);
    const premiada = ya.length ? Math.min(...ya.map((x) => x.bola_orden)) : null;
    const rechazo = (motivo) => {
      db.prepare('INSERT INTO reclamaciones (partida_id, carton_numero, jugador_id, tipo, valida, motivo) VALUES (?, ?, ?, ?, 0, ?)').run(p.id, n, jugadorId, tipo, motivo);
      return { ok: false, mensaje: 'Validación no exitosa. El cartón todavía no cumple el patrón ganador.', motivo };
    };
    if (co === null) return rechazo('Faltan números sorteados o marcados.');
    if (hayPagados(p.id, tipo)) return rechazo(`Los premios de ${T} ya fueron entregados.`);
    if (db.prepare('SELECT 1 FROM ganadores WHERE partida_id = ? AND tipo = ? AND jugador_id = ?').get(p.id, tipo, jugadorId)) {
      return rechazo(`Ya tienes un ${T.toLowerCase()} reconocido en esta partida.`);
    }
    if (premiada !== null && co > premiada) return rechazo(`Ya hay ganadores de ${T} con una bola anterior.`);
    if (tipo === 'bingo' && p.estado === 'pausada') return rechazo('El sorteo está en pausa.');
    db.prepare("INSERT INTO ganadores (partida_id, tipo, carton_numero, jugador_id, bola_orden, origen) VALUES (?, ?, ?, ?, ?, 'manual')").run(p.id, tipo, n, jugadorId, co);
    db.prepare('INSERT INTO reclamaciones (partida_id, carton_numero, jugador_id, tipo, valida, motivo) VALUES (?, ?, ?, ?, 1, NULL)').run(p.id, n, jugadorId, tipo);
    repartirPremios(p.id, tipo);
    const g = ganadoresDe(p.id).filter((x) => x.tipo === tipo && x.carton === n);
    const empiezaBingo = tipo === 'bingo' && p.estado === 'en_juego';
    if (empiezaBingo) db.prepare("UPDATE partidas SET estado = 'bingo' WHERE id = ?").run(p.id);
    return { ok: true, pid: p.id, p, nuevoBingo: empiezaBingo, g, mensaje: `Validación exitosa. ${nombre} ha conseguido ${T}.` };
  })();
}
function trasReclamo(r, tipo) {
  if (!r.ok) return;
  setAnuncio(tipo, textoGanadores(tipo, r.g, r.p));
  io?.to('admins').emit('validacion', { texto: r.mensaje });
  if (r.nuevoBingo) iniciarGracia(r.pid);
  else if (tipo === 'terna' && timer) programar(Math.max(velocidadMs(), Number(cfg.obtenerTodo().pausa_terna_segundos) * 1000));
  emitir();
}
function reclamarYAnunciar(jugadorId, n, tipo) { const r = reclamar(jugadorId, n, tipo); trasReclamo(r, tipo); return r; }

// ---------- Estado de un jugador en su partida ----------
function juegoDeJugador(jugadorId) {
  const p = partidaDelJugador(jugadorId), bolas = bolasDe(p.id);
  const modo = db.prepare('SELECT modo FROM modos WHERE partida_id = ? AND jugador_id = ?').get(p.id, jugadorId)?.modo || 'automatico';
  let cartones = db.prepare(`SELECT pc.carton_numero numero, c.numeros FROM partida_cartones pc JOIN cartones c ON c.numero = pc.carton_numero
    WHERE pc.partida_id = ? AND pc.jugador_id = ? AND pc.estado = 'confirmado' ORDER BY pc.carton_numero`).all(p.id, jugadorId)
    .map((c) => ({ numero: c.numero, numeros: JSON.parse(c.numeros), marcas: marcasDe(p.id, c.numero) }));
  // Sin cartones habilitados para jugar: se muestra su colección (con sus números originales y SIN marcas) para pagar de nuevo, añadir o eliminar.
  const coleccionModo = !cartones.length;
  if (coleccionModo) cartones = col.lista(jugadorId).map((c) => ({ numero: c.numero, numeros: c.numeros, marcas: [], estado: c.estado }));
  const proximas = [];
  for (const mod of ['normal', 'tabla_llena']) {
    const a = P.abierta(mod);
    if (a && a.id !== p.id) { const n = db.prepare("SELECT COUNT(*) n FROM partida_cartones WHERE partida_id = ? AND jugador_id = ? AND estado = 'confirmado'").get(a.id, jugadorId).n; if (n) proximas.push({ numero: a.numero, cartones: n, modalidad: a.modalidad, premio: a.premio_nombre }); }
  }
  return {
    partida: { numero: p.numero, estado: p.estado, etiqueta: P.ETIQUETAS[p.estado], modalidad: p.modalidad, premio: p.premio_nombre, patron: esGanga(p) ? 'Tabla llena (cartón completo)' : cfg.ETIQUETA_BINGO },
    pendientes: db.prepare("SELECT pc.carton_numero numero, c.numeros FROM partida_cartones pc JOIN cartones c ON c.numero = pc.carton_numero WHERE pc.jugador_id = ? AND pc.estado = 'pendiente' ORDER BY pc.carton_numero").all(jugadorId).map((x) => ({ numero: x.numero, numeros: JSON.parse(x.numeros) })),
    bolas: coleccionModo ? [] : bolas, ultima: coleccionModo ? null : (bolas.length ? bolas[bolas.length - 1] : null), modo, cartones, coleccion: coleccionModo, proximas,
    ganancias: db.prepare('SELECT tipo, carton_numero carton, premio, estado_pago FROM ganadores WHERE partida_id = ? AND jugador_id = ? ORDER BY id').all(p.id, jugadorId),
    anuncio,
  };
}

// ---------- Arranque ----------
function init(servidor) {
  io = servidor;
  // Si el servidor se cayó durante una partida, no continúa sola: queda pausada para que el administrador decida.
  const caidas = db.prepare("UPDATE partidas SET estado = 'pausada' WHERE estado = 'en_juego'").run().changes;
  if (caidas) console.log('  Había una partida en juego: quedó PAUSADA para que el administrador decida si continúa.');
  for (const p of db.prepare("SELECT id FROM partidas WHERE estado = 'bingo'").all()) finalizar(p.id);
  P.abierta('normal');
}
module.exports = {
  init, estadoPublico, emitir, refrescarTodos, cerrarCompras, cerrarApuestas: cerrarCompras, iniciar, pausar, reanudar, terminar, finalizar, cancelar, reembolsoVista,
  activarGanga, desactivarGanga, fraseGanga, proyeccion, cambiarModo, marcar, reclamar: reclamarYAnunciar, juegoDeJugador, ganadoresDe, bolasDe, partidaDelJugador, marcasDe,
};

