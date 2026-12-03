// API del panel administrador. Todo (salvo el login) exige sesión de administrador.
const express = require('express');
const db = require('../database');
const auth = require('../services/auth');
const cfg = require('../services/config');
const audit = require('../services/auditoria');
const { dashboard } = require('../services/estadisticas');
const { requiereAdmin, soloJson } = require('../middleware/auth');
const compras = require('../services/compras');
const eventos = require('../services/eventos');
const { ErrorHttp } = require('../utils/errores');
const juego = require('../services/juego');
const premios = require('../services/premios');
const caja = require('../services/caja');
const hist = require('../services/historial');
const P = require('../services/partidas');
const jug = require('../services/jugadores');
const dev = require('../services/devoluciones');
const col = require('../services/coleccion');

const r = express.Router();
r.use(soloJson);
const io = (req) => req.app.get('io');
const avisarAdmins = (req) => io(req).to('admins').emit('estadisticas');
const NOM = "TRIM(j.nombre || ' ' || COALESCE(j.apellido, ''))";
const ocultos = (req) => req.query.ocultos === '1';

r.post('/login', async (req, res) => {
  const out = await auth.login(req.body?.usuario, req.body?.password, req.ip);
  if (out.error) return res.status(out.codigo).json({ error: out.error });
  res.cookie(auth.COOKIE, out.token, { httpOnly: true, sameSite: 'lax', secure: req.secure, maxAge: 12 * 3600 * 1000, path: '/' });
  audit.registrar(out.admin.usuario, 'login', null, req.ip);
  res.json({ ok: true, admin: out.admin });
});

r.use(requiereAdmin);

r.post('/logout', (req, res) => {
  auth.cerrarSesion(auth.parseCookies(req.headers.cookie)[auth.COOKIE]);
  res.clearCookie(auth.COOKIE, { path: '/' });
  audit.registrar(req.admin.usuario, 'logout', null, req.ip);
  res.json({ ok: true });
});
r.get('/me', (req, res) => res.json(req.admin));
r.get('/dashboard', (req, res) => res.json(dashboard(io(req))));

// ---- Cartones (por partida) ----
function partidaParam(req) {
  const n = Number(req.query.partida);
  return (Number.isInteger(n) && db.prepare('SELECT * FROM partidas WHERE numero = ?').get(n)) || P.abierta('normal');
}
const CAT = `SELECT c.numero, c.numeros, c.estado AS bloq, co.jugador_id AS dueno, u.estado AS uso, u.partida_numero AS partida, u.modalidad,
  TRIM(j.nombre || ' ' || COALESCE(j.apellido, '')) AS jugador, j.id AS jid FROM cartones c LEFT JOIN coleccion co ON co.carton_numero = c.numero
  LEFT JOIN cartones_en_uso u ON u.carton_numero = c.numero LEFT JOIN jugadores j ON j.id = COALESCE(co.jugador_id, u.jugador_id)`;
