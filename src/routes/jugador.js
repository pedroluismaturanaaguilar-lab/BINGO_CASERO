// API del panel de jugadores. Se identifica con una cookie propia (sin contraseña).
const express = require('express');
const db = require('../database');
const cfg = require('../services/config');
const jug = require('../services/jugadores');
const compras = require('../services/compras');
const eventos = require('../services/eventos');
const juego = require('../services/juego');
const P = require('../services/partidas');
const caja = require('../services/caja');
const stats = require('../services/stats-jugador');
const auth = require('../services/auth');
const col = require('../services/coleccion');
const { soloJson } = require('../middleware/auth');
const { ErrorHttp } = require('../utils/errores');

const r = express.Router();
r.use(soloJson);
const io = (req) => req.app.get('io');
const token = (req) => auth.parseCookies(req.headers.cookie)[jug.COOKIE];
const poner = (req, res, t) => res.cookie(jug.COOKIE, t, { httpOnly: true, sameSite: 'lax', secure: req.secure, maxAge: jug.DIAS * 86400e3, path: '/' });

function requiereJugador(req, res, next) {
  const j = jug.porToken(token(req));
  if (!j) return res.status(401).json({ error: 'Primero escribe tu nombre para entrar.' });
  if (j.bloqueado) return res.status(403).json({ error: 'Tu cuenta está bloqueada. Habla con el administrador.', bloqueado: true }); // una cuenta bloqueada no puede ingresar
  req.jugador = j;
  next();
}
const publico = (j) => ({ id: j.id, codigo: j.codigo, nombre: j.nombre_completo, bloqueado: !!j.bloqueado });
function limpiarVencidos(req) {
  const v = compras.liberarVencidos();
  if (v.length) eventos.tras(io(req), v.map((x) => x.jugador_id));
}
// Límite simple contra registros/ingresos en masa: 60 por hora desde una misma IP.
const intentos = new Map();
function limite(ip) {
  const ahora = Date.now(), x = intentos.get(ip);
  if (!x || ahora - x.desde > 3600e3) { intentos.set(ip, { n: 1, desde: ahora }); return true; }
  return ++x.n <= 60;
}

r.post('/registro', (req, res) => {
  const actual = jug.porToken(token(req));
  if (actual) return res.json({ ok: true, jugador: publico(actual), existente: true }); // no duplica registros
  if (!limite(req.ip)) throw new ErrorHttp('Demasiados intentos desde este dispositivo. Intenta más tarde.', 429);
  const { token: t, jugador } = jug.registrar(req.body?.nombre, req.body?.apellido, req.body?.capital);
  poner(req, res, t);
  io(req).to('admins').emit('estadisticas');
  res.json({ ok: true, jugador: publico(jugador) });
});
// Volver a entrar a la cuenta anterior: nombre + apellido + código. No crea una cuenta nueva.
r.post('/entrar', (req, res) => {
  if (!limite(req.ip)) throw new ErrorHttp('Demasiados intentos desde este dispositivo. Intenta más tarde.', 429);
  const { token: t, jugador } = jug.entrar(req.body?.codigo, req.body?.nombre, req.body?.apellido);
  poner(req, res, t);
  io(req).to('admins').emit('estadisticas');
  res.json({ ok: true, jugador: publico(jugador) });
});
// Cerrar sesión: solo cierra el acceso. Las compras, cartones y comprobantes se conservan.
r.post('/salir', (req, res) => {
  jug.cerrarSesion(token(req));
  res.clearCookie(jug.COOKIE, { path: '/' });
  io(req).to('admins').emit('estadisticas');
  res.json({ ok: true });
});
// Cerrar y eliminar la cuenta: se puede registrar de nuevo; los registros de administración se conservan.
r.post('/eliminar-cuenta', requiereJugador, (req, res) => {
  if (req.body?.confirmar !== true) throw new ErrorHttp('Confirma que quieres eliminar tu cuenta.');
  jug.eliminarCuenta(req.jugador.id);
  res.clearCookie(jug.COOKIE, { path: '/' });
  eventos.tras(io(req));
  res.json({ ok: true });
});

