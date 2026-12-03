// Caja: abrir y cerrar la jornada. Garita: dinero disponible y movimientos. Un cierre nunca se borra ni se modifica.
const db = require('../database');
const P = require('./partidas');
const audit = require('./auditoria');
const { ErrorHttp } = require('../utils/errores');

const MSG_MAL = 'El dinero ingresado no coincide con el saldo registrado. Por favor, verifica si hace falta dinero o si tienes dinero de más.';
const MSG_BIEN = '¡MUCHAS GRACIAS! EL DINERO ESTÁ COMPLETO. TODOS LOS VALORES COINCIDEN.';
const abierta = () => db.prepare("SELECT * FROM cajas WHERE estado = 'abierta' ORDER BY id DESC LIMIT 1").get() || null;

function abrir(inicial, admin) {
  if (!Number.isInteger(inicial) || inicial < 0) throw new ErrorHttp('El dinero inicial debe ser un número entero en pesos.');
  if (abierta()) throw new ErrorHttp('Ya hay una caja abierta.', 409);
  const f = db.prepare("SELECT date('now','localtime') d, CAST(strftime('%m','now','localtime') AS INTEGER) m, CAST(strftime('%Y','now','localtime') AS INTEGER) a").get();
  const id = Number(db.prepare('INSERT INTO cajas (fecha, mes, anio, dinero_inicial, abierta_por) VALUES (?, ?, ?, ?, ?)').run(f.d, f.m, f.a, inicial, admin).lastInsertRowid);
  audit.registrar(admin, 'abrir_caja', `caja ${id} · inicial $${inicial}`);
  return id;
}
function calcular(caja) {
  const d = caja.apertura_en, q = (sql, ...a) => db.prepare(sql).get(...a).t;
  const ventas = q("SELECT COALESCE(SUM(total), 0) t FROM pagos WHERE estado = 'confirmado' AND tipo <> 'reserva' AND resuelto_en >= ?", d);
  const reservas = q("SELECT COALESCE(SUM(total), 0) t FROM pagos WHERE estado = 'confirmado' AND tipo = 'reserva' AND resuelto_en >= ?", d); // dinero de reservas: NO se mezcla con la garita
  const devoluciones = q("SELECT COALESCE(SUM(monto), 0) t FROM devoluciones WHERE estado = 'realizada' AND COALESCE(realizada_en, creado_en) >= ?", d);
  const premios_pagados = q("SELECT COALESCE(SUM(premio), 0) t FROM ganadores WHERE estado_pago = 'pagado' AND pagado_en >= ?", d);
  const premios_pendientes = q("SELECT COALESCE(SUM(g.premio), 0) t FROM ganadores g JOIN partidas p ON p.id = g.partida_id WHERE g.estado_pago = 'pendiente' AND p.estado <> 'cancelada'");
  const garita = q("SELECT COALESCE(SUM(garita + sobrante_terna + sobrante_bingo), 0) t FROM partidas WHERE iniciada_en >= ? AND estado <> 'cancelada'", d);
  const ingresos = q("SELECT COALESCE(SUM(monto), 0) t FROM movimientos_caja WHERE caja_id = ? AND tipo = 'ingreso'", caja.id);
  const egresos = q("SELECT COALESCE(SUM(monto), 0) t FROM movimientos_caja WHERE caja_id = ? AND tipo = 'egreso'", caja.id);
  return {
    ventas, reservas, devoluciones, premios_pagados, premios_pendientes, garita, otros_ingresos: ingresos, otros_egresos: egresos,
    esperado: caja.dinero_inicial + ventas - devoluciones - premios_pagados + ingresos - egresos,
    ganancia: ventas - devoluciones - premios_pagados,
  };
}
function resumen() {
  const c = abierta();
  return c ? { abierta: true, caja: c, ...calcular(c) } : { abierta: false };
}
function movimiento(tipo, concepto, monto, admin) {
  const c = abierta(); if (!c) throw new ErrorHttp('Primero abre la caja.', 409);
  if (!['ingreso', 'egreso'].includes(tipo)) throw new ErrorHttp('Tipo no válido.');
  if (!Number.isInteger(monto) || monto <= 0) throw new ErrorHttp('El valor debe ser un número entero mayor que cero.');
  if (String(concepto || '').trim().length < 3) throw new ErrorHttp('Escribe el concepto del movimiento.');
  db.prepare('INSERT INTO movimientos_caja (caja_id, tipo, concepto, monto, creado_por) VALUES (?, ?, ?, ?, ?)').run(c.id, tipo, String(concepto).trim().slice(0, 120), monto, admin);
  audit.registrar(admin, 'movimiento_caja', `${tipo} · ${concepto} · $${monto}`);
}
// Dos conteos separados: dinero físico de la garita y dinero físico de reservas de cartones. Ambos deben coincidir para cerrar.
function verificar(contado, contadoReservas = 0) {
  const c = abierta(); if (!c) throw new ErrorHttp('No hay una caja abierta.', 409);
  if (!Number.isInteger(contado) || contado < 0) throw new ErrorHttp('Escribe el dinero que tienes en la garita como número entero.');
  if (!Number.isInteger(contadoReservas) || contadoReservas < 0) throw new ErrorHttp('Escribe el dinero de reservas como número entero (puede ser cero).');
  const r = calcular(c), dg = contado - r.esperado, dr = contadoReservas - r.reservas, ok = dg === 0 && dr === 0;
  return {
    coincide: ok, mensaje: ok ? MSG_BIEN : MSG_MAL,
    garita: { contado, diferencia: dg, coincide: dg === 0 }, reservas: { contado: contadoReservas, diferencia: dr, coincide: dr === 0 },
    contado, diferencia: dg, sobra: dg > 0, falta: dg < 0, reservas_diferencia: dr, reservas_sobra: dr > 0, reservas_falta: dr < 0,
  };
}
// Solo se cierra si AMBOS valores coinciden exactamente con lo registrado. Cada concepto queda en su propio registro.
function cerrar(contado, contadoReservas, admin) {
  const c = abierta(); if (!c) throw new ErrorHttp('No hay una caja abierta.', 409);
  if (P.enCurso()) throw new ErrorHttp('Termina o cancela la partida en curso antes de cerrar la caja.', 409);
  const pend = db.prepare("SELECT COUNT(*) n FROM pagos WHERE estado = 'pendiente'").get().n;
  if (pend) throw new ErrorHttp(`Hay ${pend} pago(s) pendiente(s). Confírmalos o recházalos antes de cerrar la caja.`, 409);
  const dev = db.prepare("SELECT COUNT(*) n FROM devoluciones WHERE estado = 'pendiente'").get().n;
  if (dev) throw new ErrorHttp(`Hay ${dev} devolución(es) de dinero sin registrar. Regístralas antes de cerrar la caja.`, 409);
  const v = verificar(contado, contadoReservas ?? 0);
  if (!v.coincide) throw new ErrorHttp(MSG_MAL, 409, { diferencia: v.diferencia, reservas_diferencia: v.reservas_diferencia });
  const r = calcular(c);
  db.prepare(`UPDATE cajas SET estado = 'cerrada', cierre_en = datetime('now'), cerrada_por = ?, recaudado = ?, garita = ?, premios_pagados = ?, premios_pendientes = ?,
    otros_ingresos = ?, otros_egresos = ?, esperado = ?, contado = ?, diferencia = 0, devoluciones = ?, ganancia = ?,
    reservas_recaudado = ?, reservas_esperado = ?, reservas_contado = ?, reservas_diferencia = 0 WHERE id = ?`)
    .run(admin, r.ventas, r.garita, r.premios_pagados, r.premios_pendientes, r.otros_ingresos, r.otros_egresos, r.esperado, contado, r.devoluciones, r.ganancia,
      r.reservas, r.reservas, contadoReservas ?? 0, c.id);
  audit.registrar(admin, 'cerrar_caja', `caja ${c.id} · garita registrada $${r.esperado} contada $${contado} · reservas registradas $${r.reservas} contadas $${contadoReservas ?? 0} · ventas $${r.ventas} · devoluciones $${r.devoluciones} · premios $${r.premios_pagados} · ganancia $${r.ganancia}`);
  return db.prepare('SELECT * FROM cajas WHERE id = ?').get(c.id);
}
const historial = (ocultos) => db.prepare(`SELECT * FROM cajas WHERE estado = 'cerrada' AND archivado = ? ORDER BY id DESC LIMIT 300`).all(ocultos ? 1 : 0);