// Categorías: jugando = pagado en una partida sin terminar · reservado = en la colección de un jugador (sin jugar), pago por confirmar o apartado por el administrador · disponible
const categoria = (c) => (c.uso === 'confirmado' ? 'jugando' : (c.dueno || c.uso || c.bloq === 'bloqueado') ? 'reservado' : 'disponible');
r.get('/cartones', (req, res) => {
  const v = compras.liberarVencidos();
  if (v.length) eventos.tras(io(req), v.map((x) => x.jugador_id));
  if (req.query.partida) { // vista antigua por partida
    const p = partidaParam(req);
    return res.json(db.prepare(`SELECT c.numero, CASE WHEN c.estado = 'bloqueado' THEN 'bloqueado' WHEN pc.estado IS NOT NULL THEN pc.estado ELSE 'disponible' END AS estado,
      pc.jugador_id, ${NOM} AS jugador FROM cartones c LEFT JOIN partida_cartones pc ON pc.carton_numero = c.numero AND pc.partida_id = ?
      LEFT JOIN jugadores j ON j.id = pc.jugador_id ORDER BY c.numero`).all(p.id));
  }
  res.json(db.prepare(`${CAT} ORDER BY c.numero`).all().map((c) => ({
    numero: c.numero, estado: categoria(c), jugador: categoria(c) === 'disponible' ? null : (c.bloq === 'bloqueado' && !c.jugador ? 'Apartado por el administrador' : c.jugador), partida: c.partida || null,
  })));
});
r.get('/cartones/:n', (req, res) => {
  const n = Number(req.params.n);
  if (req.query.partida) {
    const p = partidaParam(req);
    const c = Number.isInteger(n) && db.prepare(`SELECT c.numero, c.numeros, CASE WHEN c.estado = 'bloqueado' THEN 'bloqueado' WHEN pc.estado IS NOT NULL THEN pc.estado ELSE 'disponible' END AS estado,
      ${NOM} AS jugador FROM cartones c LEFT JOIN partida_cartones pc ON pc.carton_numero = c.numero AND pc.partida_id = ?
      LEFT JOIN jugadores j ON j.id = pc.jugador_id WHERE c.numero = ?`).get(p.id, n);
    if (!c) return res.status(404).json({ error: 'Cartón no encontrado.' });
    return res.json({ ...c, numeros: JSON.parse(c.numeros), partida: p.numero });
  }
  const c = Number.isInteger(n) && db.prepare(`${CAT} WHERE c.numero = ?`).get(n);
  if (!c) return res.status(404).json({ error: 'Cartón no encontrado.' });
  res.json({ numero: c.numero, numeros: JSON.parse(c.numeros), estado: categoria(c), jugador: c.jugador || null, partida: c.partida || null, bloqueado: c.bloq === 'bloqueado' });
});
r.post('/cartones/:n/bloqueo', (req, res) => {
  const n = Number(req.params.n), bloquear = req.body?.bloqueado === true;
  const c = Number.isInteger(n) && db.prepare('SELECT estado FROM cartones WHERE numero = ?').get(n);
  if (!c) throw new ErrorHttp('Cartón no encontrado.', 404);
  if (bloquear && (db.prepare('SELECT 1 FROM cartones_en_uso WHERE carton_numero = ?').get(n) || db.prepare('SELECT 1 FROM coleccion WHERE carton_numero = ?').get(n))) throw new ErrorHttp('Solo se puede apartar un cartón disponible (sin dueño, sin reservas ni compras).', 409);
  const de = bloquear ? 'disponible' : 'bloqueado', a = bloquear ? 'bloqueado' : 'disponible';
  if (db.prepare('UPDATE cartones SET estado = ? WHERE numero = ? AND estado = ?').run(a, n, de).changes !== 1) throw new ErrorHttp(bloquear ? 'Ese cartón ya está bloqueado.' : 'Ese cartón no está bloqueado.', 409);
  audit.registrar(req.admin.usuario, bloquear ? 'bloquear_carton' : 'desbloquear_carton', n, req.ip);
  eventos.tras(io(req));
  res.json({ ok: true });
});

// ---- Jugadores: nombre completo, código, conexión y cartones ----
r.get('/jugadores', (req, res) => {
  const q = String(req.query.q || '').trim().toLowerCase(), sala = (id) => (io(req).sockets.adapter.rooms.get('j:' + id)?.size || 0) > 0;
  const filas = db.prepare(`SELECT j.id, ${NOM} AS nombre, j.bloqueado, j.creado_en, j.eliminado_en,
    (SELECT COALESCE(SUM(total), 0) FROM pagos p WHERE p.jugador_id = j.id AND p.estado = 'confirmado') - (SELECT COALESCE(SUM(monto), 0) FROM devoluciones d WHERE d.jugador_id = j.id AND d.estado = 'realizada') AS pagado
    FROM jugadores j WHERE ${req.query.eliminados === '1' ? 'j.eliminado_en IS NOT NULL' : 'j.eliminado_en IS NULL'} ORDER BY j.id DESC`).all().map((j) => {
    const cartones = col.lista(j.id).map((c) => ({ n: c.numero, estado: c.estado, partida: c.partida }))
      .concat(db.prepare("SELECT carton_numero n, estado, partida_numero partida FROM cartones_en_uso WHERE jugador_id = ? AND estado = 'pendiente' ORDER BY carton_numero").all(j.id));
    return { ...j, codigo: 'J-' + String(j.id).padStart(4, '0'), conectado: sala(j.id), cartones: cartones.length, cartones_lista: cartones.sort((a, b) => a.n - b.n) };
  });
  res.json(q ? filas.filter((j) => j.nombre.toLowerCase().includes(q) || j.codigo.toLowerCase().includes(q)) : filas);
});
r.post('/jugadores/:id/bloqueo', (req, res) => {
  const id = Number(req.params.id);
  if (typeof req.body?.bloqueado !== 'boolean') throw new ErrorHttp('Indica si se bloquea o se desbloquea.');
  const out = jug.bloquear(id, req.body.bloqueado, req.admin.usuario);
  audit.registrar(req.admin.usuario, req.body.bloqueado ? 'bloquear_jugador' : 'desbloquear_jugador', `${id} · cartones liberados: ${out.liberados}`, req.ip);
  eventos.tras(io(req), [id]);
  res.json({ ok: true, ...out });
});
r.post('/jugadores/:id/eliminar', (req, res) => {
  if (req.body?.confirmar !== true) throw new ErrorHttp('Confirma que quieres eliminar este jugador.');
  const id = Number(req.params.id), out = jug.eliminarPorAdmin(id, req.admin.usuario);
  audit.registrar(req.admin.usuario, 'eliminar_jugador', `${id} · cartones liberados: ${out.liberados}`, req.ip);
  eventos.tras(io(req), [id]);
  res.json({ ok: true, ...out });
});

