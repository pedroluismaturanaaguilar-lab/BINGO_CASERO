// Autenticación del administrador: contraseña con bcrypt, sesiones guardadas en la base de datos.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const db = require('../database');
const cfg = require('../config');

const COOKIE = 'bingo_admin';
const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');

function parseCookies(header) {
  const o = {};
  for (const par of (header || '').split(';')) {
    const i = par.indexOf('=');
    if (i > 0) o[par.slice(0, i).trim()] = decodeURIComponent(par.slice(i + 1).trim());
  }
  return o;
}

function crearAdminInicial() {
  const existente = db.prepare('SELECT COUNT(*) c FROM administradores').get().c;
  if (existente > 0) {
    // Render puede conservar SQLite entre reinicios. Si hay clave configurada,
    // alinea la cuenta existente con el secreto actual sin exponerlo en el repo.
    if (cfg.adminPassword) {
      const admin = db.prepare('SELECT id, password_hash FROM administradores WHERE usuario = ?').get(cfg.adminUser);
      if (admin && !bcrypt.compareSync(cfg.adminPassword, admin.password_hash)) {
        db.prepare('UPDATE administradores SET password_hash = ? WHERE id = ?')
          .run(bcrypt.hashSync(cfg.adminPassword, 12), admin.id);
        db.prepare('DELETE FROM sesiones').run();
      }
    }
    return null;
  }
  // Si no se configura una clave, se genera una temporal y se muestra una sola vez.
  const password = cfg.adminPassword || (process.env.NODE_ENV === 'test' ? 'admin123' : crypto.randomBytes(24).toString('base64url'));
  db.prepare('INSERT INTO administradores (usuario, password_hash) VALUES (?, ?)')
    .run(cfg.adminUser, bcrypt.hashSync(password, 12));
  return { usuario: cfg.adminUser, password };
}

// Límite de intentos fallidos: 5 por IP, bloqueo de 5 minutos.
const intentos = new Map();
const MAX = 5, BLOQUEO_MS = 5 * 60 * 1000;
function bloqueado(ip) {
  const r = intentos.get(ip);
  return !!(r && r.hasta && r.hasta > Date.now());
}
function falla(ip) {
  const r = intentos.get(ip) || { n: 0, hasta: 0 };
  if (r.hasta && r.hasta <= Date.now()) { r.n = 0; r.hasta = 0; }
  r.n++;
  if (r.n >= MAX) r.hasta = Date.now() + BLOQUEO_MS;
  intentos.set(ip, r);
}

async function login(usuario, password, ip) {
  if (bloqueado(ip)) return { error: 'Demasiados intentos. Espera 5 minutos.', codigo: 429 };
  const a = db.prepare('SELECT * FROM administradores WHERE usuario = ? AND activo = 1').get(String(usuario || ''));
  const ok = a && (await bcrypt.compare(String(password || ''), a.password_hash));
  if (!ok) { falla(ip); return { error: 'Usuario o contraseña incorrectos.', codigo: 401 }; }
  intentos.delete(ip);
  const token = crypto.randomBytes(32).toString('hex');
  db.prepare("INSERT INTO sesiones (token_hash, admin_id, expira_en) VALUES (?, ?, datetime('now', ?))")
    .run(sha(token), a.id, `+${cfg.sesionHoras} hours`);
  db.prepare("DELETE FROM sesiones WHERE expira_en < datetime('now')").run();
  return { token, admin: { id: a.id, usuario: a.usuario } };
}

function validarSesion(token) {
  if (!token) return null;
  return db.prepare(`SELECT a.id, a.usuario FROM sesiones s JOIN administradores a ON a.id = s.admin_id
    WHERE s.token_hash = ? AND s.expira_en > datetime('now') AND a.activo = 1`).get(sha(token)) || null;
}
function cerrarSesion(token) { if (token) db.prepare('DELETE FROM sesiones WHERE token_hash = ?').run(sha(token)); }
function cambiarPassword(usuario, nueva) {
  const r = db.prepare('UPDATE administradores SET password_hash = ? WHERE usuario = ?').run(bcrypt.hashSync(nueva, 12), usuario);
  if (r.changes) db.prepare('DELETE FROM sesiones').run();
  return r.changes > 0;
}
module.exports = { COOKIE, parseCookies, crearAdminInicial, login, validarSesion, cerrarSesion, cambiarPassword };

