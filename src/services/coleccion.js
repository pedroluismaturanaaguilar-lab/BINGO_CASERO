// Colección de cartones de cada jugador: se conserva hasta que el jugador la libere/elimine o el administrador actúe.
const db = require('../database');
const { ErrorHttp } = require('../utils/errores');

const registrar = (carton, jugadorId, accion, detalle, por) =>
  db.prepare('INSERT INTO movimientos_cartones (carton_numero, jugador_id, accion, detalle, creado_por) VALUES (?, ?, ?, ?, ?)').run(carton, jugadorId, accion, detalle || null, por || null);

// Cartones del jugador y en qué estado está cada uno:
//  reservado = en su colección, sin jugar (solo él puede usarlo)  ·  jugando = pagado para una partida sin terminar  ·  pendiente = pago por confirmar
function lista(jugadorId) {
  return db.prepare(`SELECT co.carton_numero AS numero, c.numeros, co.reserva_pago_id, u.estado AS uso, u.partida_numero AS partida, u.modalidad
    FROM coleccion co JOIN cartones c ON c.numero = co.carton_numero LEFT JOIN cartones_en_uso u ON u.carton_numero = co.carton_numero
    WHERE co.jugador_id = ? ORDER BY co.carton_numero`).all(jugadorId).map((x) => ({
    numero: x.numero, numeros: JSON.parse(x.numeros), partida: x.partida || null, modalidad: x.modalidad || null, reservado: !!x.reserva_pago_id,
    estado: x.uso === 'confirmado' ? 'jugando' : x.uso === 'pendiente' ? 'pendiente' : 'reservado',
  }));
}
// Libera o elimina cartones DEL JUGADOR (todo o nada). Quedan disponibles para otras personas; el cartón en sí no cambia.
function liberar(jugadorId, cartones, accion = 'liberado') {
  if (!Array.isArray(cartones) || !cartones.length) throw new ErrorHttp('Selecciona al menos un cartón.');
  const unicos = [...new Set(cartones)];
  return db.transaction(() => {
    for (const n of unicos) {
      if (!Number.isInteger(n)) throw new ErrorHttp('Cartón no válido.');
      if (!db.prepare('SELECT 1 FROM coleccion WHERE carton_numero = ? AND jugador_id = ?').get(n, jugadorId)) throw new ErrorHttp(`El cartón ${n} no está en tu colección.`, 404);
      const uso = db.prepare('SELECT estado, partida_numero FROM cartones_en_uso WHERE carton_numero = ?').get(n);
      if (db.prepare("SELECT 1 FROM pago_cartones pc JOIN pagos p ON p.id = pc.pago_id WHERE pc.carton_numero = ? AND p.estado = 'pendiente' AND p.tipo = 'reserva'").get(n)) throw new ErrorHttp(`El cartón ${n} tiene una reserva por confirmar.`, 409);
      if (uso) throw new ErrorHttp(uso.estado === 'confirmado' ? `El cartón ${n} está jugando en la partida #${uso.partida_numero}: no se puede ${accion === 'eliminado' ? 'eliminar' : 'liberar'} hasta que termine.` : `El cartón ${n} tiene un pago pendiente: espera la confirmación o cancela la solicitud.`, 409);
    }
    for (const n of unicos) { db.prepare('DELETE FROM coleccion WHERE carton_numero = ?').run(n); registrar(n, jugadorId, accion, 'a decisión del jugador'); }
    return unicos.length;
  })();
}
// Acción administrativa (bloquear/eliminar jugador): sus cartones vuelven a estar disponibles.
function liberarTodos(jugadorId, motivo, por) {
  const l = db.prepare('SELECT carton_numero n FROM coleccion WHERE jugador_id = ?').all(jugadorId);
  for (const x of l) { db.prepare('DELETE FROM coleccion WHERE carton_numero = ?').run(x.n); registrar(x.n, jugadorId, 'liberado_' + motivo, null, por); }
  return l.length;
}
// Cambiar un cartón por otro disponible (respeta disponibilidad y propiedad). Si el cartón tenía reserva pagada, la reserva pasa al nuevo.
function cambiar(jugadorId, de, a) {
  if (!Number.isInteger(de) || !Number.isInteger(a) || de === a) throw new ErrorHttp('Elige dos cartones distintos.');
  return db.transaction(() => {
    const mio = db.prepare('SELECT reserva_pago_id, reservado_en FROM coleccion WHERE carton_numero = ? AND jugador_id = ?').get(de, jugadorId);
    if (!mio) throw new ErrorHttp(`El cartón ${de} no está en tu colección.`, 404);
    const uso = db.prepare('SELECT estado, partida_numero FROM cartones_en_uso WHERE carton_numero = ?').get(de);
    if (uso) throw new ErrorHttp(uso.estado === 'confirmado' ? `El cartón ${de} está jugando en la partida #${uso.partida_numero}: no se puede cambiar hasta que termine.` : `El cartón ${de} tiene un pago pendiente.`, 409);
    if (db.prepare("SELECT 1 FROM pago_cartones pc JOIN pagos p ON p.id = pc.pago_id WHERE pc.carton_numero = ? AND p.estado = 'pendiente' AND p.tipo = 'reserva'").get(de)) throw new ErrorHttp(`El cartón ${de} tiene una reserva por confirmar.`, 409);
    const nuevo = db.prepare('SELECT estado FROM cartones WHERE numero = ?').get(a);
    if (!nuevo) throw new ErrorHttp('Cartón no encontrado.', 404);
    if (nuevo.estado === 'bloqueado' || db.prepare('SELECT 1 FROM coleccion WHERE carton_numero = ?').get(a) || db.prepare('SELECT 1 FROM cartones_en_uso WHERE carton_numero = ?').get(a)) throw new ErrorHttp(`El cartón ${a} no está disponible.`, 409);
    db.prepare('DELETE FROM coleccion WHERE carton_numero = ?').run(de);
    db.prepare('INSERT INTO coleccion (carton_numero, jugador_id, reserva_pago_id, reservado_en) VALUES (?, ?, ?, ?)').run(a, jugadorId, mio.reserva_pago_id, mio.reservado_en);
    registrar(de, jugadorId, 'cambiado', `por el cartón ${a}`); registrar(a, jugadorId, 'cambiado', `en lugar del cartón ${de}`);
  })();
}
module.exports = { lista, liberar, liberarTodos, cambiar, registrar };

