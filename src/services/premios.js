// Pago de premios a los ganadores. Cada pago queda registrado individualmente y no puede repetirse.
const db = require('../database');
const P = require('./partidas');
const audit = require('./auditoria');
const { ErrorHttp } = require('../utils/errores');

const SEL = `SELECT g.id, g.tipo, g.carton_numero AS carton, g.premio, g.estado_pago, g.validado_en, g.origen, g.pagado_en, g.pagado_por, g.jugador_id,
  pa.numero AS partida, pa.estado AS partida_estado, pa.modalidad, pa.premio_nombre, g.archivado, 'J-' || printf('%04d', j.id) AS codigo, TRIM(j.nombre || ' ' || COALESCE(j.apellido, '')) AS nombre
  FROM ganadores g JOIN jugadores j ON j.id = g.jugador_id JOIN partidas pa ON pa.id = g.partida_id`;

function listar({ tipo, estado, partida, ocultos } = {}) {
  const w = [`g.archivado = ${ocultos ? 1 : 0}`, "pa.estado <> 'cancelada'"], a = [];
  if (tipo) { w.push('g.tipo = ?'); a.push(tipo); }
  if (estado) { w.push('g.estado_pago = ?'); a.push(estado); }
  if (partida) { w.push('pa.numero = ?'); a.push(partida); }
  return db.prepare(`${SEL} ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY g.id DESC LIMIT 300`).all(...a);
}
function resumen() {
  const r = db.prepare(`SELECT g.tipo, g.estado_pago, COUNT(*) n, COALESCE(SUM(g.premio), 0) total FROM ganadores g JOIN partidas pa ON pa.id = g.partida_id WHERE pa.estado <> 'cancelada' GROUP BY g.tipo, g.estado_pago`).all();
  const o = { terna: { pendiente: 0, pagado: 0, n_pendiente: 0 }, bingo: { pendiente: 0, pagado: 0, n_pendiente: 0 } };
  for (const x of r) { o[x.tipo][x.estado_pago] = x.total; if (x.estado_pago === 'pendiente') o[x.tipo].n_pendiente = x.n; }
  return { ...o, pendiente_total: o.terna.pendiente + o.bingo.pendiente };
}
function bloqueadoPorReclamos(g) {
  return g.tipo === 'bingo' && g.partida_estado === 'bingo' ? 'Espera a que termine el tiempo de reclamaciones del bingo.' : null;
}
function pagar(id, admin) {
  return db.transaction(() => {
    const g = db.prepare(`${SEL} WHERE g.id = ?`).get(id);
    if (!g) throw new ErrorHttp('Ganador no encontrado.', 404);
    if (g.partida_estado === 'cancelada') throw new ErrorHttp('Esa partida fue cancelada: no hay premio por entregar.', 409);
    const b = bloqueadoPorReclamos(g); if (b) throw new ErrorHttp(b, 409);
    const r = db.prepare("UPDATE ganadores SET estado_pago = 'pagado', pagado_en = datetime('now'), pagado_por = ? WHERE id = ? AND estado_pago = 'pendiente'").run(admin, id);
    if (r.changes !== 1) throw new ErrorHttp('Este premio ya fue pagado.', 409); // evita pagos duplicados
    audit.registrar(admin, 'pagar_premio', `${g.tipo} · ${g.nombre} · cartón ${g.carton} · partida ${g.partida} · $${g.premio}`);
    return db.prepare(`${SEL} WHERE g.id = ?`).get(id);
  })();
}
// totalEsperado: el valor que el administrador vio en la confirmación; si cambió, no se paga nada.
function pagarTodos(tipo, admin, totalEsperado) {
  if (!['terna', 'bingo'].includes(tipo)) throw new ErrorHttp('Tipo no válido.');
  return db.transaction(() => {
    const pend = db.prepare(`${SEL} WHERE g.tipo = ? AND g.estado_pago = 'pendiente' AND pa.estado <> 'cancelada' ORDER BY g.id`).all(tipo);
    if (!pend.length) throw new ErrorHttp('No hay premios pendientes por pagar.', 409);
    const b = pend.map(bloqueadoPorReclamos).find(Boolean); if (b) throw new ErrorHttp(b, 409);
    const total = pend.reduce((s, g) => s + g.premio, 0);
    if (totalEsperado !== total) throw new ErrorHttp(`El total cambió (ahora es $${total.toLocaleString('es-CO')}). Revisa y vuelve a intentar.`, 409, { total });
    const up = db.prepare("UPDATE ganadores SET estado_pago = 'pagado', pagado_en = datetime('now'), pagado_por = ? WHERE id = ? AND estado_pago = 'pendiente'");
    for (const g of pend) {
      if (up.run(admin, g.id).changes !== 1) throw new ErrorHttp('Un premio ya había sido pagado.', 409);
      audit.registrar(admin, 'pagar_premio', `${g.tipo} · ${g.nombre} · cartón ${g.carton} · partida ${g.partida} · $${g.premio} (pago total)`);
    }
    return { pagados: pend.length, total };
  })();
}
const pendientesTotal = (tipo) => db.prepare("SELECT COALESCE(SUM(premio), 0) total, COUNT(*) n FROM ganadores WHERE tipo = ? AND estado_pago = 'pendiente'").get(tipo);
module.exports = { listar, resumen, pagar, pagarTodos, pendientesTotal };

