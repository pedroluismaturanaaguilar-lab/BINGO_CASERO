// Limpiar historiales = OCULTARLOS (archivarlos). Los datos siguen guardados y siguen contando para la caja,
// los pagos pendientes, las devoluciones y las ganancias; nunca se borra nada que el dinero necesite.
const db = require('../database');
const audit = require('./auditoria');
const { ErrorHttp } = require('../utils/errores');

const REGLAS = {
  // Solo partidas ya terminadas y sin premios pendientes de entrega (las canceladas no deben nada).
  partidas: { tabla: 'partidas', donde: "archivado = 0 AND estado IN ('finalizada','cancelada') AND (estado = 'cancelada' OR NOT EXISTS (SELECT 1 FROM ganadores g WHERE g.partida_id = partidas.id AND g.estado_pago = 'pendiente'))" },
  // Solo pagos ya resueltos de partidas terminadas (los pendientes y los de partidas abiertas o en juego no se tocan).
  pagos: { tabla: 'pagos', donde: "archivado = 0 AND estado <> 'pendiente' AND partida_id IN (SELECT id FROM partidas WHERE estado IN ('finalizada','cancelada'))" },
  premios: { tabla: 'ganadores', donde: "archivado = 0 AND estado_pago = 'pagado'" },
  cierres: { tabla: 'cajas', donde: "archivado = 0 AND estado = 'cerrada'" },
};
function previa(tipo) {
  const r = REGLAS[tipo]; if (!r) throw new ErrorHttp('Historial no válido.');
  return db.prepare(`SELECT COUNT(*) n FROM ${r.tabla} WHERE ${r.donde}`).get().n;
}
function limpiar(tipo, admin) {
  const n = previa(tipo), r = REGLAS[tipo];
  if (n) db.prepare(`UPDATE ${r.tabla} SET archivado = 1 WHERE ${r.donde}`).run();
  audit.registrar(admin, 'limpiar_historial', `${tipo}: ${n} registro(s) ocultados`);
  return n;
}
function restaurar(tipo, admin) {
  const r = REGLAS[tipo]; if (!r) throw new ErrorHttp('Historial no válido.');
  const n = db.prepare(`UPDATE ${r.tabla} SET archivado = 0 WHERE archivado = 1`).run().changes;
  audit.registrar(admin, 'restaurar_historial', `${tipo}: ${n} registro(s) restaurados`);
  return n;
}
module.exports = { previa, limpiar, restaurar };

