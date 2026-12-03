// Compra de cartones POR PARTIDA: reserva -> pago pendiente -> confirmación del administrador.
// Reglas: (1) con la caja cerrada no se compra ni se confirma; (2) un cartón solo puede estar en UNA partida sin terminar;
// (3) las compras van a la partida que está abierta (si hay una en curso, quedan para la siguiente);
// (4) aunque se cierren las compras, los pagos que ya estaban pendientes se pueden confirmar.
const db = require('../database');
const cfg = require('./config');
const P = require('./partidas');
const caja = require('./caja');
const col = require('./coleccion');
const { ErrorHttp } = require('../utils/errores');

const MSG_CAJA = 'Por favor, acércate al administrador para que habilite el juego.';

function cerrarPendiente(pagoId, nuevoEstado, por) {
  const r = db.prepare(`UPDATE pagos SET estado = ?, resuelto_en = datetime('now'), resuelto_por = ?,
    visto = CASE WHEN ? = 'cancelado' THEN 1 ELSE 0 END WHERE id = ? AND estado = 'pendiente'`).run(nuevoEstado, por, nuevoEstado, pagoId);
  if (r.changes !== 1) return false;
  db.prepare("DELETE FROM partida_cartones WHERE pago_id = ? AND estado = 'pendiente'").run(pagoId); // solo libera la reserva
  return true;
}
function liberarVencidos() {
  const venc = db.prepare("SELECT id, jugador_id FROM pagos WHERE estado = 'pendiente' AND expira_en <= datetime('now')").all();
  if (!venc.length) return [];
  db.transaction(() => { for (const p of venc) cerrarPendiente(p.id, 'vencido', null); })();
  return venc;
}
function validarLista(l) {
  if (!Array.isArray(l) || !l.length) throw new ErrorHttp('Selecciona al menos un cartón.');
  if (l.length > 100) throw new ErrorHttp('Selección no válida.');
  for (const n of l) if (!Number.isInteger(n) || n < 1 || n > 100) throw new ErrorHttp('Hay un cartón que no es válido.');
  if (new Set(l).size !== l.length) throw new ErrorHttp('Hay cartones repetidos en tu selección.');
}

function crearSolicitud(jugadorId, lista, modalidad = 'normal') {
  liberarVencidos();
  validarLista(lista);
  if (!['normal', 'tabla_llena'].includes(modalidad)) throw new ErrorHttp('Modalidad no válida.');
  if (!caja.abierta()) throw new ErrorHttp(MSG_CAJA, 403, { caja_cerrada: true });
  const c = cfg.obtenerTodo(), max = Number(c.max_cartones_jugador), minutos = Number(c.reserva_minutos);
  return db.transaction(() => {
    const part = P.abierta(modalidad);
    if (!part) throw new ErrorHttp('Tabla Llena no está activa en este momento.', 409);
    const precio = modalidad === 'tabla_llena' ? part.precio_carton : Number(c.precio_carton);
    const j = db.prepare('SELECT id, bloqueado, eliminado_en FROM jugadores WHERE id = ?').get(jugadorId);
    if (!j || j.eliminado_en) throw new ErrorHttp('Jugador no encontrado.', 404);
    if (j.bloqueado) throw new ErrorHttp('Tu acceso está bloqueado. Habla con el administrador.', 403);
    if (db.prepare("SELECT 1 FROM pagos WHERE jugador_id = ? AND estado = 'pendiente'").get(jugadorId)) {
      throw new ErrorHttp('Ya tienes una solicitud pendiente de pago. Espera la confirmación o cancélala.', 409);
    }
    const tiene = db.prepare('SELECT COUNT(*) n FROM partida_cartones WHERE partida_id = ? AND jugador_id = ?').get(part.id, jugadorId).n;
    if (tiene + lista.length > max) throw new ErrorHttp(`Puedes tener máximo ${max} cartones por partida.${tiene ? ` Ya tienes ${tiene}.` : ''}`, 400);
    const propio = db.prepare('SELECT 1 FROM coleccion WHERE carton_numero = ? AND jugador_id = ?');
    const enColeccion = db.prepare('SELECT COUNT(*) n FROM coleccion WHERE jugador_id = ?').get(jugadorId).n;
    const nuevos = lista.filter((n) => !propio.get(n, jugadorId)).length;
    if (enColeccion + nuevos > max) throw new ErrorHttp(`Puedes tener máximo ${max} cartones por jugador.${enColeccion ? ` Ya tienes ${enColeccion}.` : ''}`, 400);
    const id = Number(db.prepare(`INSERT INTO pagos (jugador_id, partida_id, cantidad, precio_unitario, total, expira_en)
      VALUES (?, ?, ?, ?, ?, datetime('now', ?))`).run(jugadorId, part.id, lista.length, precio, precio * lista.length, `+${minutos} minutes`).lastInsertRowid);
    const bloq = db.prepare('SELECT estado FROM cartones WHERE numero = ?');
    const enUso = db.prepare('SELECT 1 FROM cartones_en_uso WHERE carton_numero = ?');
    const reservar = db.prepare("INSERT INTO partida_cartones (partida_id, carton_numero, jugador_id, pago_id, estado) VALUES (?, ?, ?, ?, 'pendiente')");
    const ins = db.prepare('INSERT INTO pago_cartones (pago_id, carton_numero) VALUES (?, ?)');
    const duenio = db.prepare('SELECT jugador_id FROM coleccion WHERE carton_numero = ?');
    for (const n of lista) {
      // Se puede comprar un cartón libre (nuevo) o volver a pagar uno que ya está en TU colección. Los de otros, reservados o jugando, no.
      const d = duenio.get(n);
      if (bloq.get(n).estado !== 'disponible' || (d && d.jugador_id !== jugadorId) || enUso.get(n)) {
        throw new ErrorHttp(d && d.jugador_id === jugadorId ? `El cartón ${n} ya está jugando o tiene un pago pendiente.` : `El cartón ${n} ya no está disponible. Elige otro.`, 409, { carton: n });
      }
      reservar.run(part.id, n, jugadorId, id); ins.run(id, n);
    }
    return id;
  })();
}