// ---- Pagos ----
r.get('/pagos', (req, res) => {
  const f = ['pendiente', 'resueltos', 'todos'].includes(req.query.estado) ? req.query.estado : 'pendiente';
  const v = compras.liberarVencidos();
  if (v.length) eventos.tras(io(req), v.map((x) => x.jugador_id));
  res.json(compras.listar(f, ocultos(req)));
});
r.get('/pagos/:id', (req, res) => {
  const p = compras.obtenerPago(Number(req.params.id));
  if (!p) throw new ErrorHttp('Solicitud no encontrada.', 404);
  res.json(p);
});
r.post('/pagos/:id/confirmar', (req, res) => {
  const p = compras.confirmar(Number(req.params.id), req.admin.usuario);
  audit.registrar(req.admin.usuario, 'confirmar_pago', `pago ${p.id} · ${p.jugador} · partida ${p.partida_numero} · cartones ${p.cartones.join(',')} · $${p.total}`, req.ip);
  eventos.tras(io(req), [p.jugador_id]);
  res.json({ ok: true, pago: p });
});
r.post('/pagos/:id/rechazar', (req, res) => {
  const p = compras.rechazar(Number(req.params.id), req.admin.usuario);
  audit.registrar(req.admin.usuario, 'rechazar_pago', `pago ${p.id} · ${p.jugador} · cartones ${p.cartones.join(',')}`, req.ip);
  eventos.tras(io(req), [p.jugador_id]);
  res.json({ ok: true, pago: p });
});

// ---- Diseño de la pantalla principal ----
r.get('/estilo', (req, res) => res.json({ ...cfg.infoEstilo(), disponibles: cfg.ESTILOS }));
r.post('/estilo', (req, res) => {
  const estilo = req.body?.estilo;
  if (!Object.prototype.hasOwnProperty.call(cfg.ESTILOS, estilo)) return res.status(400).json({ error: 'Estilo no válido.' });
  cfg.guardar('estilo_pantalla', estilo, req.admin.usuario);
  audit.registrar(req.admin.usuario, 'cambiar_estilo', estilo, req.ip);
  const info = cfg.infoEstilo();
  io(req).emit('cambiar-estilo-pantalla', { estilo, nombre: info.nombre, cambiado_en: info.cambiado_en });
  avisarAdmins(req);
  res.json({ ok: true, ...info, mensaje: `El estilo ${info.nombre} ha sido activado correctamente.` });
});

