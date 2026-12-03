// Pruebas de la versión 5: cartones permanentes (colección), marcas limpias, bloquear/eliminar jugadores y ganancias de día/semana/mes.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Database = require('better-sqlite3');

const ROOT = path.join(__dirname, '..');
const PORT = 3092, BASE = `http://localhost:${PORT}`;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bingo-f5-'));
const DB = path.join(dir, 'bingo.db');
let proc = null, adm = null;
const T = { timeout: 120000 };
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
const J = (c) => ({ 'Content-Type': 'application/json', ...(c ? { cookie: c } : {}) });
const post = (u, b, c) => fetch(BASE + u, { method: 'POST', headers: J(c), body: JSON.stringify(b || {}) });
const get = (u, c) => fetch(BASE + u, { headers: c ? { cookie: c } : {} });
const aj = async (u) => (await get(u, adm)).json();
const ap = (u, b) => post(u, b, adm);
const sql = (fn) => { const d = new Database(DB); try { return fn(d); } finally { d.close(); } };
const setCfg = (k, v) => sql((d) => d.prepare('UPDATE configuracion SET valor = ? WHERE clave = ?').run(String(v), k));
async function jugador(nombre) { const r = await post('/api/jugador/registro', { nombre, apellido: 'Prueba' }); assert.equal(r.status, 200); return r.headers.get('set-cookie').split(';')[0]; }
async function comprar(c, nums) { const r = await post('/api/jugador/compra', { cartones: nums }, c); assert.equal(r.status, 200, 'compra ' + nums + ' ' + JSON.stringify(await r.clone().json())); return (await r.json()).pago; }
async function comprarYConfirmar(c, nums) { const p = await comprar(c, nums); assert.equal((await ap(`/api/admin/pagos/${p.id}/confirmar`)).status, 200); return p; }
async function hasta(fn, ms = 30000, q = '') { const t0 = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error('Tiempo agotado: ' + q); await esperar(15); } }
const coleccion = async (c) => (await (await get('/api/jugador/coleccion', c)).json()).cartones;
const categorias = async () => Object.fromEntries((await aj('/api/admin/cartones')).map((c) => [c.numero, c]));
const partidas = async () => aj('/api/admin/partidas');
const esperarFin = (n) => hasta(async () => (await partidas()).find((p) => p.numero === n)?.estado === 'finalizada', 60000, 'partida ' + n);

before(async () => {
  proc = spawn(process.execPath, ['server.js'], { cwd: ROOT, env: { ...process.env, PORT: String(PORT), DB_PATH: DB, ADMIN_PASSWORD: '', NODE_ENV: 'test' }, stdio: 'ignore' });
  for (let i = 0; i < 60; i++) { try { if ((await fetch(BASE + '/api/public/health')).ok) break; } catch (_) {} await esperar(150); }
  adm = (await post('/api/admin/login', { usuario: 'admin', password: 'admin123' })).headers.get('set-cookie').split(';')[0];
  for (const [k, v] of [['velocidad_segundos', 0.02], ['pausa_terna_segundos', 0], ['gracia_bingo_segundos', 1], ['garita_fija', 100]]) setCfg(k, v);
  assert.equal((await ap('/api/admin/caja/abrir', { inicial: 0 })).status, 200);
});
after(async () => { proc.kill(); await new Promise((r) => proc.once('exit', r)); fs.rmSync(dir, { recursive: true, force: true }); });

let A, B, C, D, numerosOriginales;

test('1. Administrador > Cartones: solo reservados, disponibles y jugándose', T, async () => {
  A = await jugador('Ana'); B = await jugador('Beto'); C = await jugador('Carla'); D = await jugador('Diego');
  await comprar(B, [30]);                              // pago por confirmar = reservado
  await comprarYConfirmar(A, [24, 25, 26]);            // pagados para la partida = jugándose
  const cat = await categorias();
  assert.deepEqual([...new Set(Object.values(cat).map((c) => c.estado))].sort(), ['disponible', 'jugando', 'reservado']);
  assert.equal(cat[24].estado, 'jugando'); assert.equal(cat[24].jugador, 'Ana Prueba'); assert.equal(cat[30].estado, 'reservado'); assert.equal(cat[1].estado, 'disponible'); assert.equal(cat[1].jugador, null, 'un cartón disponible no muestra datos de ningún jugador');
  numerosOriginales = JSON.stringify((await aj('/api/admin/cartones/24')).numeros);
  const pend = (await aj('/api/admin/pagos?estado=pendiente'))[0]; await ap(`/api/admin/pagos/${pend.id}/confirmar`);
});

