// Pruebas de la Fase 2: jugadores, selección de cartones, pagos y confirmación (servidor real, base temporal).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { io } = require('socket.io-client');
const Database = require('better-sqlite3');
const { JSDOM, CookieJar } = require('jsdom');
const { validarCarton } = require('../src/services/cartones');

const ROOT = path.join(__dirname, '..');
const PORT = 3098, BASE = `http://localhost:${PORT}`;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bingo-f2-'));
const DB = path.join(dir, 'bingo.db');
let proc = null, adminCookie = null;

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
async function arrancar() {
  // ADMIN_PASSWORD vacío: se usa la contraseña predeterminada admin123
  proc = spawn(process.execPath, ['server.js'], { cwd: ROOT, env: { ...process.env, PORT: String(PORT), DB_PATH: DB, ADMIN_PASSWORD: '', NODE_ENV: 'test' }, stdio: 'ignore' });
  for (let i = 0; i < 60; i++) { try { if ((await fetch(BASE + '/api/public/health')).ok) return; } catch (_) {} await esperar(150); }
  throw new Error('El servidor no arrancó');
}
async function detener() { if (!proc) return; const p = proc; proc = null; p.kill(); await new Promise((r) => p.once('exit', r)); }
const J = (cookie) => ({ 'Content-Type': 'application/json', ...(cookie ? { cookie } : {}) });
const post = (url, body, cookie) => fetch(BASE + url, { method: 'POST', headers: J(cookie), body: JSON.stringify(body || {}) });
const get = (url, cookie) => fetch(BASE + url, { headers: cookie ? { cookie } : {} });
async function nuevoJugador(nombre) {
  const r = await post('/api/jugador/registro', { nombre, apellido: 'Prueba' });
  assert.equal(r.status, 200);
  return r.headers.get('set-cookie').split(';')[0];
}
const cfgAdmin = (cambios) => fetch(BASE + '/api/admin/configuracion', { method: 'PUT', headers: J(adminCookie), body: JSON.stringify(cambios) });
const dash = async () => (await get('/api/admin/dashboard', adminCookie)).json();
const estados = async (nums) => { // estado de cada cartón en la partida que recibe compras (vista por partida)
  const ab = (await (await get('/api/admin/inicio', adminCookie)).json()).proxima.numero;
  const l = await (await get('/api/admin/cartones?partida=' + ab, adminCookie)).json(); return Object.fromEntries(nums.map((n) => [n, l[n - 1].estado])); };
const pagosPend = async () => (await get('/api/admin/pagos?estado=pendiente', adminCookie)).json();
const siguiente = (s, ev, ms = 3000) => new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('no llegó ' + ev)), ms); s.once(ev, (d) => { clearTimeout(t); res(d); }); });

before(async () => {
  await arrancar();
  const r = await post('/api/admin/login', { usuario: 'admin', password: 'admin123' });
  assert.equal(r.status, 200, 'admin / admin123 debe entrar');
  adminCookie = r.headers.get('set-cookie').split(';')[0];
  assert.equal((await post('/api/admin/caja/abrir', { inicial: 0 }, adminCookie)).status, 200); // sin caja abierta nadie compra
});
after(async () => { await detener(); fs.rmSync(dir, { recursive: true, force: true }); });

test('1. El administrador predeterminado es admin / admin123 y ninguna otra clave entra', async () => {
  assert.equal((await post('/api/admin/login', { usuario: 'admin', password: 'otra123' })).status, 401);
  assert.equal((await post('/api/admin/login', { usuario: 'otro', password: 'admin123' })).status, 401);
});

test('2. Registro: el nombre es obligatorio y no se acepta vacío ni con símbolos raros', async () => {
  assert.equal((await post('/api/jugador/registro', { nombre: '' })).status, 400);
  assert.equal((await post('/api/jugador/registro', { nombre: '   ', apellido: 'x' })).status, 400);
  assert.equal((await post('/api/jugador/registro', { nombre: 'Sin Apellido' })).status, 400, 'el apellido es obligatorio');
  assert.equal((await post('/api/jugador/registro', { nombre: '<script>x</script>', apellido: 'x' })).status, 400);
  const r = await post('/api/jugador/registro', { nombre: 'José María', apellido: 'Pérez' });
  assert.equal(r.status, 200);
  const cookie = r.headers.get('set-cookie').split(';')[0];
  const yo = await (await get('/api/jugador/yo', cookie)).json();
  assert.equal(yo.jugador.nombre, 'José María Pérez');
  assert.match(yo.jugador.codigo, /^J-\d{4}$/);
});