// ---- Configuración ----
const entero = (min, max) => (v) => Number.isInteger(v) && v >= min && v <= max;
const texto = (max) => (v) => typeof v === 'string' && v.length <= max;
const bool = (v) => typeof v === 'boolean';
const VALIDAR = {
  precio_carton: entero(0, 10000000), garita_fija: entero(0, 10000000), max_cartones_jugador: entero(1, 100), reserva_minutos: entero(1, 240),
  pct_terna: entero(0, 100), pct_bingo: entero(0, 100), garita_pct: entero(0, 100), vol_numeros: entero(0, 100), vol_ganadores: entero(0, 100),
  pausa_terna_segundos: entero(0, 60), gracia_bingo_segundos: entero(5, 120), voz_numeros_activa: bool, voz_ganadores_activa: bool, voz_activa: bool,
  velocidad_segundos: (v) => typeof v === 'number' && v >= 1 && v <= 10 && Number.isInteger(v * 2),
  patron_bingo: (v) => Object.prototype.hasOwnProperty.call(cfg.PATRONES, v),
  ganga_activa: bool, ganga_nombre: texto(80), ganga_precio: entero(0, 10000000), ganga_garita: entero(0, 10000000),
  voz_numeros_nombre: texto(120), voz_ganadores_nombre: texto(120),
  ganga_descripcion: texto(300), ganga_condiciones: texto(300), ganga_valor: entero(0, 1000000000), ganga_tipo: (v) => ['dinero', 'objeto'].includes(v),
  reservas_activa: bool, reserva_precio: entero(0, 10000000), reserva_max: entero(0, 100),
};
r.get('/configuracion', (req, res) => res.json({ config: cfg.obtenerTodo(), patrones: cfg.PATRONES }));
r.put('/configuracion', (req, res) => {
  const cambios = req.body || {}, claves = Object.keys(cambios);
  if (!claves.length) return res.status(400).json({ error: 'No hay cambios.' });
  for (const k of claves) {
    if (!VALIDAR[k]) return res.status(400).json({ error: `Ajuste desconocido: ${k}` });
    if (!VALIDAR[k](cambios[k])) return res.status(400).json({ error: `Valor no válido para ${k}.` });
  }
  if ('pct_terna' in cambios || 'pct_bingo' in cambios) {
    if (!('pct_terna' in cambios && 'pct_bingo' in cambios) || cambios.pct_terna + cambios.pct_bingo !== 100) return res.status(400).json({ error: 'Los porcentajes de terna y bingo deben sumar exactamente 100 %.' });
  }
  db.transaction(() => { for (const k of claves) cfg.guardar(k, typeof cambios[k] === 'string' ? cambios[k].trim() : cambios[k], req.admin.usuario); })();
  audit.registrar(req.admin.usuario, 'configuracion', JSON.stringify(cambios), req.ip);
  juego.emitir(); // aplica velocidad/voces sin reiniciar
  res.json({ ok: true, config: cfg.obtenerTodo() });
});
// Probar una voz en el televisor (solo suena si la pantalla ya activó el sonido).
r.post('/voz/probar', (req, res) => {
  const rol = req.body?.rol, c = cfg.obtenerTodo();
  const t = { numero: 'Be, doce', ganador: '¡Atención! Pedro ha conseguido TERNA.', ganga: juego.fraseGanga(c.ganga_nombre || 'una lavadora', Number(c.ganga_valor) || 0) }[rol];
  if (!t) throw new ErrorHttp('Voz no válida.');
  io(req).to('pantallas').emit('probar-voz', { rol: rol === 'numero' ? 'numero' : 'ganador', texto: t });
  res.json({ ok: true, pantallas: io(req).sockets.adapter.rooms.get('pantallas')?.size || 0 });
});

// ---- Partidas: cerrar compras, iniciar, pausar, reanudar, terminar, cancelar ----
const accion = (ruta, fn) => r.post(ruta, (req, res) => { const p = fn(req.admin.usuario, req.body || {}); eventos.tras(io(req)); res.json({ ok: true, partida: p || null }); });
const pid = (b) => (Number.isInteger(b.partida_id) ? b.partida_id : undefined);
accion('/partida/cerrar-compras', (u, b) => juego.cerrarCompras(u, pid(b)));
accion('/partida/cerrar-apuestas', (u, b) => juego.cerrarCompras(u, pid(b))); // nombre anterior
accion('/partida/iniciar', (u, b) => juego.iniciar(u, pid(b)));
accion('/partida/pausar', (u) => juego.pausar(u));
accion('/partida/reanudar', (u) => juego.reanudar(u));
accion('/partida/terminar', (u) => juego.terminar(u));
r.get('/partidas/:id/reembolso', (req, res) => res.json(juego.reembolsoVista(Number(req.params.id))));
r.post('/partida/cancelar', (req, res) => {
  const out = juego.cancelar(req.admin.usuario, req.body?.partida_id, req.body?.opcion);
  eventos.tras(io(req));
  res.json({ ok: true, ...out });
});
r.post('/ganga/activar', (req, res) => { const p = juego.activarGanga(req.admin.usuario); eventos.tras(io(req)); res.json({ ok: true, partida: p }); });
r.post('/ganga/desactivar', (req, res) => { const p = juego.desactivarGanga(req.admin.usuario); eventos.tras(io(req)); res.json({ ok: true, partida: p }); });
// Cuándo se activó, cuándo se desactivó y quién ganó.
r.get('/ganga/historial', (req, res) => res.json(db.prepare(`SELECT l.id, l.evento, l.detalle, l.creado_por, l.creado_en, pa.numero AS partida FROM premios_especiales_log l LEFT JOIN partidas pa ON pa.id = l.partida_id ORDER BY l.id DESC LIMIT 300`).all()));