test('2. Los cartones se conservan al terminar la partida: mismos números, marcas limpias, siguen siendo de su dueño', T, async () => {
  assert.equal((await post('/api/jugador/modo', { modo: 'manual' }, A)).status, 200);
  setCfg('velocidad_segundos', 5);
  assert.equal((await ap('/api/admin/partida/iniciar')).status, 200); await ap('/api/admin/partida/pausar');
  const yo = await (await get('/api/jugador/yo', A)).json(); const c24 = yo.juego.cartones.find((c) => c.numero === 24);
  const n = c24.numeros.flat().find((x) => x !== 0);
  assert.equal((await post('/api/jugador/marcar', { carton: 24, numero: n, marcado: true }, A)).status, 200);
  assert.equal(sql((d) => d.prepare('SELECT COUNT(*) n FROM marcas').get().n), 1);
  const id1 = (await partidas()).find((p) => p.numero === 1).id;
  assert.equal((await ap('/api/admin/partida/terminar')).status, 200);
  setCfg('velocidad_segundos', 0.02);
  assert.equal(sql((d) => d.prepare('SELECT COUNT(*) n FROM marcas WHERE partida_id = ?').get(id1).n), 0, 'las marcas de la partida terminada se limpian');
  const col = await coleccion(A);
  assert.deepEqual(col.map((c) => [c.numero, c.estado]), [[24, 'reservado'], [25, 'reservado'], [26, 'reservado']], 'los cartones siguen en su cuenta');
  assert.equal(JSON.stringify((await aj('/api/admin/cartones/24')).numeros), numerosOriginales, 'los números originales no cambian');
  const yo2 = await (await get('/api/jugador/yo', A)).json();
  assert.equal(yo2.juego.coleccion, true); assert.deepEqual(yo2.juego.bolas, []); assert.ok(yo2.juego.cartones.every((c) => c.marcas.length === 0));
  const cat = await categorias(); assert.equal(cat[24].estado, 'reservado', 'sin jugar = reservado');
  assert.equal(sql((d) => d.prepare('SELECT COUNT(*) n FROM cartones').get().n), 100, 'no se generan ni eliminan cartones');
});

test('3. Comprar / Pagar de nuevo los mismos cartones, añadir cartones, y la colección no se duplica', T, async () => {
  const p = await comprar(A, [24, 25, 26]); assert.equal(p.total, 1500);
  const cat = await categorias(); assert.equal(cat[24].estado, 'reservado', 'pago por confirmar');
  assert.equal((await ap(`/api/admin/pagos/${p.id}/confirmar`)).status, 200);
  assert.equal((await aj('/api/admin/cartones'))[23].estado, 'jugando');
  assert.equal((await coleccion(A)).length, 3, 'siguen siendo 3');
  assert.equal(sql((d) => d.prepare("SELECT COUNT(*) n FROM movimientos_cartones WHERE accion = 'comprado' AND carton_numero IN (24,25,26)").get().n), 3, 'se registró una sola compra por cartón');
  assert.equal((await post('/api/jugador/compra', { cartones: [24] }, A)).status, 409, 'un cartón que está jugando no se paga otra vez');
  const nuevo = await comprarYConfirmar(A, [27]); assert.equal(nuevo.total, 500);
  assert.deepEqual((await coleccion(A)).map((c) => c.numero), [24, 25, 26, 27], 'el cartón nuevo se añade sin quitar los anteriores');
  assert.equal((await post('/api/jugador/compra', { cartones: [30] }, A)).status, 409, 'un cartón de otro jugador no se puede comprar');
});

