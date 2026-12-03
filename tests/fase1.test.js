// Pruebas de la Fase 1: levantan el servidor REAL con una base de datos temporal.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { io } = require('socket.io-client');
const Database = require('better-sqlite3');
const { JSDOM } = require('jsdom');
const { validarCarton } = require('../src/services/cartones');

const ROOT = path.join(__dirname, '..');
const PORT = 3099, BASE = `http://localhost:${PORT}`;
const CLAVE = 'Prueba#2026';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bingo-test-'));
const DB = path.join(dir, 'bingo.db');
let proc = null;

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
async function arrancar() {
  proc = spawn(process.execPath, ['server.js'], { cwd: ROOT, env: { ...process.env, PORT: String(PORT), DB_PATH: DB, ADMIN_PASSWORD: CLAVE, NODE_ENV: 'test' }, stdio: 'ignore' });
  for (let i = 0; i < 60; i++) { try { if ((await fetch(BASE + '/api/public/health')).ok) return; } catch (_) {} await esperar(150); }
  throw new Error('El servidor no arrancó');
}
async function detener() { if (!proc) return; const p = proc; proc = null; p.kill(); await new Promise((r) => p.once('exit', r)); }
async function post(url, body, cookie) {
  return fetch(BASE + url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body || {}) });
}
async function login() {
  const r = await post('/api/admin/login', { usuario: 'admin', password: CLAVE });
  assert.equal(r.status, 200);
  return r.headers.get('set-cookie').split(';')[0];
}
const conectar = (auth, cookie) => new Promise((res, rej) => {
  const s = io(BASE, { auth, extraHeaders: cookie ? { cookie } : {}, transports: ['websocket'], reconnection: false });
  s.on('connect', () => res(s)); s.on('connect_error', (e) => { s.close(); rej(e); });
});
const siguiente = (s, ev, ms = 3000) => new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('no llegó ' + ev)), ms); s.once(ev, (d) => { clearTimeout(t); res(d); }); });

before(arrancar);
after(async () => { await detener(); fs.rmSync(dir, { recursive: true, force: true }); });

test('1. Arranca y el estilo por defecto es el clásico oscuro', async () => {
  const d = await (await fetch(BASE + '/api/public/estilo')).json();
  assert.equal(d.estilo, 'clasico');
});

test('2. Existen exactamente 100 cartones, válidos, únicos y con casilla LIBRE', async () => {
  const filas = new Database(DB, { readonly: true }).prepare('SELECT numero, numeros, firma FROM cartones ORDER BY numero').all();
  assert.equal(filas.length, 100);
  assert.deepEqual(filas.map((f) => f.numero), Array.from({ length: 100 }, (_, i) => i + 1));
  assert.equal(new Set(filas.map((f) => f.firma)).size, 100);
  for (const f of filas) {
    const g = JSON.parse(f.numeros);
    assert.ok(validarCarton(g), `cartón ${f.numero} inválido`);
    assert.equal(g[2][2], 0);
  }
});

test('3. La base de datos impide modificar los números de un cartón', () => {
  const db = new Database(DB);
  assert.throws(() => db.prepare("UPDATE cartones SET numeros = '[]' WHERE numero = 1").run(), /no se pueden modificar/);
  db.close();
});

test('4. Sin sesión no se puede entrar al admin ni cambiar el estilo', async () => {
  assert.equal((await fetch(BASE + '/api/admin/dashboard')).status, 401);
  assert.equal((await post('/api/admin/estilo', { estilo: 'moderno' })).status, 401);
  assert.equal((await fetch(BASE + '/api/admin/cartones')).status, 401);
  assert.equal((await (await fetch(BASE + '/api/public/estilo')).json()).estilo, 'clasico');
});

test('5. Un socket con rol admin sin sesión es rechazado; pantalla y jugador sí entran', async () => {
  await assert.rejects(conectar({ rol: 'admin' }), /no autorizado/);
  (await conectar({ rol: 'pantalla' })).close();
  (await conectar({ rol: 'jugador' })).close();
});