function infoPartida(p) {
  if (!p) return null;
  const bolas = juego.bolasDe(p.id), c = cfg.obtenerTodo(), e = juego.proyeccion(p);
  const conf = db.prepare("SELECT COUNT(*) n, COUNT(DISTINCT jugador_id) j FROM partida_cartones WHERE partida_id = ? AND estado = 'confirmado'").get(p.id);
  const res_ = db.prepare("SELECT COUNT(*) n FROM partida_cartones WHERE partida_id = ?").get(p.id).n;
  const pend = db.prepare("SELECT COUNT(*) n, COALESCE(SUM(total), 0) t FROM pagos WHERE partida_id = ? AND estado = 'pendiente'").get(p.id);
  return {
    id: p.id, numero: p.numero, estado: p.estado, etiqueta: P.ETIQUETAS[p.estado], modalidad: p.modalidad, premio_nombre: p.premio_nombre, repite_de: p.repite_de, cancelacion: p.cancelacion,
    bolas: bolas.length, ultima: bolas.at(-1) ?? null, patron: p.modalidad === 'tabla_llena' ? 'Tabla llena (cartón completo)' : cfg.ETIQUETA_BINGO,
    iniciada_en: p.iniciada_en, cerrada_en: p.cerrada_en, finalizada_en: p.finalizada_en, cancelada_en: p.cancelada_en,
    congelada: p.fondo_premios != null, cartones: p.fondo_premios != null && p.cartones_jugando != null ? p.cartones_jugando : conf.n, cartones_reservados: res_, jugadores: conf.j,
    pagos_pendientes: pend.n, dinero_pendiente: pend.t, sobrante: p.sobrante_terna + p.sobrante_bingo, ...e,
  };
}
r.get('/inicio', (req, res) => {
  const v = compras.liberarVencidos();
  if (v.length) eventos.tras(io(req), v.map((x) => x.jugador_id));
  const ab = P.abierta('normal'), act = P.activa(), ga = P.abierta('tabla_llena'), mostrar = act || P.ultimaTerminada() || ab, c = cfg.obtenerTodo();
  const g = (tipo) => premios.listar({ tipo }).filter((x) => x.estado_pago === 'pendiente' || x.partida === mostrar.numero);
  const sala = (n) => io(req).sockets.adapter.rooms.get(n)?.size || 0;
  const nums = new Set([ab.numero, ga?.numero, P.cerrada()?.numero].filter(Boolean));
  res.json({
    actual: infoPartida(act || (['finalizada', 'cancelada'].includes(mostrar.estado) ? mostrar : null)), proxima: infoPartida(ab), ganga: infoPartida(ga),
    ganga_config: { activa: c.ganga_activa !== 'false', nombre: c.ganga_nombre, precio: Number(c.ganga_precio), garita: Number(c.ganga_garita) },
    pagos_pendientes: compras.listar('pendiente'), pagos_confirmados: compras.listar('resueltos').filter((p) => p.estado === 'confirmado' && nums.has(p.partida_numero)),
    ganadores: { terna: g('terna'), bingo: g('bingo') }, premios: premios.resumen(), caja_abierta: !!caja.abierta(), devoluciones_pendientes: dev.listar('pendiente'),
    conexiones: { pantallas: sala('pantallas'), jugadores: sala('jugadores') },
  });
});
function resultadoCorto(p) {
  if (p.estado === 'cancelada') return p.cancelacion === 'reembolso' ? 'Cancelada (reembolso)' : p.cancelacion === 'repetida' ? 'Cancelada (se repitió)' : p.cancelacion === 'desactivada' ? 'Tabla Llena desactivada' : 'Cancelada';
  if (p.estado === 'finalizada') {
    const g = db.prepare(`SELECT DISTINCT ${NOM} AS n FROM ganadores g JOIN jugadores j ON j.id = g.jugador_id WHERE g.partida_id = ? AND g.tipo = 'bingo'`).all(p.id).map((x) => x.n);
    return g.length ? 'Bingo: ' + g.join(', ') : 'Sin ganador de bingo';
  }
  return P.ETIQUETAS[p.estado];
}
// Historial de partidas: número, fecha, estado, cartones vendidos, recaudo, bolas, ganadores, premios entregados y resultado.
r.get('/partidas', (req, res) => {
  res.json(db.prepare('SELECT id FROM partidas WHERE archivado = ? ORDER BY numero DESC LIMIT 300').all(ocultos(req) ? 1 : 0).map((x) => {
    const row = P.porId(x.id), p = infoPartida(row);
    return {
      ...p, fecha: row.iniciada_en || row.cerrada_en || row.creada_en, resultado: resultadoCorto(row),
      ganadores: db.prepare('SELECT COUNT(*) n FROM ganadores WHERE partida_id = ?').get(p.id).n,
      premios_entregados: db.prepare("SELECT COALESCE(SUM(premio), 0) t FROM ganadores WHERE partida_id = ? AND estado_pago = 'pagado'").get(p.id).t,
    };
  }));
});
// Recibo de la partida: jugadores, cartones, pagos, premios y resultado. Solo pertenece a esa partida.
r.get('/partidas/:id', (req, res) => {
  const p = P.porId(Number(req.params.id));
  if (!p) throw new ErrorHttp('Partida no encontrada.', 404);
  const filas = db.prepare(`SELECT pc.jugador_id, pc.pago_id, pc.carton_numero n, p2.total, ${NOM} AS nombre FROM partida_cartones pc JOIN pagos p2 ON p2.id = pc.pago_id
    JOIN jugadores j ON j.id = pc.jugador_id WHERE pc.partida_id = ? AND pc.estado = 'confirmado' ORDER BY pc.jugador_id, pc.carton_numero`).all(p.id);
  const por = new Map();
  for (const f of filas) {
    const x = por.get(f.jugador_id) || { jugador_id: f.jugador_id, nombre: f.nombre, codigo: 'J-' + String(f.jugador_id).padStart(4, '0'), cartones: [], pagos: new Map() };
    x.cartones.push(f.n); x.pagos.set(f.pago_id, f.total); por.set(f.jugador_id, x);
  }
  const jugadores = [...por.values()].map((x) => ({ jugador_id: x.jugador_id, nombre: x.nombre, codigo: x.codigo, cartones: x.cartones, pagado: [...x.pagos.values()].reduce((s, t) => s + t, 0) }));
  const devs = db.prepare(`SELECT dv.monto, dv.estado, COALESCE(dv.realizada_en, dv.creado_en) AS creado_en, ${NOM} AS nombre FROM devoluciones dv JOIN jugadores j ON j.id = dv.jugador_id WHERE dv.partida_id = ? ORDER BY dv.id`).all(p.id);
  const gan = juego.ganadoresDe(p.id);
  const resultado = p.estado === 'cancelada' ? (p.cancelacion === 'reembolso' ? `Cancelada. Devoluciones: $${devs.filter((d) => d.estado === 'realizada').reduce((s, d) => s + d.monto, 0).toLocaleString('es-CO')} registradas de $${devs.reduce((s, d) => s + d.monto, 0).toLocaleString('es-CO')}.` : `Cancelada y repetida sin cobrar de nuevo (${db.prepare('SELECT numero FROM partidas WHERE repite_de = ?').get(p.id) ? 'partida #' + db.prepare('SELECT numero FROM partidas WHERE repite_de = ?').get(p.id).numero : ''}).`)
    : p.estado === 'finalizada' ? (gan.some((g) => g.tipo === 'bingo') ? `Ganador(es) de bingo: ${[...new Set(gan.filter((g) => g.tipo === 'bingo').map((g) => g.nombre))].join(', ')}.` : 'Terminó sin ganador de bingo.') : P.ETIQUETAS[p.estado];
  res.json({ ...infoPartida(p), numeros: juego.bolasDe(p.id), ganadores_lista: gan, jugadores_lista: jugadores, devoluciones: devs, resultado,
    pagos: db.prepare("SELECT COUNT(*) n, COALESCE(SUM(total), 0) t FROM pagos WHERE partida_id = ? AND estado = 'confirmado'").get(p.id) });
});