test('4. Liberar o eliminar un cartón: solo el elegido, solo si no está jugando, queda disponible para otros; cerrar sesión no borra nada', T, async () => {
  const bad = await post('/api/jugador/coleccion/liberar', { cartones: [24] }, A); assert.equal(bad.status, 409); assert.match((await bad.json()).error, /está jugando en la partida/);
  assert.equal((await post('/api/jugador/coleccion/liberar', { cartones: [30], accion: 'eliminar' }, B)).status, 200, 'Beto elimina su cartón (no estaba jugando)');
  assert.equal((await categorias())[30].estado, 'disponible'); assert.deepEqual(await coleccion(B), []);
  assert.deepEqual((await coleccion(A)).map((c) => c.numero), [24, 25, 26, 27], 'los cartones de otros jugadores no se tocan');
  assert.ok(sql((d) => d.prepare("SELECT COUNT(*) n FROM movimientos_cartones WHERE accion = 'eliminado' AND carton_numero = 30").get().n) === 1);
  await comprarYConfirmar(D, [30]); // otra persona lo compra
  assert.equal((await post('/api/jugador/coleccion/liberar', { cartones: [30] }, A)).status, 404, 'no se puede liberar un cartón ajeno');
  // cerrar sesión no borra ni libera nada
  assert.equal((await post('/api/jugador/salir', {}, A)).status, 200); assert.equal((await get('/api/jugador/yo', A)).status, 401);
  const yo = (await get('/api/jugador/yo', D)).status; assert.equal(yo, 200);
  const re = await post('/api/jugador/entrar', { nombre: 'Ana', apellido: 'Prueba', codigo: 'J-0001' }); assert.equal(re.status, 200); A = re.headers.get('set-cookie').split(';')[0];
  assert.deepEqual((await coleccion(A)).map((c) => c.numero), [24, 25, 26, 27], 'tras cerrar sesión siguen siendo suyos');
  // la partida 2 termina; ahora Ana libera SOLO el 25
  assert.equal((await ap('/api/admin/partida/iniciar')).status, 200); await esperarFin(2);
  assert.equal((await post('/api/jugador/coleccion/liberar', { cartones: [25] }, A)).status, 200);
  assert.deepEqual((await coleccion(A)).map((c) => c.numero), [24, 26, 27]); assert.equal((await categorias())[25].estado, 'disponible');
  await comprarYConfirmar(C, [25]); assert.deepEqual((await coleccion(C)).map((c) => c.numero), [25]);
  assert.equal(sql((d) => d.prepare('SELECT COUNT(*) n FROM marcas').get().n, 0), 0, 'sin marcas pendientes');
});

test('5. Bloquear y eliminar jugadores (administrador): no con cartones pagados en partida sin terminar; bloquear libera y es reversible', T, async () => {
  const E = await jugador('Elena'), F = await jugador('Fabio'); await comprarYConfirmar(E, [50, 51]); await comprarYConfirmar(F, [60]);
  const idE = (await (await get('/api/jugador/yo', E)).json()).jugador.id;
  assert.equal((await ap(`/api/admin/jugadores/${idE}/bloqueo`, { bloqueado: true })).status, 409, 'cartones pagados en una partida sin terminar: no se bloquea');
  assert.equal((await ap(`/api/admin/jugadores/${idE}/eliminar`, { confirmar: true })).status, 409, 'ni se elimina');
  const abierta = (await aj('/api/admin/inicio')).proxima;
  const r = await ap('/api/admin/partida/cancelar', { partida_id: abierta.id, opcion: 'reembolso' }); assert.equal(r.status, 200);
  assert.deepEqual((await coleccion(E)).map((c) => c.numero), [50, 51], 'cancelar no quita los cartones');
  assert.equal((await ap(`/api/admin/jugadores/${idE}/eliminar`, { confirmar: true })).status, 409, 'con una devolución pendiente no se elimina hasta registrarla');
  // bloquear (reversible): libera sus cartones y no puede ingresar
  const b = await ap(`/api/admin/jugadores/${idE}/bloqueo`, { bloqueado: true }); assert.equal(b.status, 200); assert.equal((await b.json()).liberados, 2);
  const cat = await categorias(); assert.equal(cat[50].estado, 'disponible'); assert.equal(cat[51].estado, 'disponible');
  const y = await get('/api/jugador/yo', E); assert.equal(y.status, 403); assert.match((await y.json()).error, /cuenta está bloqueada/);
  const ent = await post('/api/jugador/entrar', { nombre: 'Elena', apellido: 'Prueba', codigo: 'J-' + String(idE).padStart(4, '0') }); assert.equal(ent.status, 403);
  assert.equal((await post('/api/jugador/compra', { cartones: [52] }, E)).status, 403, 'no participa');
  assert.equal((await aj('/api/admin/jugadores?q=Elena'))[0].bloqueado, 1, 'la cuenta se conserva');
  assert.equal((await ap(`/api/admin/jugadores/${idE}/bloqueo`, { bloqueado: false })).status, 200);
  assert.equal((await get('/api/jugador/yo', E)).status, 200, 'desbloqueada: vuelve a ingresar'); assert.deepEqual(await coleccion(E), [], 'sus cartones ya no estaban a su nombre');
  // la devolución se registra y después se puede eliminar (definitivo)
  for (const d of await aj('/api/admin/devoluciones?estado=pendiente')) assert.equal((await ap(`/api/admin/devoluciones/${d.id}/confirmar`)).status, 200);
  const antes = (await coleccion(F)).length; const pagos = sql((d) => d.prepare('SELECT COUNT(*) n FROM pagos WHERE jugador_id = ?').get(idE).n);
  const el = await ap(`/api/admin/jugadores/${idE}/eliminar`, { confirmar: true }); assert.equal(el.status, 200);
  assert.equal((await get('/api/jugador/yo', E)).status, 401); assert.equal((await post('/api/jugador/entrar', { nombre: 'Elena', apellido: 'Prueba', codigo: 'J-' + String(idE).padStart(4, '0') })).status, 404);
  assert.equal((await aj('/api/admin/jugadores?q=Elena')).length, 0); assert.equal((await coleccion(F)).length, antes, 'las cuentas de los demás no se afectan');
  assert.equal(sql((d) => d.prepare('SELECT COUNT(*) n FROM pagos WHERE jugador_id = ?').get(idE).n), pagos, 'el historial de pagos se conserva');
  assert.equal((await ap(`/api/admin/jugadores/${idE}/eliminar`, {})).status, 400, 'pide confirmación');
});