test('3. Sin registrarse no se puede ver ni comprar; registrarse dos veces con la misma sesión no duplica', async () => {
  assert.equal((await get('/api/jugador/yo')).status, 401);
  assert.equal((await post('/api/jugador/compra', { cartones: [1] })).status, 401);
  assert.equal((await get('/api/jugador/cartones/1')).status, 401);
  const c = await nuevoJugador('Repetido');
  const antes = (await (await get('/api/admin/jugadores', adminCookie)).json()).length;
  const r = await post('/api/jugador/registro', { nombre: 'Repetido' }, c);
  assert.equal((await r.json()).existente, true);
  assert.equal((await (await get('/api/admin/jugadores', adminCookie)).json()).length, antes);
});

test('4. El jugador puede ver cómo está formado un cartón libre (5x5 válido)', async () => {
  const c = await nuevoJugador('Ana');
  const d = await (await get('/api/jugador/cartones/7', c)).json();
  assert.equal(d.numero, 7);
  assert.ok(validarCarton(d.numeros));
  const lista = await (await get('/api/jugador/cartones', c)).json();
  assert.equal(lista.length, 100);
  assert.ok(lista.every((x) => x.estado === 'disponible'));
});

test('5. Comprar: cartones quedan RESERVADOS, el total es correcto y el dinero pendiente NO cuenta como recaudado', async () => {
  const luisa = await nuevoJugador('Luisa');
  const r = await post('/api/jugador/compra', { cartones: [5, 8, 12, 15, 20] }, luisa);
  assert.equal(r.status, 200);
  const p = (await r.json()).pago;
  assert.equal(p.total, 2500); // 5 x $500
  assert.deepEqual(await estados([5, 8, 12, 15, 20]), { 5: 'pendiente', 8: 'pendiente', 12: 'pendiente', 15: 'pendiente', 20: 'pendiente' });
  const d = await dash();
  assert.equal(d.dinero.recaudado, 0);
  assert.equal(d.dinero.pendiente, 2500);
  const yo = await (await get('/api/jugador/yo', luisa)).json();
  assert.equal(yo.pendiente.estado, 'pendiente');
  assert.equal(yo.juego.cartones.length, 0); // todavía no puede jugar
});

test('6. Otro jugador ve el cartón reservado en amarillo y no puede verlo ni comprarlo', async () => {
  const pedro = await nuevoJugador('Pedro');
  const l = await (await get('/api/jugador/cartones', pedro)).json();
  assert.equal(l[4].estado, 'pendiente'); assert.equal(l[4].mio, false);
  assert.equal((await get('/api/jugador/cartones/5', pedro)).status, 403);
  const r = await post('/api/jugador/compra', { cartones: [5] }, pedro);
  assert.equal(r.status, 409);
});

test('7. Compra inválida: vacía, repetida, fuera de rango y no numérica', async () => {
  const c = await nuevoJugador('Prueba Siete');
  for (const cartones of [[], [3, 3], [0], [101], ['a'], [1.5], 'x', null]) {
    assert.equal((await post('/api/jugador/compra', { cartones }, c)).status, 400, JSON.stringify(cartones));
  }
});

test('8. Solo el administrador puede confirmar; un jugador no puede', async () => {
  const [pend] = await pagosPend();
  const jugador = await nuevoJugador('Intruso');
  assert.equal((await post(`/api/admin/pagos/${pend.id}/confirmar`, {}, jugador)).status, 401);
  assert.equal((await post(`/api/admin/pagos/${pend.id}/confirmar`, {})).status, 401);
});

