// Devoluciones de dinero tras cancelar una partida: el sistema las deja PENDIENTES y el administrador confirma cada una a mano.
const db = require('../database');
const caja = require('./caja');
const audit = require('./auditoria');
const { ErrorHttp } = require('../utils/errores');

const SEL = `SELECT dv.id, dv.monto, dv.estado, dv.creado_en, dv.realizada_en, dv.realizada_por, dv.pago_id, pa.numero AS partida, j.id AS jugador_id,
  TRIM(j.nombre || ' ' || COALESCE(j.apellido, '')) AS jugador FROM devoluciones dv JOIN partidas pa ON pa.id = dv.partida_id JOIN jugadores j ON j.id = dv.jugador_id`;
function listar(estado) {
  const w = estado === 'pendiente' ? "WHERE dv.estado = 'pendiente'" : estado === 'realizada' ? "WHERE dv.estado = 'realizada'" : '';
  return db.prepare(`${SEL} ${w} ORDER BY dv.id DESC LIMIT 300`).all().map((d) => ({
    ...d, codigo: 'J-' + String(d.jugador_id).padStart(4, '0'), comprobante: 'C-' + String(d.pago_id).padStart(5, '0'),
    cartones: db.prepare('SELECT carton_numero n FROM pago_cartones WHERE pago_id = ? ORDER BY carton_numero').all(d.pago_id).map((x) => x.n),
  }));
}
// No se marca como realizada hasta que el administrador la confirma; y no se puede confirmar dos veces.
function confirmar(id, admin) {
  if (!caja.abierta()) throw new ErrorHttp('La caja está cerrada. Ábrela para registrar devoluciones de dinero.', 409);
  return db.transaction(() => {
    const d = db.prepare(`${SEL} WHERE dv.id = ?`).get(id);
    if (!d) throw new ErrorHttp('Devolución no encontrada.', 404);
    const r = db.prepare("UPDATE devoluciones SET estado = 'realizada', realizada_en = datetime('now'), realizada_por = ? WHERE id = ? AND estado = 'pendiente'").run(admin, id);
    if (r.changes !== 1) throw new ErrorHttp('Esta devolución ya fue registrada.', 409);
    audit.registrar(admin, 'devolucion_realizada', `${d.jugador} · partida ${d.partida} · $${d.monto}`);
    return { ...d, estado: 'realizada' };
  })();
}
module.exports = { listar, confirmar };