// ---- Devoluciones de dinero (el administrador las confirma a mano) ----
r.get('/devoluciones', (req, res) => res.json(dev.listar(['pendiente', 'realizada'].includes(req.query.estado) ? req.query.estado : 'todas')));
r.post('/devoluciones/:id/confirmar', (req, res) => { const d = dev.confirmar(Number(req.params.id), req.admin.usuario); eventos.tras(io(req), [d.jugador_id]); res.json({ ok: true, devolucion: d }); });

// ---- Ganadores y premios ----
r.get('/ganadores', (req, res) => res.json(premios.listar({ tipo: req.query.tipo, estado: req.query.estado, ocultos: ocultos(req) })));
r.get('/reclamaciones', (req, res) => res.json(db.prepare(`SELECT r.*, pa.numero AS partida, ${NOM} AS nombre FROM reclamaciones r
  JOIN jugadores j ON j.id = r.jugador_id JOIN partidas pa ON pa.id = r.partida_id ORDER BY r.id DESC LIMIT 200`).all()));
r.get('/premios/resumen', (req, res) => res.json(premios.resumen()));
r.post('/ganadores/:id/pagar', (req, res) => {
  const g = premios.pagar(Number(req.params.id), req.admin.usuario);
  eventos.tras(io(req), [g.jugador_id]); juego.emitir();
  res.json({ ok: true, ganador: g });
});
r.post('/premios/pagar-todos', (req, res) => {
  const ids = premios.listar({ tipo: req.body?.tipo, estado: 'pendiente' }).map((x) => x.jugador_id);
  const out = premios.pagarTodos(req.body?.tipo, req.admin.usuario, req.body?.total);
  eventos.tras(io(req), ids); juego.emitir();
  res.json({ ok: true, ...out });
});