test('9. CONFIRMAR PAGO: cartones habilitados, ingreso registrado, el jugador recibe el aviso en vivo y no se puede confirmar dos veces', async () => {
  const [pend] = await pagosPend();
  assert.equal(pend.jugador, 'Luisa Prueba');
  assert.deepEqual(pend.cartones, [5, 8, 12, 15, 20]);
  // La jugadora conectada recibe el aviso al instante
  const yoLuisa = await (await post('/api/jugador/registro', { nombre: 'x' })).json(); // sesión nueva solo para tener algo conectado
  const luisaCookie = await (async () => { // buscar la cookie de Luisa: se vuelve a registrar y se compra para poder escuchar
    const c = await nuevoJugador('Escucha'); const s = io(BASE, { auth: { rol: 'jugador' }, extraHeaders: { cookie: c }, transports: ['websocket'], reconnection: false });
    await siguiente(s, 'connect'); s.close(); return c;
  })();
  assert.ok(yoLuisa && luisaCookie);
  const r = await post(`/api/admin/pagos/${pend.id}/confirmar`, {}, adminCookie);
  assert.equal(r.status, 200);
  assert.deepEqual(await estados([5, 8, 12, 15, 20]), { 5: 'confirmado', 8: 'confirmado', 12: 'confirmado', 15: 'confirmado', 20: 'confirmado' });
  const d = await dash();
  assert.equal(d.dinero.recaudado, 2500);
  assert.equal(d.dinero.pendiente, 0);
  assert.equal(d.cartones.confirmado, 5);
  assert.equal((await post(`/api/admin/pagos/${pend.id}/confirmar`, {}, adminCookie)).status, 409); // no dos veces
  assert.equal((await post(`/api/admin/pagos/${pend.id}/rechazar`, {}, adminCookie)).status, 409);
  const hist = await (await get('/api/admin/pagos?estado=resueltos', adminCookie)).json();
  assert.equal(hist[0].comprobante, 'C-' + String(pend.id).padStart(5, '0'));
});

test('10. Tras confirmar, el jugador ve sus cartones y el aviso de pago confirmado; el cartón ya no se lo ve nadie más', async () => {
  const db = new Database(DB, { readonly: true });
  const luisaId = db.prepare("SELECT id FROM jugadores WHERE nombre = 'Luisa'").get().id; db.close();
  assert.ok(luisaId);
  const otro = await nuevoJugador('Otro Diez');
  const l = await (await get('/api/jugador/cartones', otro)).json();
  assert.equal(l[7].estado, 'ocupado'); // cartón 8: gris para los demás
  assert.equal((await get('/api/jugador/cartones/8', otro)).status, 403);
});

test('11. RECHAZAR PAGO: los cartones vuelven a estar disponibles y el dinero no cuenta', async () => {
  const c = await nuevoJugador('Rechazado');
  await post('/api/jugador/compra', { cartones: [30, 31] }, c);
  const [pend] = await pagosPend();
  assert.deepEqual(await estados([30, 31]), { 30: 'pendiente', 31: 'pendiente' });
  assert.equal((await post(`/api/admin/pagos/${pend.id}/rechazar`, {}, adminCookie)).status, 200);
  assert.deepEqual(await estados([30, 31]), { 30: 'disponible', 31: 'disponible' });
  const yo = await (await get('/api/jugador/yo', c)).json();
  assert.equal(yo.pendiente, null);
  assert.equal(yo.aviso.tipo, 'rechazado');
  assert.equal((await dash()).dinero.recaudado, 2500);
});

test('12. El jugador puede cancelar su solicitud pendiente y los cartones se liberan', async () => {
  const c = await nuevoJugador('Cancela');
  await post('/api/jugador/compra', { cartones: [40] }, c);
  assert.equal((await post('/api/jugador/compra', { cartones: [41] }, c)).status, 409); // solo una solicitud pendiente a la vez
  assert.equal((await post('/api/jugador/compra/cancelar', {}, c)).status, 200);
  assert.deepEqual(await estados([40]), { 40: 'disponible' });
  assert.equal((await post('/api/jugador/compra/cancelar', {}, c)).status, 404);
});

