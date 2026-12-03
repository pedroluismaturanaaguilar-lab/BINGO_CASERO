// Consultas básicas de partidas.
const db = require('../database');
const ETIQUETAS = {
  abierta: 'Compras abiertas', apuestas_cerradas: 'Compras cerradas', en_juego: 'En juego', pausada: 'Pausada',
  bingo: 'Bingo anunciado', finalizada: 'Partida finalizada', cancelada: 'Partida cancelada',
};
const ACTIVAS = "('apuestas_cerradas','en_juego','pausada','bingo')";
const NO_TERMINADAS = "('abierta','apuestas_cerradas','en_juego','pausada','bingo')";

// La partida que está recibiendo compras. De las normales siempre existe una; la de Tabla Llena solo si se activó.
function abierta(modalidad = 'normal') {
  let p = db.prepare("SELECT * FROM partidas WHERE estado = 'abierta' AND modalidad = ? ORDER BY numero LIMIT 1").get(modalidad);
  if (!p && modalidad === 'normal') {
    const n = db.prepare('SELECT COALESCE(MAX(numero), 0) m FROM partidas').get().m + 1;
    db.prepare("INSERT INTO partidas (numero, modalidad) VALUES (?, 'normal')").run(n);
    p = db.prepare("SELECT * FROM partidas WHERE estado = 'abierta' AND modalidad = 'normal' ORDER BY numero LIMIT 1").get();
  }
  return p || null;
}
const enCurso = () => db.prepare("SELECT * FROM partidas WHERE estado IN ('en_juego','pausada','bingo') ORDER BY numero LIMIT 1").get() || null;
const cerrada = () => db.prepare("SELECT * FROM partidas WHERE estado = 'apuestas_cerradas' ORDER BY numero LIMIT 1").get() || null;
const activa = () => enCurso() || cerrada();
const ultimaTerminada = () => db.prepare("SELECT * FROM partidas WHERE estado IN ('finalizada','cancelada') AND COALESCE(cancelacion, '') <> 'desactivada' ORDER BY id DESC LIMIT 1").get() || null;
const paraMostrar = () => activa() || ultimaTerminada() || abierta('normal');
const porId = (id) => db.prepare('SELECT * FROM partidas WHERE id = ?').get(id);
module.exports = { ETIQUETAS, ACTIVAS, NO_TERMINADAS, abierta, activa, enCurso, cerrada, ultimaTerminada, ultimaFinalizada: ultimaTerminada, paraMostrar, porId };