test('6. Contraseña incorrecta es rechazada; la correcta entra', async () => {
  const mal = await post('/api/admin/login', { usuario: 'admin', password: 'otra' });
  assert.equal(mal.status, 401);
  const cookie = await login();
  assert.equal((await fetch(BASE + '/api/admin/me', { headers: { cookie } })).status, 200);
});

test('7. Cambiar estilo: se guarda y TODAS las pantallas conectadas cambian en tiempo real', async () => {
  const cookie = await login();
  const p1 = await conectar({ rol: 'pantalla' }), p2 = await conectar({ rol: 'pantalla' });
  const admin = await conectar({ rol: 'admin' }, cookie);
  const e1 = siguiente(p1, 'cambiar-estilo-pantalla'), e2 = siguiente(p2, 'cambiar-estilo-pantalla');
  const r = await post('/api/admin/estilo', { estilo: 'moderno' }, cookie);
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.mensaje, 'El estilo Bingo moderno iluminado ha sido activado correctamente.');
  assert.equal((await e1).estilo, 'moderno');
  assert.equal((await e2).estilo, 'moderno');
  assert.equal((await (await fetch(BASE + '/api/public/estilo')).json()).estilo, 'moderno');
  assert.equal((await (await fetch(BASE + '/api/public/estado')).json()).estilo, 'moderno'); // un TV que se conecta después
  const d = await (await fetch(BASE + '/api/admin/dashboard', { headers: { cookie } })).json();
  assert.equal(d.conexiones.pantallas, 2);
  assert.equal(d.estilo.cambiado_por, 'admin');
  [p1, p2, admin].forEach((s) => s.close());
});

test('8. Estilo inválido y ajustes inválidos son rechazados', async () => {
  const cookie = await login();
  assert.equal((await post('/api/admin/estilo', { estilo: 'hacker' }, cookie)).status, 400);
  const put = (b) => fetch(BASE + '/api/admin/configuracion', { method: 'PUT', headers: { 'Content-Type': 'application/json', cookie }, body: JSON.stringify(b) });
  assert.equal((await put({ velocidad_segundos: 2.5 })).status, 200);
  assert.equal((await put({ velocidad_segundos: 11 })).status, 400);
  assert.equal((await put({ velocidad_segundos: 1.3 })).status, 400);
  assert.equal((await put({ precio_carton: -5 })).status, 400);
  assert.equal((await put({ inventado: 1 })).status, 400);
  assert.equal((await put({ voz_activa: 'si' })).status, 400);
});