r.get('/yo', requiereJugador, (req, res) => {
  limpiarVencidos(req);
  const j = jug.porId(req.jugador.id), ab = P.abierta('normal'), ga = P.abierta('tabla_llena'), act = P.activa();
  res.json({
    jugador: publico(j), config: cfg.configPublica(),
    compra: {
      caja_abierta: !!caja.abierta(), mensaje_caja: compras.MSG_CAJA, partida: ab.numero, hay_en_curso: !!act,
      etiqueta: act ? `Hay una partida en curso (#${act.numero}). Tu compra es para la siguiente: partida #${ab.numero}.` : `Estás comprando para la partida #${ab.numero}.`,
      ganga: ga ? { numero: ga.numero, nombre: ga.premio_nombre, precio: ga.precio_carton } : null,
    },
    ...compras.avisoPendiente(j.id), juego: juego.juegoDeJugador(j.id),
  });
});

// Cartones tal como los ve un jugador al elegir: disponible · reservado por otro (pago por confirmar) · ocupado (de otro jugador) · tuyo.
r.get('/cartones', (req, res) => {
  limpiarVencidos(req);
  const yo = jug.porToken(token(req))?.id;
  res.json(db.prepare(`SELECT c.numero, c.estado AS bloq, co.jugador_id AS dueno, u.estado AS uso, u.jugador_id AS ujug FROM cartones c
    LEFT JOIN coleccion co ON co.carton_numero = c.numero LEFT JOIN cartones_en_uso u ON u.carton_numero = c.numero ORDER BY c.numero`).all().map((c) => {
    if (yo && c.dueno === yo) return { numero: c.numero, estado: c.uso === 'pendiente' ? 'pendiente' : 'confirmado', mio: true };
    if (yo && c.ujug === yo && c.uso === 'pendiente') return { numero: c.numero, estado: 'pendiente', mio: true };
    const e = c.bloq === 'bloqueado' || c.dueno ? 'ocupado' : c.uso === 'pendiente' ? 'pendiente' : c.uso ? 'ocupado' : 'disponible';
    return { numero: c.numero, estado: e, mio: false };
  }));
});
r.get('/cartones/:n', requiereJugador, (req, res) => {
  const n = Number(req.params.n);
  const c = Number.isInteger(n) && db.prepare(`SELECT c.numero, c.numeros, c.estado AS bloq, co.jugador_id AS dueno, u.estado AS uso, u.jugador_id AS ujug FROM cartones c
    LEFT JOIN coleccion co ON co.carton_numero = c.numero LEFT JOIN cartones_en_uso u ON u.carton_numero = c.numero WHERE c.numero = ?`).get(n);
  if (!c) throw new ErrorHttp('Cartón no encontrado.', 404);
  const mio = c.dueno === req.jugador.id || (c.ujug === req.jugador.id && c.uso === 'pendiente');
  if (!mio && (c.bloq === 'bloqueado' || c.dueno || c.uso)) throw new ErrorHttp('Este cartón ya está ocupado.', 403);
  res.json({ numero: c.numero, numeros: JSON.parse(c.numeros), mio, estado: c.uso === 'pendiente' ? 'pendiente' : c.uso === 'confirmado' ? 'confirmado' : mio ? 'reservado' : 'disponible' });
});

// ---- Mi colección: los cartones comprados se conservan hasta que yo los libere o elimine ----
r.get('/coleccion', requiereJugador, (req, res) => {
  limpiarVencidos(req);
  res.json({ cartones: col.lista(req.jugador.id), precio: cfg.configPublica().precio_carton, caja_abierta: !!caja.abierta() });
});
r.post('/coleccion/liberar', requiereJugador, (req, res) => {
  const n = col.liberar(req.jugador.id, req.body?.cartones, req.body?.accion === 'eliminar' ? 'eliminado' : 'liberado');
  eventos.tras(io(req), [req.jugador.id]);
  res.json({ ok: true, liberados: n });
});