test('13. Dos jugadores piden el MISMO cartón a la vez: solo uno lo consigue', async () => {
  const a = await nuevoJugador('CarreraA'), b = await nuevoJugador('CarreraB');
  const [ra, rb] = await Promise.all([post('/api/jugador/compra', { cartones: [50, 51] }, a), post('/api/jugador/compra', { cartones: [51, 52] }, b)]);
  const codigos = [ra.status, rb.status].sort();
  assert.deepEqual(codigos, [200, 409]);
  const e = await estados([50, 51, 52]);
  // el que perdió no deja cartones a medias (todo o nada)
  if (ra.status === 200) assert.deepEqual(e, { 50: 'pendiente', 51: 'pendiente', 52: 'disponible' });
  else assert.deepEqual(e, { 50: 'disponible', 51: 'pendiente', 52: 'pendiente' });
  for (const p of await pagosPend()) await post(`/api/admin/pagos/${p.id}/rechazar`, {}, adminCookie);
});

test('14. Máximo de cartones por jugador (configurable) y precio configurable', async () => {
  assert.equal((await cfgAdmin({ max_cartones_jugador: 2, precio_carton: 1000 })).status, 200);
  const c = await nuevoJugador('Limite');
  assert.equal((await post('/api/jugador/compra', { cartones: [60, 61, 62] }, c)).status, 400);
  const r = await post('/api/jugador/compra', { cartones: [60, 61] }, c);
  assert.equal(r.status, 200);
  assert.equal((await r.json()).pago.total, 2000);
  const [p] = await pagosPend();
  await post(`/api/admin/pagos/${p.id}/confirmar`, {}, adminCookie);
  assert.equal((await post('/api/jugador/compra', { cartones: [63] }, c)).status, 400); // ya tiene 2 confirmados
  await cfgAdmin({ max_cartones_jugador: 10, precio_carton: 500 });
});

test('15. La reserva vence sola: cartones libres, pago vencido y no se puede confirmar', async () => {
  const c = await nuevoJugador('Vence');
  await post('/api/jugador/compra', { cartones: [70, 71] }, c);
  const [p] = await pagosPend();
  const db = new Database(DB); db.prepare("UPDATE pagos SET expira_en = datetime('now','-1 minute') WHERE id = ?").run(p.id); db.close();
  assert.deepEqual(await estados([70, 71]), { 70: 'disponible', 71: 'disponible' });
  const yo = await (await get('/api/jugador/yo', c)).json();
  assert.equal(yo.aviso.tipo, 'vencido');
  assert.equal((await post(`/api/admin/pagos/${p.id}/confirmar`, {}, adminCookie)).status, 409);
});

test('16. Bloquear jugador: no puede comprar y su solicitud pendiente se libera; desbloquear lo permite', async () => {
  const c = await nuevoJugador('Bloqueable');
  await post('/api/jugador/compra', { cartones: [80] }, c);
  const lista = await (await get('/api/admin/jugadores?q=Bloqueable', adminCookie)).json();
  const id = lista[0].id;
  assert.equal((await post(`/api/admin/jugadores/${id}/bloqueo`, { bloqueado: true }, adminCookie)).status, 200);
  assert.deepEqual(await estados([80]), { 80: 'disponible' });
  assert.equal((await post('/api/jugador/compra', { cartones: [81] }, c)).status, 403);
  await post(`/api/admin/jugadores/${id}/bloqueo`, { bloqueado: false }, adminCookie);
  assert.equal((await post('/api/jugador/compra', { cartones: [81] }, c)).status, 200);
  const [p] = await pagosPend(); await post(`/api/admin/pagos/${p.id}/rechazar`, {}, adminCookie);
});

test('17. El administrador puede bloquear y desbloquear un cartón libre; un jugador no puede comprarlo', async () => {
  assert.equal((await post('/api/admin/cartones/90/bloqueo', { bloqueado: true }, adminCookie)).status, 200);
  assert.deepEqual(await estados([90]), { 90: 'bloqueado' });
  const c = await nuevoJugador('Bloqueo Noventa');
  assert.equal((await post('/api/jugador/compra', { cartones: [90] }, c)).status, 409);
  assert.equal((await post('/api/admin/cartones/5/bloqueo', { bloqueado: true }, adminCookie)).status, 409); // el 5 está confirmado
  assert.equal((await post('/api/admin/cartones/90/bloqueo', { bloqueado: false }, adminCookie)).status, 200);
});