test('6. Cuando un jugador elimina su cuenta, sus cartones reservados quedan disponibles', T, async () => {
  const G = await jugador('Gina'); await comprarYConfirmar(G, [70, 71]); await post('/api/jugador/modo', { modo: 'manual' }, G); // en manual no gana sola: así no queda un premio pendiente
  assert.equal((await post('/api/jugador/eliminar-cuenta', { confirmar: true }, G)).status, 409, 'tiene cartones pagados en una partida sin terminar');
  const abierta = (await aj('/api/admin/inicio')).proxima; await ap('/api/admin/partida/cerrar-compras'); await ap('/api/admin/partida/iniciar'); await esperarFin(abierta.numero);
  assert.equal((await post('/api/jugador/eliminar-cuenta', { confirmar: true }, G)).status, 200);
  const cat = await categorias(); assert.equal(cat[70].estado, 'disponible'); assert.equal(cat[71].estado, 'disponible');
});

test('7. Ganancias: HOY = jornada de caja (se limpia 2 min después de cerrar y al reabrir), SEMANA lunes-domingo y MES se conservan', T, async () => {
  // La caja de la jornada actual debe estar abierta con partidas jugadas
  const g0 = await aj('/api/admin/garita'); assert.equal(g0.caja_abierta, true); assert.equal(g0.hoy_estado, 'jornada_abierta');
  const feeHoy = g0.cobrada.hoy.t; assert.ok(feeHoy >= 100, 'hay ganancias de la jornada');
  assert.equal(g0.cobrada.semana.t, g0.cobrada.hoy.t, 'sin otras partidas, semana = hoy'); assert.equal(g0.cobrada.mes.t, g0.cobrada.hoy.t);
  // Partidas de otras fechas insertadas directamente: domingo anterior (semana pasada), lunes de esta semana y último día del mes anterior
  const f = sql((d) => d.prepare("SELECT date('now','localtime','-6 days','weekday 1') AS lunes, date('now','localtime','-6 days','weekday 1','-1 day') AS domingo, date('now','localtime','start of month','-1 day') AS mesPasado, strftime('%Y-%m', 'now','localtime') AS mes").get());
  const ins = (fecha, nro, garita) => sql((d) => d.prepare("INSERT INTO partidas (numero, estado, iniciada_en, garita) VALUES (?, 'finalizada', ?, ?)").run(nro, fecha + ' 00:00:30', garita)); // de madrugada: antes de abrir la caja de hoy
  ins(f.domingo, 9001, 1000); ins(f.lunes, 9002, 10); ins(f.mesPasado, 9003, 100000);
  const g1 = await aj('/api/admin/garita');
  const enMes = (fecha) => fecha.slice(0, 7) === f.mes;
  assert.equal(g1.cobrada.semana.t, feeHoy + 10 + (f.domingo >= f.lunes ? 1000 : 0), 'el domingo anterior NO entra en la semana; el lunes sí');
  assert.equal(g1.cobrada.mes.t, feeHoy + 10 * enMes(f.lunes) + 1000 * enMes(f.domingo) + 100000 * enMes(f.mesPasado), 'el mes anterior no entra en el mes actual');
  assert.equal(g1.cobrada.hoy.t, feeHoy, 'las partidas de otros días no cambian HOY');
  sql((d) => d.prepare('DELETE FROM partidas WHERE numero >= 9001').run()); // limpieza de la prueba
  ins(f.lunes, 9100, 10); ins(f.mesPasado, 9101, 100000);
  const semana = (await aj('/api/admin/garita')).cobrada.semana.t, mes = (await aj('/api/admin/garita')).cobrada.mes.t;
  // Cerrar la caja: el indicador del día se mantiene hasta 2 minutos y luego se limpia; semana y mes no cambian
  const disp = (await aj('/api/admin/garita')).disponible;
  assert.equal((await ap('/api/admin/caja/cerrar', { contado: disp })).status, 200);
  const g2 = await aj('/api/admin/garita');
  assert.equal(g2.caja_abierta, false); assert.equal(g2.hoy_estado, 'cierre_reciente'); assert.ok(g2.hoy_limpia_en > 100 && g2.hoy_limpia_en <= 120);
  assert.equal(g2.cobrada.hoy.t, feeHoy, 'recién cerrada, todavía se ve la ganancia del día');
  assert.equal((await aj('/api/admin/caja/historial')).length, 1, 'el cierre queda en el historial');
  sql((d) => { d.exec('DROP TRIGGER cajas_cerradas_fijas'); d.prepare("UPDATE cajas SET cierre_en = datetime('now','-3 minutes') WHERE estado = 'cerrada'").run(); }); // (solo en la prueba) simula que pasaron 3 minutos
  const g3 = await aj('/api/admin/garita');
  assert.equal(g3.cobrada.hoy.t, 0, 'a los 2 minutos con la caja cerrada, el día vuelve a cero'); assert.equal(g3.hoy_estado, 'sin_jornada');
  assert.equal(g3.cobrada.semana.t, semana, 'la semana no se reinicia'); assert.equal(g3.cobrada.mes.t, mes, 'el mes no se reinicia');
  assert.equal((await aj('/api/admin/caja/historial')).length, 1, 'el historial no se borra al limpiar el indicador');
});