// ---- Reservar cartones (voluntario y de pago): los cartones de mi colección quedan reservados para mí ----
r.get('/reservas', requiereJugador, (req, res) => {
  limpiarVencidos(req);
  const c = cfg.obtenerTodo(), lista = col.lista(req.jugador.id);
  res.json({
    activa: c.reservas_activa !== 'false', precio: Number(c.reserva_precio), max: Number(c.reserva_max), caja_abierta: !!caja.abierta(), mensaje_caja: compras.MSG_CAJA,
    cartones: lista.map((x) => ({ numero: x.numero, reservado: x.reservado, estado: x.estado })), reservados: lista.filter((x) => x.reservado).length,
    pendiente: db.prepare("SELECT COUNT(*) n FROM pagos WHERE jugador_id = ? AND estado = 'pendiente' AND tipo = 'reserva'").get(req.jugador.id).n > 0,
  });
});
r.post('/reservar', requiereJugador, (req, res) => {
  const id = compras.crearReserva(req.jugador.id, req.body?.cartones), p = compras.obtenerPago(id);
  eventos.tras(io(req), [req.jugador.id]);
  io(req).to('admins').emit('pago-nuevo', { jugador: p.jugador, cantidad: p.cantidad, total: p.total, partida: null });
  res.json({ ok: true, pago: { id, total: p.total, cantidad: p.cantidad } });
});
// Cambiar un cartón mío por otro disponible.
r.post('/coleccion/cambiar', requiereJugador, (req, res) => {
  col.cambiar(req.jugador.id, Number(req.body?.de), Number(req.body?.a));
  eventos.tras(io(req), [req.jugador.id]);
  res.json({ ok: true });
});

r.post('/compra', requiereJugador, (req, res) => {
  const id = compras.crearSolicitud(req.jugador.id, req.body?.cartones, req.body?.modalidad === 'tabla_llena' ? 'tabla_llena' : 'normal');
  const p = compras.obtenerPago(id);
  eventos.tras(io(req), [req.jugador.id]);
  io(req).to('admins').emit('pago-nuevo', { jugador: p.jugador, cantidad: p.cantidad, total: p.total, partida: p.partida_numero });
  res.json({ ok: true, pago: { id, total: p.total, cantidad: p.cantidad, partida: p.partida_numero } });
});
r.post('/compra/cancelar', requiereJugador, (req, res) => {
  compras.cancelar(req.jugador.id);
  eventos.tras(io(req), [req.jugador.id]);
  res.json({ ok: true });
});
r.post('/aviso/visto', requiereJugador, (req, res) => {
  db.prepare('UPDATE pagos SET visto = 1 WHERE id = ? AND jugador_id = ?').run(Number(req.body?.id), req.jugador.id);
  res.json({ ok: true });
});
r.get('/comprobantes', requiereJugador, (req, res) => res.json(compras.comprobantes(req.jugador.id)));
r.get('/comprobante/:id', requiereJugador, (req, res) => {
  const p = compras.obtenerPago(Number(req.params.id));
  if (!p || p.jugador_id !== req.jugador.id) throw new ErrorHttp('Comprobante no encontrado.', 404);
  res.json({ id: p.id, tipo: p.tipo, comprobante: p.comprobante, jugador: p.jugador, partida: p.partida_numero, modalidad: p.modalidad, premio: p.premio_nombre, cartones: p.cartones, cantidad: p.cantidad, precio_unitario: p.precio_unitario, total: p.total, estado: p.estado, fecha: p.creado_en, resuelto_en: p.resuelto_en });
});

// ---- Juego ----
r.post('/modo', requiereJugador, (req, res) => res.json({ ok: true, modo: juego.cambiarModo(req.jugador.id, req.body?.modo) }));
r.post('/marcar', requiereJugador, (req, res) => {
  const marcas = juego.marcar(req.jugador.id, Number(req.body?.carton), Number(req.body?.numero), req.body?.marcado !== false);
  res.json({ ok: true, marcas });
});
r.post('/reclamar', requiereJugador, (req, res) => {
  const out = juego.reclamar(req.jugador.id, Number(req.body?.carton), req.body?.tipo);
  res.json({ ok: out.ok, mensaje: out.mensaje, duplicada: !!out.duplicada });
});

// ---- Estadísticas ----
r.get('/estadisticas', requiereJugador, (req, res) => res.json(stats.estadisticas(req.jugador.id)));
r.post('/capital', requiereJugador, (req, res) => {
  jug.guardarCapital(req.jugador.id, req.body?.capital);
  res.json({ ok: true, ...stats.estadisticas(req.jugador.id) });
});
module.exports = r;