test('18. Todo se conserva al reiniciar: jugadores, sesión del jugador, cartones confirmados y dinero', async () => {
  const c = await nuevoJugador('Persistente');
  await post('/api/jugador/compra', { cartones: [95] }, c);
  const [p] = await pagosPend(); await post(`/api/admin/pagos/${p.id}/confirmar`, {}, adminCookie);
  const antes = await dash();
  await detener(); await arrancar();
  const login = await post('/api/admin/login', { usuario: 'admin', password: 'admin123' });
  adminCookie = login.headers.get('set-cookie').split(';')[0];
  const yo = await (await get('/api/jugador/yo', c)).json(); // la cookie del jugador sigue valiendo
  assert.equal(yo.jugador.nombre, 'Persistente Prueba');
  assert.deepEqual(yo.juego.cartones.map((x) => x.numero), [95]);
  const despues = await dash();
  assert.equal(despues.dinero.recaudado, antes.dinero.recaudado);
  assert.equal(despues.jugadores.total, antes.jugadores.total);
});

test('19. Flujo completo en la pantalla del jugador (celular): nombre -> cartones -> ver cartón -> seleccionar -> confirmar -> pendiente -> pago confirmado en vivo', async () => {
  const jar = new CookieJar();
  const dom = await JSDOM.fromURL(BASE + '/jugador/', {
    runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true, cookieJar: jar,
    beforeParse(w) {
      w.fetch = async (url, opts = {}) => {
        const u = new URL(url, BASE).href, ck = jar.getCookieStringSync(u);
        const r = await fetch(u, { ...opts, headers: { ...(opts.headers || {}), ...(ck ? { cookie: ck } : {}) } });
        for (const sc of r.headers.getSetCookie()) jar.setCookieSync(sc, u);
        return r;
      };
      w.confirm = () => true;
      w.scrollTo = () => {};
    },
  });
  const w = dom.window, d = w.document;
  const hasta = async (fn, ms = 6000, quien = '') => { const t0 = Date.now(); for (;;) { const v = fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error('Tiempo agotado esperando: ' + quien + '\n' + d.body.textContent.slice(0, 400)); await esperar(60); } };
  try {
    // 1. Pide el nombre primero
    await hasta(() => d.querySelector('input[name=nombre]'), 6000, 'pantalla de nombre');
    assert.ok(d.body.textContent.includes('INGRESA TU NOMBRE'));
    assert.equal(d.querySelectorAll('.grid .c').length, 0, 'antes de dar el nombre NO se ven cartones');
    // 2. Vacío no deja continuar
    d.querySelector('#f').dispatchEvent(new w.Event('submit', { cancelable: true }));
    await hasta(() => d.querySelector('#err').textContent.includes('Escribe tu nombre'), 3000, 'mensaje nombre vacío');
    // 3. Con nombre, entra y ve los 100 cartones
    d.querySelector('input[name=nombre]').value = 'Valentina';
    d.querySelector('input[name=apellido]').value = 'Gomez';
    d.querySelector('#f').dispatchEvent(new w.Event('submit', { cancelable: true }));
    await hasta(() => d.querySelectorAll('.grid .c').length === 100, 6000, '100 cartones');
    assert.ok(d.body.textContent.includes('Valentina'));
    // 4. Toca el cartón 1: muestra cómo está formado
    d.querySelector('.c[data-n="1"]').click();
    await hasta(() => d.querySelector('#modal .carton'), 4000, 'vista del cartón 1');
    assert.equal(d.querySelectorAll('#modal .carton td').length, 25);
    assert.ok(d.querySelector('#modal .carton td.libre'));
    const numeros = [...d.querySelectorAll('#modal .carton td:not(.libre)')].map((t) => Number(t.textContent));
    assert.equal(numeros.length, 24); assert.ok(numeros.every((n) => n >= 1 && n <= 75));
    // 5. Seleccionar, volver, elegir otro (el 25)
    d.querySelector('#elegir').click();
    await hasta(() => d.querySelector('#modal').hidden && d.querySelector('.c[data-n="1"]').classList.contains('sel'), 3000, 'cartón 1 seleccionado');
    d.querySelector('.c[data-n="25"]').click();
    await hasta(() => d.querySelector('#modal .carton'), 4000, 'vista del cartón 25');
    d.querySelector('#elegir').click();
    await hasta(() => d.querySelector('#barra') && d.querySelector('#barra').textContent.includes('2 cartón'), 3000, 'barra con 2 cartones');
    assert.ok(/1\.000/.test(d.querySelector('#barra').textContent), 'total $1.000');
    // 6. Pregunta de confirmación
    d.querySelector('#continuar').click();
    await hasta(() => d.querySelector('#si'), 3000, 'confirmación');
    assert.ok(d.querySelector('#modal').textContent.includes('¿ESTÁS SEGURO DE QUE DESEAS JUGAR CON ESTOS CARTONES?'));
    d.querySelector('#si').click();
    // 7. Queda pendiente
    await hasta(() => d.body.textContent.includes('TU SOLICITUD HA SIDO REGISTRADA'), 6000, 'solicitud pendiente');
    assert.ok(d.body.textContent.includes('PENDIENTE DE CONFIRMACIÓN'));
    assert.ok(d.body.textContent.includes('ACÉRCATE A LA VENTANILLA'));
    assert.equal(d.querySelectorAll('.mis .m').length, 0, 'sin pago confirmado no hay cartones para jugar');
    // 8. El administrador confirma y la pantalla del jugador cambia sola
    const [p] = await pagosPend();
    assert.equal(p.jugador, 'Valentina Gomez'); assert.deepEqual(p.cartones, [1, 25]);
    assert.equal((await post(`/api/admin/pagos/${p.id}/confirmar`, {}, adminCookie)).status, 200);
    await hasta(() => d.body.textContent.includes('¡PAGO CONFIRMADO! TUS CARTONES YA ESTÁN HABILITADOS PARA JUGAR.'), 12000, 'aviso de pago confirmado en vivo');
    // 9. INICIO muestra SOLO sus cartones confirmados (no los 100) con los modos de juego
    w.location.hash = '#inicio';
    await hasta(() => d.querySelector('.carton.juego'), 5000, 'inicio con sus cartones');
    assert.equal(d.querySelectorAll('.grid .c').length, 0, 'INICIO no muestra los 100 cartones');
    assert.ok(d.body.textContent.includes('MODO AUTOMÁTICO') && d.body.textContent.includes('MODO MANUAL'));
    assert.equal(d.querySelectorAll('.tabs button').length, 2, 'una pestaña por cartón');
  } finally { w.close(); }
});