// Reservar cartones (opción voluntaria y de pago): los cartones de la colección quedan reservados para su dueño. El administrador confirma el pago.
function crearReserva(jugadorId, lista) {
  liberarVencidos();
  validarLista(lista);
  if (!caja.abierta()) throw new ErrorHttp(MSG_CAJA, 403, { caja_cerrada: true });
  const c = cfg.obtenerTodo();
  if (c.reservas_activa === 'false') throw new ErrorHttp('Las reservas están desactivadas por ahora.', 409);
  const precio = Number(c.reserva_precio), maxRes = Number(c.reserva_max), minutos = Number(c.reserva_minutos);
  return db.transaction(() => {
    const j = db.prepare('SELECT id, bloqueado, eliminado_en FROM jugadores WHERE id = ?').get(jugadorId);
    if (!j || j.eliminado_en) throw new ErrorHttp('Jugador no encontrado.', 404);
    if (j.bloqueado) throw new ErrorHttp('Tu cuenta está bloqueada. Habla con el administrador.', 403);
    if (db.prepare("SELECT 1 FROM pagos WHERE jugador_id = ? AND estado = 'pendiente'").get(jugadorId)) throw new ErrorHttp('Ya tienes una solicitud pendiente de pago. Espera la confirmación o cancélala.', 409);
    const ya = db.prepare('SELECT COUNT(*) n FROM coleccion WHERE jugador_id = ? AND reserva_pago_id IS NOT NULL').get(jugadorId).n;
    if (ya + lista.length > maxRes) throw new ErrorHttp(`Puedes reservar máximo ${maxRes} cartones.${ya ? ` Ya tienes ${ya} reservados.` : ''}`, 400);
    const dueno = db.prepare('SELECT jugador_id, reserva_pago_id FROM coleccion WHERE carton_numero = ?');
    for (const n of lista) {
      const d = dueno.get(n);
      if (!d || d.jugador_id !== jugadorId) throw new ErrorHttp(`El cartón ${n} no está en tu colección.`, 409, { carton: n });
      if (d.reserva_pago_id) throw new ErrorHttp(`El cartón ${n} ya está reservado.`, 409, { carton: n });
    }
    const id = Number(db.prepare(`INSERT INTO pagos (jugador_id, partida_id, tipo, cantidad, precio_unitario, total, expira_en)
      VALUES (?, NULL, 'reserva', ?, ?, ?, datetime('now', ?))`).run(jugadorId, lista.length, precio, precio * lista.length, `+${minutos} minutes`).lastInsertRowid);
    const ins = db.prepare('INSERT INTO pago_cartones (pago_id, carton_numero) VALUES (?, ?)');
    for (const n of lista) ins.run(id, n);
    return id;
  })();
}