// Garita: dinero disponible y movimientos de la jornada abierta (o los últimos si no hay caja abierta).
function movimientos() {
  const c = abierta(), d = c ? c.apertura_en : '0000';
  const m = [];
  if (c) m.push({ fecha: c.apertura_en, tipo: 'apertura', detalle: 'Dinero inicial en caja', monto: c.dinero_inicial });
  for (const p of db.prepare(`SELECT p.resuelto_en f, p.total t, p.id, TRIM(j.nombre || ' ' || COALESCE(j.apellido, '')) n, pa.numero pn FROM pagos p JOIN jugadores j ON j.id = p.jugador_id LEFT JOIN partidas pa ON pa.id = p.partida_id
    WHERE p.estado = 'confirmado' AND p.tipo <> 'reserva' AND p.resuelto_en >= ? ORDER BY p.resuelto_en DESC LIMIT 200`).all(d)) m.push({ fecha: p.f, tipo: 'venta', detalle: `Pago C-${String(p.id).padStart(5, '0')} · ${p.n} · partida #${p.pn}`, monto: p.t });
  for (const x of db.prepare(`SELECT COALESCE(dv.realizada_en, dv.creado_en) f, dv.monto t, TRIM(j.nombre || ' ' || COALESCE(j.apellido, '')) n, pa.numero pn FROM devoluciones dv JOIN jugadores j ON j.id = dv.jugador_id JOIN partidas pa ON pa.id = dv.partida_id
    WHERE dv.estado = 'realizada' AND COALESCE(dv.realizada_en, dv.creado_en) >= ? ORDER BY dv.id DESC LIMIT 200`).all(d)) m.push({ fecha: x.f, tipo: 'devolucion', detalle: `Devolución a ${x.n} · partida #${x.pn} cancelada`, monto: -x.t });
  for (const g of db.prepare(`SELECT g.pagado_en f, g.premio t, g.tipo, g.carton_numero c, TRIM(j.nombre || ' ' || COALESCE(j.apellido, '')) n, pa.numero pn FROM ganadores g JOIN jugadores j ON j.id = g.jugador_id JOIN partidas pa ON pa.id = g.partida_id
    WHERE g.estado_pago = 'pagado' AND g.premio > 0 AND g.pagado_en >= ? ORDER BY g.pagado_en DESC LIMIT 200`).all(d)) m.push({ fecha: g.f, tipo: 'premio', detalle: `Premio de ${g.tipo} · ${g.n} · cartón ${g.c} · partida #${g.pn}`, monto: -g.t });
  for (const x of db.prepare('SELECT * FROM movimientos_caja WHERE creado_en >= ? ORDER BY id DESC LIMIT 200').all(d)) m.push({ fecha: x.creado_en, tipo: x.tipo, detalle: x.concepto, monto: x.tipo === 'ingreso' ? x.monto : -x.monto });
  return m.sort((a, b) => (a.fecha < b.fecha ? 1 : -1));
}
// Recuadro "Dinero de reservas": personas, cartones y dinero recibido por reservas.
function reservas(desde) {
  const q = (sql, ...a) => db.prepare(sql).get(...a);
  const nums = db.prepare('SELECT carton_numero n FROM coleccion WHERE reserva_pago_id IS NOT NULL ORDER BY carton_numero').all().map((x) => x.n);
  return {
    personas: q('SELECT COUNT(DISTINCT jugador_id) n FROM coleccion WHERE reserva_pago_id IS NOT NULL').n, cartones: nums.length, numeros: nums,
    dinero_total: q("SELECT COALESCE(SUM(total), 0) t FROM pagos WHERE estado = 'confirmado' AND tipo = 'reserva'").t,
    dinero_jornada: desde ? q("SELECT COALESCE(SUM(total), 0) t FROM pagos WHERE estado = 'confirmado' AND tipo = 'reserva' AND resuelto_en >= ?", desde).t : 0,
    pendientes: q("SELECT COUNT(*) n FROM pagos WHERE estado = 'pendiente' AND tipo = 'reserva'").n,
  };
}
// Ganancias de la casa (garita cobrada). HOY = la jornada de caja: empieza al ABRIR la caja (aunque se reabra el mismo día, vuelve a cero)
// y, una vez cerrada, se muestra 2 minutos más y luego queda en cero. La semana (lunes a domingo) y el mes NO dependen de la caja.
const SEGUNDOS_CIERRE = 120;
function garita() {
  const c = abierta(), r = c ? calcular(c) : null;
  const gan = (w, ...a) => db.prepare(`SELECT COALESCE(SUM(garita + sobrante_terna + sobrante_bingo), 0) t, COUNT(*) n FROM partidas WHERE iniciada_en IS NOT NULL AND estado <> 'cancelada' ${w}`).get(...a);
  let hoy = { t: 0, n: 0 }, hoyEstado = 'sin_jornada', limpiaEn = null;
  if (c) { hoy = gan('AND iniciada_en >= ?', c.apertura_en); hoyEstado = 'jornada_abierta'; }
  else {
    const u = db.prepare("SELECT *, CAST((julianday('now') - julianday(cierre_en)) * 86400 AS INTEGER) AS segs FROM cajas WHERE estado = 'cerrada' ORDER BY id DESC LIMIT 1").get();
    if (u && u.segs < SEGUNDOS_CIERRE) { hoy = gan('AND iniciada_en >= ? AND iniciada_en <= ?', u.apertura_en, u.cierre_en); hoyEstado = 'cierre_reciente'; limpiaEn = SEGUNDOS_CIERRE - u.segs; }
  }
  return {
    caja_abierta: !!c, apertura_en: c ? c.apertura_en : null, disponible: r ? r.esperado : null, resumen: r, movimientos: movimientos(),
    hoy_estado: hoyEstado, hoy_limpia_en: limpiaEn, reservas: reservas(c ? c.apertura_en : null),
    cobrada: {
      hoy,
      semana: gan("AND date(iniciada_en,'localtime') >= date('now','localtime','-6 days','weekday 1')"), // la semana empieza el lunes
      mes: gan("AND strftime('%Y-%m',iniciada_en,'localtime') = strftime('%Y-%m','now','localtime')"),
      total: gan(''),
    },
  };
}
module.exports = { SEGUNDOS_CIERRE, abrir, abierta, resumen, calcular, movimiento, verificar, cerrar, historial, garita, MSG_MAL, MSG_BIEN };

