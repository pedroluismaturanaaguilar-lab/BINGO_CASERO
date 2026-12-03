// Estadísticas permanentes del jugador: solo cuentan pagos CONFIRMADOS y premios efectivamente PAGADOS.
const db = require('../database');

function estadisticas(jugadorId) {
  const j = db.prepare('SELECT capital_inicial FROM jugadores WHERE id = ?').get(jugadorId);
  const bruto = db.prepare("SELECT COALESCE(SUM(total), 0) t FROM pagos WHERE jugador_id = ? AND estado = 'confirmado'").get(jugadorId).t;
  const devuelto = db.prepare("SELECT COALESCE(SUM(monto), 0) t FROM devoluciones WHERE jugador_id = ? AND estado = 'realizada'").get(jugadorId).t;
  const gastado = bruto - devuelto; // el dinero reembolsado no cuenta como gasto
  const g = db.prepare("SELECT COALESCE(SUM(CASE WHEN g.estado_pago = 'pagado' THEN g.premio END), 0) pagado, COALESCE(SUM(CASE WHEN g.estado_pago = 'pendiente' THEN g.premio END), 0) pendiente FROM ganadores g JOIN partidas pa ON pa.id = g.partida_id WHERE g.jugador_id = ? AND pa.estado <> 'cancelada'").get(jugadorId);
  const capital = j.capital_inicial, neto = g.pagado - gastado;
  const estado = gastado === 0 && g.pagado === 0 ? 'SIN MOVIMIENTOS' : neto < 0 ? 'PÉRDIDA' : neto > 0 ? 'GANANCIA' : 'RECUPERACIÓN';
  const partidas = db.prepare(`SELECT pa.numero, pa.estado,
      (SELECT COALESCE(SUM(p.total), 0) FROM pagos p WHERE p.jugador_id = ? AND p.partida_id = pa.id AND p.estado = 'confirmado') gastado,
      (SELECT COUNT(*) FROM partida_cartones pc WHERE pc.jugador_id = ? AND pc.partida_id = pa.id AND pc.estado = 'confirmado') cartones,
      (SELECT COALESCE(SUM(CASE WHEN gg.estado_pago = 'pagado' THEN gg.premio END), 0) FROM ganadores gg WHERE gg.jugador_id = ? AND gg.partida_id = pa.id) ganado,
      (SELECT COALESCE(SUM(CASE WHEN gg.estado_pago = 'pendiente' THEN gg.premio END), 0) FROM ganadores gg WHERE gg.jugador_id = ? AND gg.partida_id = pa.id) pendiente
    FROM partidas pa WHERE pa.estado <> 'cancelada' AND EXISTS (SELECT 1 FROM pagos p WHERE p.jugador_id = ? AND p.partida_id = pa.id AND p.estado = 'confirmado') ORDER BY pa.numero DESC`).all(jugadorId, jugadorId, jugadorId, jugadorId, jugadorId);
  return {
    capital_declarado: capital, gastado, ganado: g.pagado, premios_por_cobrar: g.pendiente, neto, estado,
    saldo_estimado: capital === null ? null : capital - gastado + g.pagado, partidas,
  };
}
module.exports = { estadisticas };