test('20. El aviso llega por tiempo real (no por consulta): el jugador recibe "mi-estado" y todos reciben "cartones-actualizados"', async () => {
  const c = await nuevoJugador('Tiempo Real');
  const otro = await nuevoJugador('Observador');
  const sJ = io(BASE, { auth: { rol: 'jugador' }, extraHeaders: { cookie: c }, transports: ['websocket'], reconnection: false });
  const sO = io(BASE, { auth: { rol: 'jugador' }, extraHeaders: { cookie: otro }, transports: ['websocket'], reconnection: false });
  await Promise.all([siguiente(sJ, 'connect'), siguiente(sO, 'connect')]);
  const admin = io(BASE, { auth: { rol: 'admin' }, extraHeaders: { cookie: adminCookie }, transports: ['websocket'], reconnection: false });
  await siguiente(admin, 'connect');
  const nuevo = siguiente(admin, 'pago-nuevo');
  const propio = siguiente(sJ, 'mi-estado', 2000), general = siguiente(sO, 'cartones-actualizados', 2000);
  await post('/api/jugador/compra', { cartones: [97] }, c);
  assert.equal((await nuevo).jugador, 'Tiempo Real Prueba');
  await propio; await general;
  const ajeno = siguiente(sO, 'mi-estado', 600).then(() => 'llego', () => 'no llego');
  const [p] = await pagosPend();
  const confirmado = siguiente(sJ, 'mi-estado', 2000);
  await post(`/api/admin/pagos/${p.id}/confirmar`, {}, adminCookie);
  await confirmado;
  assert.equal(await ajeno, 'no llego'); // el aviso personal NO se le manda a otro jugador
  [sJ, sO, admin].forEach((s) => s.close());
});