test('9. Peticiones que cambian datos sin JSON (CSRF) son rechazadas', async () => {
  const cookie = await login();
  const r = await fetch(BASE + '/api/admin/estilo', { method: 'POST', headers: { cookie, 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'estilo=clasico' });
  assert.equal(r.status, 415);
});

test('10. La configuración velocidad/voz se aplica sin reiniciar y se difunde', async () => {
  const cookie = await login();
  const tv = await conectar({ rol: 'pantalla' });
  const ev = siguiente(tv, 'estado-juego');
  await fetch(BASE + '/api/admin/configuracion', { method: 'PUT', headers: { 'Content-Type': 'application/json', cookie }, body: JSON.stringify({ velocidad_segundos: 4, voz_activa: false }) });
  const e = await ev;
  assert.equal(e.config.velocidad_segundos, 4);
  assert.equal(e.config.voz_activa, false);
  tv.close();
});

test('11. Al reiniciar el servidor se conservan estilo, configuración y los mismos cartones', async () => {
  const antes = new Database(DB, { readonly: true }).prepare('SELECT numero, firma FROM cartones ORDER BY numero').all();
  await detener(); await arrancar();
  const d = await (await fetch(BASE + '/api/public/estado')).json();
  assert.equal(d.estilo, 'moderno');
  assert.equal(d.config.velocidad_segundos, 4);
  const despues = new Database(DB, { readonly: true }).prepare('SELECT numero, firma FROM cartones ORDER BY numero').all();
  assert.deepEqual(despues, antes);
  const cookie = await login(); // el administrador también persiste
  assert.ok(cookie);
});

test('12. Cerrar sesión invalida la cookie', async () => {
  const cookie = await login();
  await post('/api/admin/logout', {}, cookie);
  assert.equal((await fetch(BASE + '/api/admin/me', { headers: { cookie } })).status, 401);
});

test('13. Los datos públicos no exponen los números de los cartones ni datos del admin', async () => {
  const l = await (await fetch(BASE + '/api/public/cartones')).json();
  assert.equal(l.length, 100);
  assert.deepEqual(Object.keys(l[0]).sort(), ['estado', 'numero']);
  assert.equal((await fetch(BASE + '/database/bingo.db')).status, 404);
  assert.equal((await fetch(BASE + '/src/services/auth.js')).status, 404);
});

test('14. Los dos estilos dibujan los mismos datos (jsdom): marcado, última bola, contador e historial', async () => {
  const salidas = [5, 20, 24, 54, 66, 70, 73, 12, 14, 28, 31, 42, 46, 61, 67]; // 15 bolas, última 67
  const estado = { estilo: 'clasico', config: {}, partida: { numero: 11 }, patron: 'Línea horizontal', bolas: salidas, ultima: 67, anuncio: { id: 1, tipo: 'terna', texto: '¡Atención! ¡Luis ha conseguido terna!' } };
  for (const nombre of ['clasico', 'moderno']) {
    const dom = new JSDOM('<div id="pantalla"></div>', { runScripts: 'outside-only' });
    for (const f of ['comun', 'estilo-clasico', 'estilo-moderno']) dom.window.eval(fs.readFileSync(path.join(ROOT, 'public/pantalla/js', f + '.js'), 'utf8'));
    const root = dom.window.document.getElementById('pantalla');
    const est = dom.window.BingoEstilos[nombre];
    est.montar(root);
    assert.equal(root.querySelectorAll('.celda').length, 75, nombre + ': 75 casillas');
    est.actualizar(root, estado);
    assert.equal(root.querySelectorAll('.celda.salio').length, 15, nombre + ': 15 marcadas');
    for (const n of salidas) assert.ok(root.querySelector(`.celda[data-n="${n}"]`).classList.contains('salio'));
    assert.ok(!root.querySelector('.celda[data-n="1"]').classList.contains('salio'));
    assert.ok(root.textContent.includes('15 / 75'), nombre + ': contador');
    assert.ok(root.textContent.includes('#11') && root.textContent.includes('Línea horizontal'));
    assert.ok(root.textContent.includes('67'));
    assert.ok(root.textContent.includes('conseguido terna'), nombre + ': anuncio');
    // Cambiar de diseño en caliente: se vuelve a montar y se pinta el MISMO estado
    const otro = nombre === 'clasico' ? 'moderno' : 'clasico';
    root.innerHTML = ''; dom.window.BingoEstilos[otro].montar(root); dom.window.BingoEstilos[otro].actualizar(root, estado);
    assert.equal(root.querySelectorAll('.celda.salio').length, 15, 'tras cambiar de ' + nombre + ' a ' + otro);
    dom.window.close();
  }
});

test('15. Bloqueo tras 5 intentos fallidos de contraseña', async () => {
  let ultimo;
  for (let i = 0; i < 6; i++) ultimo = (await post('/api/admin/login', { usuario: 'admin', password: 'x' + i })).status;
  assert.equal(ultimo, 429);
  assert.equal((await post('/api/admin/login', { usuario: 'admin', password: CLAVE })).status, 429); // ni siquiera la correcta
});

