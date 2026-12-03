const db = require('../database');
const cfg = require('./config');
const compras = require('./compras');
const P = require('./partidas');
const caja = require('./caja');

function dashboard(io) {
  compras.liberarVencidos();
  const ab = P.abierta();
  const cont = Object.fromEntries(db.prepare('SELECT estado, COUNT(*) n FROM partida_cartones WHERE partida_id = ? GROUP BY estado').all(ab.id).map((r) => [r.estado, r.n]));
  const bloq = db.prepare("SELECT COUNT(*) n FROM cartones WHERE estado = 'bloqueado'").get().n;
  const j = db.prepare('SELECT COUNT(*) total, COALESCE(SUM(bloqueado = 0), 0) activos FROM jugadores WHERE eliminado_en IS NULL').get();
  const conCartones = db.prepare('SELECT COUNT(DISTINCT jugador_id) n FROM partida_cartones WHERE partida_id = ?').get(ab.id).n;
  const din = db.prepare(`SELECT COALESCE(SUM(CASE WHEN estado = 'confirmado' THEN total END), 0) recaudado,
    COALESCE(SUM(CASE WHEN estado = 'pendiente' THEN total END), 0) pendiente FROM pagos`).get();
  const sala = (r) => io.sockets.adapter.rooms.get(r)?.size || 0;
  const pend = cont.pendiente || 0, conf = cont.confirmado || 0;
  return {
    partida: { numero: ab.numero },
    jugadores: { total: j.total, activos: j.activos, conCartones },
    cartones: { disponible: 100 - pend - conf - bloq, ocupado: pend + conf, pendiente: pend, confirmado: conf, bloqueado: bloq },
    // Solo cuentan los pagos CONFIRMADOS como dinero recibido; los pendientes se muestran aparte.
    dinero: { recaudado: din.recaudado, pendiente: din.pendiente },
    conexiones: { pantallas: sala('pantallas'), jugadores: sala('jugadores') }, caja_abierta: !!caja.abierta(),
    estilo: cfg.infoEstilo(),
    config: cfg.obtenerTodo(),
  };
}
module.exports = { dashboard };