test('8. Reabrir la caja el mismo día reinicia HOY al instante (sin esperar 2 minutos) y conserva semana y mes; se ve la hora de apertura', T, async () => {
  assert.equal((await ap('/api/admin/caja/abrir', { inicial: 0 })).status, 200);
  const caja = await aj('/api/admin/caja'); assert.match(caja.caja.apertura_en, /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/, 'hora exacta de apertura');
  const g = await aj('/api/admin/garita'); assert.equal(g.apertura_en, caja.caja.apertura_en); assert.equal(g.cobrada.hoy.t, 0); assert.equal(g.hoy_estado, 'jornada_abierta');
  const semana = g.cobrada.semana.t, mes = g.cobrada.mes.t; assert.ok(semana > 0 && mes > 0, 'semana y mes se conservaron');
  // jornada nueva: una partida y un cierre
  const H = await jugador('Hugo'); await comprarYConfirmar(H, [80, 81]); await ap('/api/admin/partida/iniciar'); const nro = (await partidas()).find((p) => p.estado === 'en_juego' || p.estado === 'finalizada' && p.iniciada_en).numero;
  await hasta(async () => (await partidas()).every((p) => !['en_juego', 'pausada', 'bingo'].includes(p.estado)), 60000, 'termina');
  const g2 = await aj('/api/admin/garita'); assert.ok(g2.cobrada.hoy.t >= 100); assert.equal(g2.cobrada.semana.t, semana + g2.cobrada.hoy.t); assert.equal(g2.cobrada.mes.t, mes + g2.cobrada.hoy.t);
  assert.equal((await ap('/api/admin/caja/cerrar', { contado: g2.disponible })).status, 200);
  assert.equal((await aj('/api/admin/garita')).cobrada.hoy.t, g2.cobrada.hoy.t, 'cerrada hace segundos: aún se muestra');
  assert.equal((await ap('/api/admin/caja/abrir', { inicial: 0 })).status, 200); // se reabre a los pocos segundos
  const g3 = await aj('/api/admin/garita');
  assert.equal(g3.cobrada.hoy.t, 0, 'nueva jornada: HOY en cero de inmediato'); assert.equal(g3.hoy_estado, 'jornada_abierta');
  assert.equal(g3.cobrada.semana.t, g2.cobrada.semana.t, 'la semana se conserva'); assert.equal(g3.cobrada.mes.t, g2.cobrada.mes.t, 'el mes se conserva');
  const h = await aj('/api/admin/caja/historial'); assert.ok(h.length >= 2 && h.every((x) => /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(x.apertura_en) && x.cierre_en), 'el historial guarda apertura y cierre');
  assert.ok(nro > 0);
});