// ---- Garita (dinero disponible y movimientos) y Caja (abrir/cerrar la jornada) ----
r.get('/garita', (req, res) => res.json(caja.garita()));
r.post('/garita/movimiento', (req, res) => { caja.movimiento(req.body?.tipo, req.body?.concepto, req.body?.monto, req.admin.usuario); avisarAdmins(req); res.json({ ok: true }); });
r.post('/caja/movimiento', (req, res) => { caja.movimiento(req.body?.tipo, req.body?.concepto, req.body?.monto, req.admin.usuario); avisarAdmins(req); res.json({ ok: true }); });
r.get('/caja', (req, res) => { const c = caja.resumen(); res.json(c.abierta ? { abierta: true, caja: c.caja } : c); }); // la caja abierta no revela el saldo: se cuenta primero
r.post('/caja/abrir', (req, res) => { caja.abrir(req.body?.inicial ?? 0, req.admin.usuario); eventos.tras(io(req)); io(req).emit('cartones-actualizados'); res.json({ ok: true }); });
r.post('/caja/verificar', (req, res) => res.json(caja.verificar(req.body?.contado, req.body?.contado_reservas ?? 0)));
r.post('/caja/cerrar', (req, res) => {
  const c = caja.cerrar(req.body?.contado, req.body?.contado_reservas ?? 0, req.admin.usuario); eventos.tras(io(req)); io(req).emit('cartones-actualizados');
  const app = req.app; setTimeout(() => app.get('io').to('admins').emit('estadisticas'), (caja.SEGUNDOS_CIERRE + 2) * 1000).unref(); // a los 2 minutos el indicador del día vuelve a cero
  res.json({ ok: true, cierre: c });
});
r.get('/caja/historial', (req, res) => res.json(caja.historial(ocultos(req))));
r.get('/auditoria', (req, res) => res.json(db.prepare('SELECT * FROM auditoria ORDER BY id DESC LIMIT 300').all()));

// ---- Limpiar historiales (ocultar con confirmación; no toca lo que el dinero necesita) ----
r.get('/historial/previa', (req, res) => res.json({ n: hist.previa(req.query.tipo) }));
r.post('/historial/limpiar', (req, res) => { const n = hist.limpiar(req.body?.tipo, req.admin.usuario); avisarAdmins(req); res.json({ ok: true, ocultados: n }); });
r.post('/historial/restaurar', (req, res) => { const n = hist.restaurar(req.body?.tipo, req.admin.usuario); avisarAdmins(req); res.json({ ok: true, restaurados: n }); });

module.exports = r;