function obtenerPago(id) {
  const p = db.prepare(`SELECT p.*, pa.numero AS partida_numero, pa.estado AS partida_estado, pa.modalidad, pa.premio_nombre, pa.cancelacion,
      TRIM(j.nombre || ' ' || COALESCE(j.apellido, '')) AS jugador,
      CAST((julianday(p.expira_en) - julianday('now')) * 86400 AS INTEGER) AS segundos_restantes,
      (SELECT monto FROM devoluciones dv WHERE dv.pago_id = p.id AND dv.estado = 'realizada') AS devuelto,
      (SELECT monto FROM devoluciones dv WHERE dv.pago_id = p.id AND dv.estado = 'pendiente') AS devolucion_pendiente
    FROM pagos p JOIN jugadores j ON j.id = p.jugador_id LEFT JOIN partidas pa ON pa.id = p.partida_id WHERE p.id = ?`).get(id);
  if (!p) return null;
  p.cartones = db.prepare('SELECT carton_numero n FROM pago_cartones WHERE pago_id = ? ORDER BY carton_numero').all(id).map((x) => x.n);
  p.comprobante = 'C-' + String(p.id).padStart(5, '0');
  return p;
}

function confirmar(pagoId, admin) {
  liberarVencidos();
  if (!caja.abierta()) throw new ErrorHttp('La caja está cerrada. Ábrela para registrar pagos.', 409);
  return db.transaction(() => {
    const p = obtenerPago(pagoId);
    if (!p) throw new ErrorHttp('Solicitud no encontrada.', 404);
    if (p.estado === 'vencido') throw new ErrorHttp('La reserva venció y los cartones ya fueron liberados. Pídele al jugador que los vuelva a seleccionar.', 409);
    if (p.estado !== 'pendiente') throw new ErrorHttp(p.estado === 'confirmado' ? 'Este pago ya fue confirmado.' : `Esta solicitud ya no está pendiente (${p.estado}).`, 409);
    if (p.tipo === 'reserva') { // pago de reserva: los cartones del jugador quedan reservados
      const dueno = db.prepare('SELECT jugador_id FROM coleccion WHERE carton_numero = ?');
      for (const n of p.cartones) { const d = dueno.get(n); if (!d || d.jugador_id !== p.jugador_id) throw new ErrorHttp(`El cartón ${n} ya no está en la colección de este jugador.`, 409); }
      for (const n of p.cartones) { db.prepare("UPDATE coleccion SET reserva_pago_id = ?, reservado_en = datetime('now') WHERE carton_numero = ?").run(pagoId, n); col.registrar(n, p.jugador_id, 'reservado', `pago ${p.comprobante}`, admin); }
      db.prepare("UPDATE pagos SET estado = 'confirmado', resuelto_en = datetime('now'), resuelto_por = ? WHERE id = ?").run(admin, pagoId);
      return obtenerPago(pagoId);
    }
    // Se puede confirmar con las compras abiertas o cerradas; nunca cuando la partida ya empezó.
    if (!['abierta', 'apuestas_cerradas'].includes(p.partida_estado)) throw new ErrorHttp(`La partida #${p.partida_numero} ya empezó o terminó.`, 409);
    const r = db.prepare("UPDATE partida_cartones SET estado = 'confirmado' WHERE pago_id = ? AND estado = 'pendiente'").run(pagoId);
    if (r.changes !== p.cantidad) throw new ErrorHttp('No se pudieron habilitar todos los cartones.', 409);
    for (const n of p.cartones) { // el cartón comprado se queda en la colección del jugador
      const d = db.prepare('SELECT jugador_id FROM coleccion WHERE carton_numero = ?').get(n);
      if (d && d.jugador_id !== p.jugador_id) throw new ErrorHttp(`El cartón ${n} ya pertenece a otro jugador.`, 409);
      if (!d) { db.prepare('INSERT INTO coleccion (carton_numero, jugador_id) VALUES (?, ?)').run(n, p.jugador_id); col.registrar(n, p.jugador_id, 'comprado', `pago ${p.comprobante} · partida ${p.partida_numero}`, admin); }
    }
    db.prepare("UPDATE pagos SET estado = 'confirmado', resuelto_en = datetime('now'), resuelto_por = ? WHERE id = ?").run(admin, pagoId);
    return obtenerPago(pagoId);
  })();
}
function rechazar(pagoId, admin) {
  liberarVencidos();
  return db.transaction(() => {
    if (!obtenerPago(pagoId)) throw new ErrorHttp('Solicitud no encontrada.', 404);
    if (!cerrarPendiente(pagoId, 'rechazado', admin)) throw new ErrorHttp('Esta solicitud ya no está pendiente.', 409);
    return obtenerPago(pagoId);
  })();
}
function cancelar(jugadorId) {
  const p = db.prepare("SELECT id FROM pagos WHERE jugador_id = ? AND estado = 'pendiente'").get(jugadorId);
  if (!p || !cerrarPendiente(p.id, 'cancelado', null)) throw new ErrorHttp('No tienes una solicitud pendiente.', 404);
}
function liberarDeJugador(jugadorId, admin) {
  const p = db.prepare("SELECT id FROM pagos WHERE jugador_id = ? AND estado = 'pendiente'").get(jugadorId);
  if (p) cerrarPendiente(p.id, 'rechazado', admin);
}
// ocultos: 'si' = solo los ocultados con "limpiar historial"; por defecto, los visibles.
function listar(filtro, ocultos) {
  const w = [`p.archivado = ${ocultos ? 1 : 0}`];
  if (filtro === 'pendiente') w.push("p.estado = 'pendiente'"); else if (filtro === 'resueltos') w.push("p.estado <> 'pendiente'");
  return db.prepare(`SELECT p.id FROM pagos p WHERE ${w.join(' AND ')} ORDER BY p.id DESC LIMIT 300`).all().map((x) => obtenerPago(x.id));
}
const etiquetaCompra = (p) => {
  if (p.tipo === 'reserva') return p.estado === 'confirmado' ? 'Reserva activa' : p.estado === 'pendiente' ? 'Esperando confirmación' : 'Anulada';
  if (p.estado === 'pendiente') return 'Esperando confirmación';
  if (p.estado !== 'confirmado') return 'Anulada';
  if (p.partida_estado === 'cancelada') return p.devuelto ? 'Partida cancelada: dinero devuelto' : p.devolucion_pendiente ? 'Partida cancelada: devolución pendiente' : p.cancelacion === 'repetida' ? 'Partida cancelada: se repitió sin cobrarte de nuevo' : 'Partida cancelada';
  if (p.partida_estado === 'finalizada') return 'Jugada';
  return p.partida_estado === 'abierta' || p.partida_estado === 'apuestas_cerradas' ? `Lista para la partida #${p.partida_numero}` : `En la partida #${p.partida_numero}`;
};
// Compras del jugador (todas) con el estado de la compra. Se conservan siempre.
function comprobantes(jugadorId) {
  return db.prepare('SELECT id FROM pagos WHERE jugador_id = ? ORDER BY id DESC').all(jugadorId).map((x) => obtenerPago(x.id)).map((p) => ({
    id: p.id, tipo: p.tipo, comprobante: p.comprobante, fecha: p.creado_en, partida: p.partida_numero, modalidad: p.modalidad, premio: p.premio_nombre, cartones: p.cartones, cantidad: p.cantidad, total: p.total,
    estado_pago: p.estado === 'confirmado' ? 'Confirmado' : p.estado === 'pendiente' ? 'Pendiente' : p.estado === 'rechazado' ? 'Rechazado' : p.estado === 'vencido' ? 'Vencido' : 'Cancelado',
    estado_compra: etiquetaCompra(p),
  }));
}
function avisoPendiente(jugadorId) {
  const pend = db.prepare("SELECT id FROM pagos WHERE jugador_id = ? AND estado = 'pendiente'").get(jugadorId);
  const av = db.prepare("SELECT id FROM pagos WHERE jugador_id = ? AND estado <> 'pendiente' AND visto = 0 ORDER BY id DESC LIMIT 1").get(jugadorId);
  const a = av ? obtenerPago(av.id) : null;
  return { pendiente: pend ? obtenerPago(pend.id) : null, aviso: a && { id: a.id, tipo: a.estado, cartones: a.cartones, total: a.total, partida: a.partida_numero, pago_tipo: a.tipo } };
}
module.exports = { MSG_CAJA, crearReserva, crearSolicitud, confirmar, rechazar, cancelar, liberarVencidos, liberarDeJugador, listar, obtenerPago, comprobantes, avisoPendiente, cerrarPendiente };

