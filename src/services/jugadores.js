// Registro e identificación de jugadores (cookie con token; los datos viven en la base de datos).
const crypto = require('crypto');
const db = require('../database');
const { ErrorHttp } = require('../utils/errores');
const col = require('./coleccion');

const COOKIE = 'bingo_jugador';
const DIAS = 30;
const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');
const NOMBRE_OK = /^[\p{L}\p{M}][\p{L}\p{M}\s.'’-]*$/u;
const limpiar = (v) => String(v ?? '').normalize('NFC').replace(/\s+/g, ' ').trim();
const codigo = (id) => 'J-' + String(id).padStart(4, '0');

function parseCapital(v) {
  if (v === undefined || v === null || String(v).trim() === '') return null;
  const t = String(v).replace(/[.\s$]/g, '');
  if (!/^\d{1,9}$/.test(t)) throw new ErrorHttp('El dinero con el que vas a jugar debe ser un número (por ejemplo 20000).');
  return Number(t);
}
function registrar(nombre, apellido, capital) {
  const n = limpiar(nombre), a = limpiar(apellido), cap = parseCapital(capital);
  if (!n) throw new ErrorHttp('Escribe tu nombre para continuar.');
  if (!a) throw new ErrorHttp('Escribe también tu apellido para continuar.');
  if (n.length > 40 || a.length > 40) throw new ErrorHttp('El nombre es demasiado largo (máximo 40 letras).');
  if (!NOMBRE_OK.test(n) || (a && !NOMBRE_OK.test(a))) throw new ErrorHttp('El nombre solo puede tener letras.');
  const token = crypto.randomBytes(32).toString('hex');
  const id = db.transaction(() => {
    const id = Number(db.prepare('INSERT INTO jugadores (nombre, apellido, capital_inicial) VALUES (?, ?, ?)').run(n, a || null, cap).lastInsertRowid);
    db.prepare("INSERT INTO sesiones_jugador (token_hash, jugador_id, expira_en) VALUES (?, ?, datetime('now', ?))").run(sha(token), id, `+${DIAS} days`);
    return id;
  })();
  return { token, jugador: porId(id) };
}
function porId(id) {
  const j = db.prepare('SELECT id, nombre, apellido, bloqueado, eliminado_en FROM jugadores WHERE id = ?').get(id);
  return j && { ...j, codigo: codigo(j.id), nombre_completo: [j.nombre, j.apellido].filter(Boolean).join(' ') };
}
function porToken(token) {
  if (!token) return null;
  const s = db.prepare("SELECT jugador_id FROM sesiones_jugador WHERE token_hash = ? AND expira_en > datetime('now')").get(sha(token));
  const j = s ? porId(s.jugador_id) : null;
  return j && !j.eliminado_en ? j : null;
}
const norm = (t) => limpiar(t).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
function crearSesion(id) {
  const token = crypto.randomBytes(32).toString('hex');
  db.prepare("INSERT INTO sesiones_jugador (token_hash, jugador_id, expira_en) VALUES (?, ?, datetime('now', ?))").run(sha(token), id, `+${DIAS} days`);
  return token;
}
// Volver a entrar a una cuenta existente con nombre, apellido y código del jugador (ej. J-0007).
function entrar(codigoTxt, nombre, apellido) {
  const m = /^J-?(\d{1,6})$/i.exec(limpiar(codigoTxt));
  const j = m && porId(Number(m[1]));
  if (!j || j.eliminado_en || norm(j.nombre) !== norm(nombre) || norm(j.apellido || '') !== norm(apellido || '')) {
    throw new ErrorHttp('No encontramos esa cuenta. Revisa tu nombre, tu apellido y tu código (por ejemplo J-0007). Si lo olvidaste, pregúntale al administrador.', 404);
  }
  if (j.bloqueado) throw new ErrorHttp('Tu cuenta está bloqueada. Habla con el administrador.', 403);
  return { token: crearSesion(j.id), jugador: j };
}
function cerrarSesion(token) { if (token) db.prepare('DELETE FROM sesiones_jugador WHERE token_hash = ?').run(sha(token)); }
function guardarCapital(id, capital) {
  db.prepare('UPDATE jugadores SET capital_inicial = ? WHERE id = ?').run(parseCapital(capital), id);
}
// Cerrar y eliminar la cuenta: la cuenta deja de existir para el jugador (puede registrarse de nuevo desde cero),
// pero los pagos, partidas y premios quedan guardados para la administración.
function eliminarCuenta(id) {
  const act = db.prepare(`SELECT COUNT(*) n FROM partida_cartones pc JOIN partidas p ON p.id = pc.partida_id
    WHERE pc.jugador_id = ? AND pc.estado = 'confirmado' AND p.estado IN ('abierta','apuestas_cerradas','en_juego','pausada','bingo')`).get(id).n;
  if (act) throw new ErrorHttp('No puedes eliminar tu cuenta mientras tengas cartones pagados en una partida que no ha terminado.', 409);
  const prem = db.prepare(`SELECT COUNT(*) n FROM ganadores g JOIN partidas p ON p.id = g.partida_id WHERE g.jugador_id = ? AND g.estado_pago = 'pendiente' AND p.estado <> 'cancelada'`).get(id).n;
  if (prem) throw new ErrorHttp('Tienes premios pendientes de entrega. Reclámalos antes de eliminar tu cuenta.', 409);
  db.transaction(() => {
    const pend = db.prepare("SELECT id FROM pagos WHERE jugador_id = ? AND estado = 'pendiente'").get(id);
    if (pend) {
      db.prepare("UPDATE pagos SET estado = 'cancelado', resuelto_en = datetime('now'), visto = 1 WHERE id = ?").run(pend.id);
      db.prepare("DELETE FROM partida_cartones WHERE pago_id = ? AND estado = 'pendiente'").run(pend.id);
    }
    col.liberarTodos(id, 'cuenta_eliminada'); // al eliminar su cuenta, sus cartones vuelven a estar disponibles
    db.prepare("UPDATE jugadores SET eliminado_en = datetime('now') WHERE id = ?").run(id);
    db.prepare('DELETE FROM sesiones_jugador WHERE jugador_id = ?').run(id);
  })();
}
// ---- Acciones del administrador ----
function pagadosEnPartidaSinTerminar(id) {
  return db.prepare(`SELECT COUNT(*) n FROM partida_cartones pc JOIN partidas p ON p.id = pc.partida_id
    WHERE pc.jugador_id = ? AND pc.estado = 'confirmado' AND p.estado IN ('abierta','apuestas_cerradas','en_juego','pausada','bingo')`).get(id).n;
}
const MSG_ACTIVA = 'Este jugador tiene cartones pagados en una partida que no ha terminado. Espera a que termine o cancélala (y gestiona la devolución) antes de continuar.';
// Bloquear (reversible): no puede ingresar ni participar; su cuenta se conserva; sus cartones vuelven a estar disponibles.
function bloquear(id, valor, admin) {
  const j = db.prepare('SELECT id, eliminado_en FROM jugadores WHERE id = ?').get(id);
  if (!j || j.eliminado_en) throw new ErrorHttp('Jugador no encontrado.', 404);
  if (!valor) { db.prepare('UPDATE jugadores SET bloqueado = 0 WHERE id = ?').run(id); return { liberados: 0 }; }
  if (pagadosEnPartidaSinTerminar(id)) throw new ErrorHttp(MSG_ACTIVA, 409);
  return db.transaction(() => {
    const p = db.prepare("SELECT id FROM pagos WHERE jugador_id = ? AND estado = 'pendiente'").get(id);
    if (p) { require('./compras').liberarDeJugador(id, admin); }
    db.prepare('UPDATE jugadores SET bloqueado = 1 WHERE id = ?').run(id);
    return { liberados: col.liberarTodos(id, 'bloqueado', admin) };
  })();
}
// Eliminar (definitivo): no puede volver a ingresar con esa cuenta; sus cartones quedan disponibles; el historial se conserva.
function eliminarPorAdmin(id, admin) {
  const j = db.prepare('SELECT id, eliminado_en FROM jugadores WHERE id = ?').get(id);
  if (!j || j.eliminado_en) throw new ErrorHttp('Jugador no encontrado.', 404);
  if (pagadosEnPartidaSinTerminar(id)) throw new ErrorHttp(MSG_ACTIVA, 409);
  if (db.prepare("SELECT COUNT(*) n FROM devoluciones WHERE jugador_id = ? AND estado = 'pendiente'").get(id).n) throw new ErrorHttp('Tiene una devolución de dinero pendiente: regístrala antes de eliminar la cuenta.', 409);
  return db.transaction(() => {
    require('./compras').liberarDeJugador(id, admin);
    const liberados = col.liberarTodos(id, 'cuenta_eliminada', admin);
    db.prepare("UPDATE jugadores SET eliminado_en = datetime('now') WHERE id = ?").run(id);
    db.prepare('DELETE FROM sesiones_jugador WHERE jugador_id = ?').run(id);
    return { liberados };
  })();
}
module.exports = { COOKIE, DIAS, registrar, porToken, porId, codigo, entrar, cerrarSesion, guardarCapital, eliminarCuenta, bloquear, eliminarPorAdmin };

