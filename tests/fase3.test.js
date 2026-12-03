// Pruebas del motor del bingo: partidas, cierre de apuestas, sorteo, validación, premios, caja, estadísticas y voces.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { io } = require('socket.io-client');
const Database = require('better-sqlite3');
const { JSDOM } = require('jsdom');
const economia = require('../src/services/economia');
const PT = require('../src/services/patrones');

const ROOT = path.join(__dirname, '..');
const PORT = 3097, BASE = `http://localhost:${PORT}`;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bingo-f3-'));
const DB = path.join(dir, 'bingo.db');
let proc = null, adm = null;
const T = { timeout: 90000 };

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
async function arrancar() {
  proc = spawn(process.execPath, ['server.js'], { cwd: ROOT, env: { ...process.env, PORT: String(PORT), DB_PATH: DB, ADMIN_PASSWORD: '', NODE_ENV: 'test' }, stdio: 'ignore' });
  for (let i = 0; i < 60; i++) { try { if ((await fetch(BASE + '/api/public/health')).ok) return; } catch (_) {} await esperar(150); }
  throw new Error('El servidor no arrancó');
}
async function detener(senal = 'SIGTERM') { if (!proc) return; const p = proc; proc = null; p.kill(senal); await new Promise((r) => p.once('exit', r)); }
const J = (c) => ({ 'Content-Type': 'application/json', ...(c ? { cookie: c } : {}) });
const post = (u, b, c) => fetch(BASE + u, { method: 'POST', headers: J(c), body: JSON.stringify(b || {}) });
const get = (u, c) => fetch(BASE + u, { headers: c ? { cookie: c } : {} });
const aj = async (u) => (await get(u, adm)).json();
const ap = async (u, b) => post(u, b, adm);
const sql = (fn) => { const d = new Database(DB); try { return fn(d); } finally { d.close(); } };
const setCfg = (k, v) => sql((d) => d.prepare('UPDATE configuracion SET valor = ? WHERE clave = ?').run(String(v), k));
const publico = async () => (await get('/api/public/estado')).json();
async function jugador(nombre, capital) {
  const r = await post('/api/jugador/registro', { nombre, apellido: 'Prueba', capital });
  assert.equal(r.status, 200, nombre);
  return r.headers.get('set-cookie').split(';')[0];
}
async function comprarYConfirmar(cookie, nums) {
  const r = await post('/api/jugador/compra', { cartones: nums }, cookie);
  assert.equal(r.status, 200, 'compra ' + nums);
  const { pago } = await r.json();
  assert.equal((await ap(`/api/admin/pagos/${pago.id}/confirmar`)).status, 200);
  return pago;
}
async function hasta(fn, ms = 30000, q = '') { const t0 = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error('Tiempo agotado: ' + q); await esperar(15); } }
const esperarEstado = (estado, ms) => hasta(async () => { const p = await publico(); return p.partida?.estado === estado ? p : null; }, ms, 'estado ' + estado);

// ---- Verificación independiente de ganadores (no usa el código del servidor) ----
function completado(filas, grupos, ord) {
  let mejor = null;
  for (const g of grupos) {
    let max = 0, ok = true;
    for (const [r, c] of g) { const v = filas[r][c]; if (v === 0) continue; const o = ord.get(v); if (!o) { ok = false; break; } max = Math.max(max, o); }
    if (ok) mejor = mejor === null ? max : Math.min(mejor, max);
  }
  return mejor;
}
const filasR = [0, 1, 2, 3, 4];
const GT = []; for (const r of filasR) for (const c of [0, 1, 2]) GT.push([[r, c], [r, c + 1], [r, c + 2]]);
const GB = filasR.map((r) => filasR.map((c) => [r, c])); // bingo = fila horizontal completa
function verificarPartida(numeroPartida) {
  return sql((d) => {
    const p = d.prepare('SELECT * FROM partidas WHERE numero = ?').get(numeroPartida);
    const bolas = d.prepare('SELECT numero FROM bolas WHERE partida_id = ? ORDER BY orden').all(p.id).map((x) => x.numero);
    assert.equal(new Set(bolas).size, bolas.length, 'bola repetida');
    assert.ok(bolas.every((n) => n >= 1 && n <= 75));
    const ord = new Map(bolas.map((n, i) => [n, i + 1]));
    const cards = d.prepare("SELECT pc.carton_numero n, c.numeros FROM partida_cartones pc JOIN cartones c ON c.numero = pc.carton_numero WHERE pc.partida_id = ? AND pc.estado = 'confirmado'").all(p.id).map((x) => ({ n: x.n, f: JSON.parse(x.numeros) }));
    const res = {};
    for (const [tipo, grupos] of [['terna', GT], ['bingo', GB]]) {
      const co = cards.map((c) => ({ n: c.n, co: completado(c.f, grupos, ord) })).filter((x) => x.co !== null);
      const min = co.length ? Math.min(...co.map((x) => x.co)) : null;
      const esperados = co.filter((x) => x.co === min).map((x) => x.n).sort((a, b) => a - b);
      const reales = d.prepare('SELECT carton_numero n, premio, estado_pago FROM ganadores WHERE partida_id = ? AND tipo = ? ORDER BY carton_numero').all(p.id, tipo);
      assert.deepEqual(reales.map((x) => x.n), esperados, `ganadores de ${tipo} de la partida ${numeroPartida}`);
      res[tipo] = { esperados, reales, min };
    }
    assert.equal(bolas.length, res.bingo.min ?? bolas.length, 'la máquina debe detenerse en la bola del bingo');
    return { p, bolas, ...res, cartones: cards.length };
  });
}

before(async () => {
  await arrancar();
  const r = await post('/api/admin/login', { usuario: 'admin', password: 'admin123' });
  adm = r.headers.get('set-cookie').split(';')[0];
  setCfg('velocidad_segundos', 0.02); setCfg('pausa_terna_segundos', 0); setCfg('gracia_bingo_segundos', 1); setCfg('garita_fija', 1000);
});
after(async () => { await detener(); fs.rmSync(dir, { recursive: true, force: true }); });

const pool = []; // 10 jugadores
let juego1 = null;

test('1. Economía: ejemplos del documento, enteros exactos y sobrante registrado', () => {
  assert.deepEqual(economia.calcular(100000, { garita_fija: 0, garita_pct: 0, pct_terna: 40 }), { recaudado: 100000, garita: 0, fondo_premios: 100000, fondo_terna: 40000, fondo_bingo: 60000 });
  const e = economia.calcular(100000, { garita_fija: 1000, pct_terna: 40 });
  assert.deepEqual([e.garita, e.fondo_premios, e.fondo_terna, e.fondo_bingo], [1000, 99000, 39600, 59400]);
  for (const [t, b] of [[30, 70], [40, 60], [50, 50]]) { const x = economia.calcular(77777, { garita_fija: 1234, pct_terna: t }); assert.equal(x.fondo_terna + x.fondo_bingo, x.fondo_premios); assert.equal(x.garita + x.fondo_premios, 77777); }
  assert.deepEqual(economia.repartir(59400, 3), { cada: 19800, sobrante: 0 });
  assert.deepEqual(economia.repartir(60000, 3), { cada: 20000, sobrante: 0 });
  assert.deepEqual(economia.repartir(100, 3), { cada: 33, sobrante: 1 });
  assert.equal(economia.calcular(500, { garita_fija: 1000, pct_terna: 40 }).garita, 500); // la garita nunca supera lo recaudado
});

test('2. Patrones: terna = 3 casillas consecutivas de una fila; LIBRE cuenta como marcada', () => {
  const f = [[1, 16, 31, 46, 61], [2, 17, 32, 47, 62], [3, 18, 0, 48, 63], [4, 19, 33, 49, 64], [5, 20, 34, 50, 65]];
  const ord = (...n) => new Map(n.map((x, i) => [x, i + 1]));
  assert.equal(PT.ordenCompletado(f, PT.TERNAS, ord(1, 16, 31), null), 3);
  assert.equal(PT.ordenCompletado(f, PT.TERNAS, ord(3, 18), null), 2, 'dos números + LIBRE completan la terna');
  assert.equal(PT.ordenCompletado(f, PT.TERNAS, ord(1, 31, 46), null), null, 'no consecutivas = no es terna');
  assert.equal(PT.ordenCompletado(f, PT.TERNAS, ord(1, 2, 3), null), null, 'una columna no es terna horizontal');
  assert.equal(PT.ordenCompletado(f, PT.PATRONES.horizontal, ord(3, 18, 48, 63), null), 4);
  assert.equal(PT.ordenCompletado(f, PT.PATRONES.vertical, ord(1, 2, 3, 4, 5), null), 5);
  assert.equal(PT.ordenCompletado(f, PT.PATRONES.diagonal, ord(1, 17, 49, 65), null), 4, 'diagonal con LIBRE en el centro');
  assert.equal(PT.ordenCompletado(f, PT.TERNAS, ord(1, 16, 31), new Set([1, 16])), null, 'en modo manual faltó marcar el 31');
});

test('3. Configuración: los porcentajes deben sumar exactamente 100', async () => {
  assert.equal((await fetch(BASE + '/api/admin/configuracion', { method: 'PUT', headers: J(adm), body: JSON.stringify({ pct_terna: 30, pct_bingo: 60 }) })).status, 400);
  assert.equal((await fetch(BASE + '/api/admin/configuracion', { method: 'PUT', headers: J(adm), body: JSON.stringify({ pct_terna: 30 }) })).status, 400);
  assert.equal((await fetch(BASE + '/api/admin/configuracion', { method: 'PUT', headers: J(adm), body: JSON.stringify({ pct_terna: 30, pct_bingo: 70 }) })).status, 200);
  assert.equal((await fetch(BASE + '/api/admin/configuracion', { method: 'PUT', headers: J(adm), body: JSON.stringify({ pct_terna: 40, pct_bingo: 60 }) })).status, 200);
  const v = async (b) => (await fetch(BASE + '/api/admin/configuracion', { method: 'PUT', headers: J(adm), body: JSON.stringify(b) })).status;
  assert.equal(await v({ vol_numeros: 101 }), 400); assert.equal(await v({ voz_numeros_activa: 'si' }), 400);
  assert.equal(await v({ vol_numeros: 80, vol_ganadores: 60, voz_numeros_activa: true, voz_ganadores_activa: true }), 200);
  const p = await publico(); assert.equal(p.config.vol_numeros, 80); assert.equal(p.config.vol_ganadores, 60);
  await v({ vol_numeros: 100, vol_ganadores: 100 });
});

test('4. Caja: abrir con dinero inicial', T, async () => {
  assert.equal((await ap('/api/admin/caja/abrir', { inicial: 10000 })).status, 200);
  assert.equal((await ap('/api/admin/caja/abrir', { inicial: 5 })).status, 409);
});

test('5. Cerrar compras: aun con pagos pendientes; los pendientes se pueden confirmar; iniciar guarda la economía', T, async () => {
  const nombres = ['Ana', 'Beto', 'Carla', 'Diego', 'Elena', 'Fabio', 'Gina', 'Hugo', 'Irene', 'Jorge'];
  for (const n of nombres) pool.push(await jugador(n));
  assert.equal((await ap('/api/admin/partida/cerrar-compras')).status, 409, 'sin cartones no se puede cerrar');
  for (let i = 0; i < 8; i++) await comprarYConfirmar(pool[i], Array.from({ length: 8 }, (_, k) => i * 8 + k + 1));
  const pend = await (await post('/api/jugador/compra', { cartones: Array.from({ length: 8 }, (_, k) => 65 + k) }, pool[8])).json(); // queda PENDIENTE
  const r = await ap('/api/admin/partida/cerrar-compras');
  assert.equal(r.status, 200, 'cerrar compras funciona con pagos pendientes');
  const p = (await r.json()).partida;
  assert.equal(p.estado, 'apuestas_cerradas');
  assert.equal(p.fondo_premios, null, 'la economía se guarda al iniciar, cuando ya no hay pendientes');
  assert.equal((await ap('/api/admin/partida/cerrar-compras')).status, 409, 'no se cierra dos veces');
  assert.equal((await ap('/api/admin/partida/iniciar')).status, 409, 'con un pago pendiente no se puede iniciar');
  assert.equal((await ap(`/api/admin/pagos/${pend.pago.id}/confirmar`)).status, 200, 'aunque las compras estén cerradas, se confirma el pago pendiente');
  assert.equal((await post('/api/jugador/compra', { cartones: [90] }, pool[9])).status, 200, 'las compras nuevas van a la siguiente partida');
  const rej = (await get('/api/admin/pagos?estado=pendiente', adm).then((x) => x.json()))[0]; await ap(`/api/admin/pagos/${rej.id}/rechazar`);
  // cambiar porcentajes antes de iniciar NO altera la partida (las reglas se guardaron al cerrar compras)
  await fetch(BASE + '/api/admin/configuracion', { method: 'PUT', headers: J(adm), body: JSON.stringify({ pct_terna: 50, pct_bingo: 50, garita_fija: 0 }) });
  const ini = await ap('/api/admin/partida/iniciar'); assert.equal(ini.status, 200); setCfg('velocidad_segundos', 5);
  await ap('/api/admin/partida/pausar');
  const q = await aj('/api/admin/partidas/' + p.id);
  assert.equal(q.recaudado, 72 * 500); assert.equal(q.pct_terna, 40); assert.equal(q.garita, 1000);
  assert.equal(q.fondo_premios, 72 * 500 - 1000); assert.equal(q.fondo_terna + q.fondo_bingo, q.fondo_premios); assert.equal(q.fondo_terna, Math.floor(q.fondo_premios * 0.4));
  await fetch(BASE + '/api/admin/configuracion', { method: 'PUT', headers: J(adm), body: JSON.stringify({ pct_terna: 40, pct_bingo: 60, garita_fija: 1000 }) });
  await ap('/api/admin/partida/reanudar'); setCfg('velocidad_segundos', 0.02);
  await esperarEstado('finalizada', 60000);
  juego1 = verificarPartida(1);
  assert.equal(juego1.cartones, 72); assert.equal(juego1.p.fondo_premios, 72 * 500 - 1000);
});

test('6. Compra con partida en curso: va a la SIGUIENTE; un cartón en juego no se puede comprar para otra partida', T, async () => {
  const tarde = await jugador('Tarde');
  const yo = await (await get('/api/jugador/yo', tarde)).json();
  assert.equal(yo.compra.partida, 2);
  const pg = await comprarYConfirmar(tarde, [92, 93]);
  assert.equal((await (await get('/api/admin/pagos?estado=resueltos', adm)).json())[0].partida_numero, 2);
  assert.equal((await aj('/api/admin/cartones?partida=2'))[91].jugador, 'Tarde Prueba');
  assert.equal((await ap(`/api/admin/pagos/${pg.id}/confirmar`)).status, 409);
  const j = await (await get('/api/jugador/yo', tarde)).json();
  assert.equal(j.juego.partida.numero, 2); assert.equal(j.juego.cartones.length, 2);
});

test('7. Iniciar, pausar y reanudar conservando los números; el cambio de estilo no altera la partida', T, async () => {
  assert.equal((await ap('/api/admin/partida/pausar')).status, 409);
  assert.equal((await ap('/api/admin/partida/reanudar')).status, 409);
  setCfg('velocidad_segundos', 0.15);
  const evs = []; const tv = io(BASE, { auth: { rol: 'pantalla' }, transports: ['websocket'], reconnection: false });
  tv.on('estado-juego', (e) => evs.push(e)); tv.on('cambiar-estilo-pantalla', (e) => evs.push({ estilo: e.estilo }));
  await new Promise((r) => tv.on('connect', r));
  assert.equal((await ap('/api/admin/partida/iniciar')).status, 200);
  assert.equal((await ap('/api/admin/partida/iniciar')).status, 409);
  const p3 = await hasta(async () => { const p = await publico(); return p.bolas.length >= 3 ? p : null; }, 10000, '3 bolas');
  assert.equal((await ap('/api/admin/caja/cerrar', { contado: 0 })).status, 409, 'no se cierra la caja con una partida en curso');
  const ant = (await publico()).bolas.slice();
  await ap('/api/admin/partida/pausar');
  const n1 = (await publico()).bolas.length; await esperar(500);
  const p4 = await publico(); assert.equal(p4.bolas.length, n1); assert.equal(p4.partida.estado, 'pausada'); assert.deepEqual(p4.bolas.slice(0, ant.length), ant);
  await ap('/api/admin/partida/reanudar');
  await hasta(async () => (await publico()).bolas.length > n1, 5000, 'sigue sacando bolas');
  // cambio de estilo en pleno sorteo: mismas bolas, misma partida
  const antes = await publico();
  assert.equal((await ap('/api/admin/estilo', { estilo: 'moderno' })).status, 200);
  const desp = await publico();
  assert.equal(desp.estilo, 'moderno'); assert.equal(desp.partida.numero, antes.partida.numero); assert.deepEqual(desp.bolas.slice(0, antes.bolas.length), antes.bolas);
  assert.equal((await ap('/api/admin/estilo', { estilo: 'clasico' })).status, 200);
  setCfg('velocidad_segundos', 0.02);
  const fin = await esperarEstado('finalizada', 60000);
  tv.close();
  const lens = evs.filter((e) => e.bolas).map((e) => e.bolas.length);
  for (let i = 1; i < lens.length; i++) assert.ok(lens[i] >= lens[i - 1], 'las bolas nunca retroceden');
  assert.ok(evs.some((e) => e.estilo === 'moderno'));
  const v2 = verificarPartida(2);
  assert.equal(v2.cartones, 2);
  assert.equal(fin.partida.numero, 2);
});

test('8. Ganadores validados por el servidor = verificación independiente; premios repartidos exactos', () => {
  const p = juego1.p, gT = juego1.terna.reales, gB = juego1.bingo.reales;
  assert.ok(gB.length >= 1, 'hay bingo'); assert.ok(gT.length >= 1, 'hay terna');
  const sumT = gT.reduce((s, x) => s + x.premio, 0), sumB = gB.reduce((s, x) => s + x.premio, 0);
  assert.equal(sumT + p.sobrante_terna, p.fondo_terna); assert.equal(sumB + p.sobrante_bingo, p.fondo_bingo);
  assert.ok(gT.every((x) => x.premio === gT[0].premio)); assert.ok(gB.every((x) => x.premio === gB[0].premio));
  assert.ok(p.sobrante_terna < gT.length && p.sobrante_bingo < gB.length);
  console.log(`   (partida 1: ${juego1.bolas.length} bolas, ${gT.length} ganador(es) de terna, ${gB.length} de bingo)`);
});

test('9. Varias partidas automáticas seguidas: siempre coinciden con la verificación independiente (incluye empates)', T, async () => {
  let empates = 0;
  for (let g = 3; g <= 6; g++) {
    for (let i = 0; i < 9; i++) await comprarYConfirmar(pool[i], Array.from({ length: 8 }, (_, k) => i * 8 + k + 1));
    assert.equal((await ap('/api/admin/partida/cerrar-apuestas')).status, 200);
    assert.equal((await ap('/api/admin/partida/iniciar')).status, 200);
    await esperarEstado('finalizada', 60000);
    const v = verificarPartida(g);
    if (v.terna.reales.length > 1 || v.bingo.reales.length > 1) empates++;
    assert.ok(v.terna.reales.length >= 1 && v.bingo.reales.length >= 1);
  }
  console.log(`   (4 partidas más verificadas; con varios ganadores a la vez: ${empates})`);
});

test('10. Pago de premios: individual, sin duplicados, pagar todos con confirmación y trazabilidad', T, async () => {
  const lista = await aj('/api/admin/ganadores?tipo=terna&estado=pendiente');
  assert.ok(lista.length >= 2);
  const uno = lista[0];
  assert.equal((await ap(`/api/admin/ganadores/${uno.id}/pagar`)).status, 200);
  assert.equal((await ap(`/api/admin/ganadores/${uno.id}/pagar`)).status, 409, 'no se paga dos veces');
  const pend = await aj('/api/admin/ganadores?tipo=terna&estado=pendiente');
  const total = pend.reduce((s, g) => s + g.premio, 0);
  assert.equal((await ap('/api/admin/premios/pagar-todos', { tipo: 'terna', total: total + 1 })).status, 409, 'si el total no coincide con lo confirmado, no paga');
  assert.equal((await aj('/api/admin/ganadores?tipo=terna&estado=pendiente')).length, pend.length);
  const ok = await (await ap('/api/admin/premios/pagar-todos', { tipo: 'terna', total })).json();
  assert.equal(ok.pagados, pend.length); assert.equal(ok.total, total);
  assert.equal((await ap('/api/admin/premios/pagar-todos', { tipo: 'terna', total: 0 })).status, 409, 'ya no queda nada por pagar');
  const registros = sql((d) => d.prepare("SELECT COUNT(*) n FROM auditoria WHERE accion = 'pagar_premio' AND detalle LIKE 'terna%'").get().n);
  assert.equal(registros, 1 + pend.length, 'cada pago quedó registrado individualmente');
  assert.equal(sql((d) => d.prepare("SELECT COUNT(*) n FROM ganadores WHERE tipo = 'terna' AND estado_pago = 'pendiente' AND partida_id <= 6").get().n), 0);
  assert.throws(() => sql((d) => d.prepare('DELETE FROM ganadores').run()), /no se pueden borrar/);
  assert.throws(() => sql((d) => d.prepare('DELETE FROM pagos').run()), /no se pueden borrar/);
  assert.throws(() => sql((d) => d.prepare('UPDATE bolas SET numero = 1').run()), /no se pueden modificar/);
  assert.throws(() => sql((d) => d.prepare('DELETE FROM bolas').run()), /no se pueden borrar/);
  const inicio = await aj('/api/admin/inicio');
  assert.ok(inicio.ganadores.terna.length && inicio.ganadores.bingo.length, 'INICIO muestra los ganadores');
  assert.ok(inicio.premios.bingo.pendiente > 0);
});

test('11. Modo manual: reclamación incorrecta rechazada; correcta aceptada; sin duplicados; la máquina se detiene en el bingo', T, async () => {
  const ana = pool[0]; // única jugadora de esta partida y en modo manual: así el bingo solo puede venir de su reclamación
  const cartones = [1, 2, 3, 4, 5, 6, 7, 8];
  await comprarYConfirmar(ana, cartones);
  assert.equal((await post('/api/jugador/modo', { modo: 'manual' }, ana)).status, 200);
  assert.equal((await ap('/api/admin/partida/cerrar-apuestas')).status, 200);
  setCfg('velocidad_segundos', 0.2);
  assert.equal((await post('/api/jugador/modo', { modo: 'manual' }, ana)).status, 200, 'con apuestas cerradas aún puede cambiar el modo');
  assert.equal((await ap('/api/admin/partida/iniciar')).status, 200);
  assert.equal((await post('/api/jugador/modo', { modo: 'automatico' }, ana)).status, 409, 'ya empezó: no cambia el modo');
  const rec0 = await (await post('/api/jugador/reclamar', { carton: 1, tipo: 'terna' }, ana)).json();
  assert.equal(rec0.ok, false); assert.equal(rec0.mensaje, 'Validación no exitosa. El cartón todavía no cumple el patrón ganador.');
  assert.equal((await post('/api/jugador/reclamar', { carton: 9, tipo: 'terna' }, ana)).status, 403, 'no puede reclamar con el cartón de otro');
  const cartas = (await (await get('/api/jugador/yo', ana)).json()).juego.cartones;
  // Esperar a que algún cartón complete una terna con las bolas sorteadas
  let hallada = null;
  await hasta(async () => {
    const p = await publico(); const ord = new Map(p.bolas.map((n, i) => [n, i + 1]));
    for (const c of cartas) for (const g of GT) { if (g.every(([r, k]) => c.numeros[r][k] === 0 || ord.has(c.numeros[r][k]))) { hallada = { c, g }; return true; } }
    return false;
  }, 30000, 'terna posible');
  const nums = hallada.g.map(([r, k]) => hallada.c.numeros[r][k]).filter((n) => n !== 0);
  const sinMarcar = await (await post('/api/jugador/reclamar', { carton: hallada.c.numero, tipo: 'terna' }, ana)).json();
  assert.equal(sinMarcar.ok, false, 'salieron los números pero no los marcó: el botón solo no gana');
  assert.equal((await post('/api/jugador/marcar', { carton: hallada.c.numero, numero: 99999 }, ana)).status, 400, 'no puede marcar un número que no está en el cartón');
  for (const n of nums) assert.equal((await post('/api/jugador/marcar', { carton: hallada.c.numero, numero: n, marcado: true }, ana)).status, 200);
  const buena = await (await post('/api/jugador/reclamar', { carton: hallada.c.numero, tipo: 'terna' }, ana)).json();
  assert.equal(buena.ok, true); assert.equal(buena.mensaje, 'Validación exitosa. Ana Prueba ha conseguido TERNA.');
  const dup = await (await post('/api/jugador/reclamar', { carton: hallada.c.numero, tipo: 'terna' }, ana)).json();
  assert.equal(dup.ok, false); assert.equal(dup.duplicada, true);
  assert.equal(sql((d) => d.prepare("SELECT COUNT(*) n FROM ganadores WHERE tipo = 'terna' AND carton_numero = ? AND partida_id = (SELECT id FROM partidas WHERE numero = 7)").get(hallada.c.numero).n), 1);
  const inv = sql((d) => d.prepare('SELECT COUNT(*) n FROM reclamaciones WHERE valida = 0').get().n); assert.ok(inv >= 2, 'las reclamaciones rechazadas quedan registradas');
  const pub = await publico(); assert.equal(pub.anuncio.tipo, 'terna'); assert.match(pub.anuncio.texto, /Ana Prueba ha conseguido TERNA/);
  // Ahora el bingo (fila completa)
  let fila = null;
  await hasta(async () => {
    const p = await publico(); const ord = new Map(p.bolas.map((n, i) => [n, i + 1]));
    for (const c of cartas) for (const g of GB) { if (g.every(([r, k]) => c.numeros[r][k] === 0 || ord.has(c.numeros[r][k]))) { fila = { c, g }; return true; } }
    return p.partida.estado === 'finalizada';
  }, 60000, 'fila completa');
  assert.ok(fila, 'hubo una fila completa antes de agotar las 75 bolas');
  const nb = fila.g.map(([r, k]) => fila.c.numeros[r][k]).filter((n) => n !== 0);
  for (const n of nb) await post('/api/jugador/marcar', { carton: fila.c.numero, numero: n, marcado: true }, ana);
  const bingo = await (await post('/api/jugador/reclamar', { carton: fila.c.numero, tipo: 'bingo' }, ana)).json();
  assert.equal(bingo.ok, true); assert.equal(bingo.mensaje, 'Validación exitosa. Ana Prueba ha conseguido BINGO.');
  const quieto = (await publico()).bolas.length; await esperar(700);
  const p2 = await publico(); assert.equal(p2.bolas.length, quieto, 'la máquina se detuvo con el bingo'); assert.equal(p2.partida.estado, 'bingo');
  assert.equal(p2.anuncio.tipo, 'bingo');
  await esperarEstado('finalizada', 10000);
  const g = sql((d) => d.prepare("SELECT origen, premio FROM ganadores WHERE tipo = 'bingo' AND carton_numero = ? AND partida_id = (SELECT id FROM partidas WHERE numero = 7)").get(fila.c.numero));
  assert.equal(g.origen, 'manual'); assert.ok(g.premio > 0);
  assert.equal((await post('/api/jugador/reclamar', { carton: fila.c.numero, tipo: 'bingo' }, ana)).status, 409, 'partida finalizada: ya no se reclama');
});

test('12. Estadísticas del jugador: capital $20.000, gasta $5.000, gana $7.000 pagados', T, async () => {
  const c = await jugador('Estadistica', '$ 20.000');
  const e0 = await (await get('/api/jugador/estadisticas', c)).json();
  assert.equal(e0.capital_declarado, 20000); assert.equal(e0.saldo_estimado, 20000); assert.equal(e0.neto, 0); assert.equal(e0.estado, 'SIN MOVIMIENTOS');
  await comprarYConfirmar(c, [73, 74, 75, 76, 77, 78, 79, 80, 81, 82]); // 10 × $500 = $5.000 (cartones libres: los otros ya tienen dueño)
  const e1 = await (await get('/api/jugador/estadisticas', c)).json();
  assert.deepEqual([e1.gastado, e1.ganado, e1.saldo_estimado, e1.neto, e1.estado], [5000, 0, 15000, -5000, 'PÉRDIDA']);
  // un premio de $7.000 todavía pendiente NO cuenta como ganancia
  const yoId = (await (await get('/api/jugador/yo', c)).json()).jugador.id;
  const gid = sql((d) => { d.prepare("INSERT INTO ganadores (partida_id, tipo, carton_numero, jugador_id, bola_orden, origen, premio) VALUES ((SELECT id FROM partidas WHERE numero = 1), 'bingo', 99, ?, 1, 'manual', 7000)").run(yoId); return d.prepare('SELECT last_insert_rowid() id').get().id; });
  const e2 = await (await get('/api/jugador/estadisticas', c)).json();
  assert.deepEqual([e2.ganado, e2.premios_por_cobrar, e2.saldo_estimado, e2.neto], [0, 7000, 15000, -5000]);
  assert.equal((await ap(`/api/admin/ganadores/${gid}/pagar`)).status, 200);
  const e3 = await (await get('/api/jugador/estadisticas', c)).json();
  assert.deepEqual([e3.gastado, e3.ganado, e3.saldo_estimado, e3.neto, e3.estado], [5000, 7000, 22000, 2000, 'GANANCIA']);
  // recuperación: gasta 5.000 y gana 5.000
  const r = await jugador('Recupera', '20000'); await comprarYConfirmar(r, [83, 84, 85, 86, 87, 88, 89, 91, 94, 100]);
  const rid = (await (await get('/api/jugador/yo', r)).json()).jugador.id;
  const g2 = sql((d) => { d.prepare("INSERT INTO ganadores (partida_id, tipo, carton_numero, jugador_id, bola_orden, origen, premio) VALUES ((SELECT id FROM partidas WHERE numero = 1), 'bingo', 98, ?, 1, 'manual', 5000)").run(rid); return d.prepare('SELECT last_insert_rowid() id').get().id; });
  await ap(`/api/admin/ganadores/${g2}/pagar`);
  const e4 = await (await get('/api/jugador/estadisticas', r)).json();
  assert.deepEqual([e4.neto, e4.saldo_estimado, e4.estado], [0, 20000, 'RECUPERACIÓN']);
  // el capital es opcional y editable
  const sin = await jugador('Sin Capital'); assert.equal((await (await get('/api/jugador/estadisticas', sin)).json()).saldo_estimado, null);
  assert.equal((await post('/api/jugador/capital', { capital: 'abc' }, sin)).status, 400);
  assert.equal((await (await post('/api/jugador/capital', { capital: '15.000' }, sin)).json()).saldo_estimado, 15000);
  assert.ok(e3.partidas.length >= 1);
});

test('13. Comprobantes y cerrar sesión: nada se pierde; se vuelve a entrar con nombre y código', T, async () => {
  const c = await jugador('Maria Jose', ''); const yo = (await (await get('/api/jugador/yo', c)).json()).jugador;
  await comprarYConfirmar(c, [95, 96]);
  const rej = await (await post('/api/jugador/compra', { cartones: [97] }, c)).json(); await ap(`/api/admin/pagos/${rej.pago.id}/rechazar`);
  const antes = await (await get('/api/jugador/comprobantes', c)).json();
  assert.equal(antes.length, 2); assert.equal(antes[0].estado_pago, 'Rechazado'); assert.equal(antes[1].estado_pago, 'Confirmado'); assert.equal(antes[1].cantidad, 2); assert.ok(antes[1].partida >= 8);
  assert.equal((await post('/api/jugador/salir', {}, c)).status, 200);
  assert.equal((await get('/api/jugador/yo', c)).status, 401, 'la cookie anterior ya no sirve');
  assert.equal(sql((d) => d.prepare("SELECT COUNT(*) n FROM partida_cartones WHERE jugador_id = ? AND estado = 'confirmado'").get(yo.id).n), 2, 'los cartones pagados NO se liberan al cerrar sesión');
  assert.equal((await post('/api/jugador/entrar', { nombre: 'Maria Jose', apellido: 'Prueba', codigo: 'J-9999' })).status, 404);
  assert.equal((await post('/api/jugador/entrar', { nombre: 'Maria Jose', apellido: 'Otra', codigo: yo.codigo })).status, 404);
  const r = await post('/api/jugador/entrar', { nombre: 'maría josé', apellido: 'PRUEBA', codigo: yo.codigo.toLowerCase() }); // sin importar mayúsculas ni tildes
  assert.equal(r.status, 200);
  const c2 = r.headers.get('set-cookie').split(';')[0];
  const despues = await (await get('/api/jugador/comprobantes', c2)).json(); assert.deepEqual(despues, antes);
  assert.equal((await (await get('/api/jugador/estadisticas', c2)).json()).gastado, 1000);
  const det = await (await get(`/api/jugador/comprobante/${antes[1].id}`, c2)).json(); assert.equal(det.estado, 'confirmado');
  assert.equal((await get(`/api/jugador/comprobante/${antes[1].id}`, pool[0])).status, 404, 'no se ven los comprobantes de otra persona');
});

test('14. Tiempo real: cierre de apuestas, inicio y ganadores llegan a los paneles', T, async () => {
  const j = await jugador('Observa'); await comprarYConfirmar(j, [98, 99]);
  const sJ = io(BASE, { auth: { rol: 'jugador' }, extraHeaders: { cookie: j }, transports: ['websocket'], reconnection: false });
  const sT = io(BASE, { auth: { rol: 'pantalla' }, transports: ['websocket'], reconnection: false });
  const sA = io(BASE, { auth: { rol: 'admin' }, extraHeaders: { cookie: adm }, transports: ['websocket'], reconnection: false });
  await Promise.all([sJ, sT, sA].map((s) => new Promise((r) => s.on('connect', r))));
  const esp = (s, ev, pred = () => true) => new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('no llegó ' + ev)), 8000); s.on(ev, (d) => { if (pred(d)) { clearTimeout(t); res(d); } }); });
  const cerrado = Promise.all([esp(sJ, 'estado-juego', (e) => e.partida.estado === 'apuestas_cerradas'), esp(sT, 'estado-juego', (e) => e.partida.estado === 'apuestas_cerradas')]);
  await ap('/api/admin/partida/cerrar-apuestas'); await cerrado;
  const val = esp(sA, 'validacion'), ter = esp(sT, 'estado-juego', (e) => e.anuncio.tipo === 'terna'), bola = esp(sJ, 'estado-juego', (e) => e.bolas.length >= 1);
  await ap('/api/admin/partida/iniciar'); await bola; const v = await val; await ter;
  assert.match(v.texto, /^Validación exitosa\. .* ha(n)? conseguido (TERNA|BINGO)/);
  await esperarEstado('finalizada', 60000);
  [sJ, sT, sA].forEach((s) => s.close());
});

test('15. Caja: solo cierra si el dinero coincide; guarda ventas, devoluciones, premios y ganancia; historial inmodificable', T, async () => {
  assert.equal((await ap('/api/admin/caja/movimiento', { tipo: 'egreso', concepto: 'Compra de bolsas', monto: 3500 })).status, 200);
  assert.equal((await ap('/api/admin/garita/movimiento', { tipo: 'ingreso', concepto: 'Aporte', monto: 1000 })).status, 200);
  assert.equal((await ap('/api/admin/caja/movimiento', { tipo: 'egreso', concepto: 'x', monto: 5 })).status, 400);
  const g = await aj('/api/admin/garita'); const r = g.resumen;
  const rec = sql((d) => d.prepare("SELECT COALESCE(SUM(total),0) t FROM pagos WHERE estado = 'confirmado'").get().t);
  const pag = sql((d) => d.prepare("SELECT COALESCE(SUM(premio),0) t FROM ganadores WHERE estado_pago = 'pagado'").get().t);
  assert.equal(r.ventas, rec); assert.equal(r.premios_pagados, pag); assert.ok(r.premios_pendientes > 0); assert.ok(r.garita >= 1000); assert.equal(r.devoluciones, 0);
  assert.equal(g.disponible, 10000 + rec - pag + 1000 - 3500); assert.ok(g.movimientos.some((m) => m.tipo === 'venta') && g.movimientos.some((m) => m.tipo === 'egreso'));
  assert.equal((await aj('/api/admin/caja')).saldo, undefined, 'abrir/cerrar caja no muestra el saldo: se cuenta primero');
  const MAL = 'El dinero ingresado no coincide con el saldo registrado. Por favor, verifica si hace falta dinero o si tienes dinero de más.';
  const menos = await (await ap('/api/admin/caja/verificar', { contado: g.disponible - 500 })).json();
  assert.deepEqual([menos.coincide, menos.diferencia, menos.mensaje, menos.falta], [false, -500, MAL, true]);
  const mas = await (await ap('/api/admin/caja/verificar', { contado: g.disponible + 500 })).json(); assert.equal(mas.sobra, true);
  for (const c of [g.disponible - 500, g.disponible + 500]) assert.equal((await ap('/api/admin/caja/cerrar', { contado: c, justificacion: 'Ajuste autorizado por el dueño' })).status, 409, 'con diferencia NUNCA se cierra, ni con justificación');
  assert.equal((await aj('/api/admin/caja')).abierta, true);
  const bien = await (await ap('/api/admin/caja/verificar', { contado: g.disponible })).json();
  assert.equal(bien.coincide, true); assert.equal(bien.mensaje, '¡MUCHAS GRACIAS! EL DINERO ESTÁ COMPLETO. TODOS LOS VALORES COINCIDEN.');
  const ok = (await (await ap('/api/admin/caja/cerrar', { contado: g.disponible })).json()).cierre;
  assert.deepEqual([ok.estado, ok.diferencia, ok.cerrada_por, ok.contado, ok.esperado, ok.recaudado, ok.devoluciones, ok.premios_pagados, ok.ganancia], ['cerrada', 0, 'admin', g.disponible, g.disponible, rec, 0, pag, rec - pag]);
  assert.ok(ok.cierre_en && ok.mes >= 1 && ok.anio >= 2026);
  assert.equal((await aj('/api/admin/caja/historial')).length, 1);
  assert.throws(() => sql((d) => d.prepare("UPDATE cajas SET contado = 1 WHERE estado = 'cerrada'").run()), /no se puede modificar/);
  assert.throws(() => sql((d) => d.prepare('DELETE FROM cajas').run()), /no se puede borrar/);
  assert.equal((await aj('/api/admin/caja')).abierta, false);
  const c = await jugador('Sin Caja'); const bloqueo = await post('/api/jugador/compra', { cartones: [99] }, c);
  assert.equal(bloqueo.status, 403); assert.equal((await bloqueo.json()).error, 'Por favor, acércate al administrador para que habilite el juego.');
  assert.equal((await (await get('/api/jugador/yo', c)).json()).compra.caja_abierta, false);
});

test('16. Reinicio a mitad de partida: queda PAUSADA con los mismos números y el administrador decide', T, async () => {
  assert.equal((await ap('/api/admin/caja/abrir', { inicial: 0 })).status, 200);
  const j = await jugador('Persona'); await comprarYConfirmar(j, [97]);
  setCfg('velocidad_segundos', 0.2);
  await ap('/api/admin/partida/cerrar-apuestas'); await ap('/api/admin/partida/iniciar');
  await hasta(async () => (await publico()).bolas.length >= 4, 20000, '4 bolas');
  assert.equal((await post('/api/jugador/reclamar', { carton: 97, tipo: 'terna' }, j)).status, 409, 'en modo automático el sistema valida solo; no hace falta reclamar');
  await detener('SIGKILL'); // simula una caída del servidor
  await arrancar();
  const login = await post('/api/admin/login', { usuario: 'admin', password: 'admin123' }); adm = login.headers.get('set-cookie').split(';')[0];
  const p = await publico();
  assert.equal(p.partida.estado, 'pausada'); assert.ok(p.bolas.length >= 4);
  const guardadas = p.bolas.slice();
  await esperar(600); assert.deepEqual((await publico()).bolas, guardadas, 'no avanza sola');
  assert.equal((await ap('/api/admin/partida/reanudar')).status, 200);
  await hasta(async () => (await publico()).bolas.length > guardadas.length, 10000, 'continúa');
  assert.deepEqual((await publico()).bolas.slice(0, guardadas.length), guardadas);
  await ap('/api/admin/partida/pausar'); assert.equal((await ap('/api/admin/partida/terminar')).status, 200);
  assert.equal((await publico()).partida.estado, 'finalizada');
});

test('17. Voces: masculina para números ("Be, doce"), femenina para ganadores validados; sin repetir ni superponer', async () => {
  const dom = new JSDOM('<body><div id="pantalla"></div><button id="btn-fs"></button><div id="banner-estado"></div><button id="activar-sonido"></button></body>', { runScripts: 'outside-only', url: BASE + '/pantalla/' });
  const w = dom.window, dichos = [];
  let handlers = {}, resp = null;
  w.SpeechSynthesisUtterance = function (t) { this.text = t; };
  w.speechSynthesis = { getVoices: () => [{ name: 'Jorge', lang: 'es-ES' }, { name: 'Sabina', lang: 'es-MX' }], speak(u) { dichos.push({ t: u.text, p: u.pitch, v: u.voice?.name, vol: u.volume }); setTimeout(() => u.onend && u.onend(), 5); } };
  w.io = () => ({ on(ev, fn) { handlers[ev] = fn; } });
  w.fetch = async () => ({ json: async () => resp });
  for (const f of ['comun', 'estilo-clasico', 'estilo-moderno', 'pantalla']) w.eval(fs.readFileSync(path.join(ROOT, 'public/pantalla/js', f + '.js'), 'utf8'));
  const base = { estilo: 'clasico', config: { voz_numeros_activa: true, voz_ganadores_activa: true, vol_numeros: 80, vol_ganadores: 60 }, partida: { numero: 7, estado: 'en_juego' }, patron: 'x', ganadores: [] };
  const est = (bolas, anuncio) => ({ ...base, bolas, ultima: bolas.at(-1) ?? null, anuncio: anuncio || { id: 0, tipo: 'inicio', texto: '' } });
  resp = est([12]); await handlers.connect(); await esperar(20);
  assert.equal(dichos.length, 0, 'al abrir la pantalla no repite números ya cantados');
  handlers['estado-juego'](est([12, 20])); await esperar(30);
  assert.equal(dichos.length, 0, 'sin tocar la pantalla el navegador no deja hablar: no se habla (se muestra ACTIVAR SONIDO)');
  assert.ok(w.document.body.classList.contains('sin-audio'));
  w.document.getElementById('activar-sonido').dispatchEvent(new w.Event('click', { bubbles: true })); await esperar(30);
  assert.equal(dichos[0].t, 'Sonido activado'); dichos.length = 0; assert.ok(!w.document.body.classList.contains('sin-audio'));
  handlers['estado-juego'](est([12]));
  handlers['estado-juego'](est([12, 20])); await esperar(30);
  handlers['cambiar-estilo-pantalla']({ estilo: 'moderno' }); await esperar(30); // cambiar de diseño no vuelve a hablar
  handlers['estado-juego']({ ...est([12, 20]), estilo: 'moderno' }); await esperar(30);
  assert.deepEqual(dichos.map((d) => d.t), ['Be, 20'.replace('Be', 'I').replace('I, 20', 'I, 20')].map(() => 'I, 20'));
  assert.equal(dichos[0].v, 'Jorge'); assert.ok(dichos[0].p < 1); assert.equal(dichos[0].vol, 0.8);
  handlers['estado-juego'](est([12, 20, 34, 49], { id: 0, tipo: 'inicio', texto: '' })); await esperar(30); // salto de 2 bolas: no canta (se perdió conexión)
  assert.equal(dichos.length, 1);
  handlers['estado-juego'](est([12, 20, 34, 49, 67]));
  handlers['estado-juego'](est([12, 20, 34, 49, 67], { id: 1, tipo: 'terna', texto: '¡Atención! Pedro ha conseguido TERNA.' })); await esperar(60);
  const f = dichos.at(-1); assert.equal(f.t, '¡Atención! Pedro ha conseguido TERNA.'); assert.equal(f.v, 'Sabina'); assert.ok(f.p > 1); assert.equal(f.vol, 0.6);
  handlers['estado-juego'](est([12, 20, 34, 49, 67], { id: 2, tipo: 'pausa', texto: 'Sorteo en pausa.' })); await esperar(30);
  assert.equal(dichos.at(-1).t, '¡Atención! Pedro ha conseguido TERNA.', 'solo se anuncian ternas y bingos validados');
  w.close();
});

test('18. Actualizar desde una base de la Fase 2 conserva jugadores, cartones y pagos (migración)', () => {
  const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'bingo-mig-'));
  const f = path.join(dir2, 'v2.db');
  const d = new Database(f);
  const mig = path.join(ROOT, 'src/database/migrations');
  d.exec("CREATE TABLE migraciones (nombre TEXT PRIMARY KEY, aplicada_en TEXT NOT NULL DEFAULT (datetime('now')))");
  for (const m of ['001_inicial.sql', '002_fase2.sql']) { d.exec(fs.readFileSync(path.join(mig, m), 'utf8')); d.prepare('INSERT INTO migraciones (nombre) VALUES (?)').run(m); }
  d.exec(`INSERT INTO jugadores (nombre) VALUES ('Vieja');
    INSERT INTO cartones (numero, numeros, firma, estado, jugador_id) VALUES (1, '[]', 'a', 'confirmado', 1), (2, '[]', 'b', 'pendiente', 1);
    INSERT INTO pagos (jugador_id, cantidad, precio_unitario, total, estado, expira_en) VALUES (1, 1, 500, 500, 'confirmado', datetime('now')), (1, 1, 500, 500, 'pendiente', datetime('now', '+9 minutes'));
    INSERT INTO pago_cartones VALUES (1, 1), (2, 2);`);
  d.close();
  const r = require('node:child_process').spawnSync(process.execPath, ['-e', `
    process.env.DB_PATH = ${JSON.stringify(f)};
    const db = require('./src/database'); require('./src/database/migrate').migrar(db);
    const o = {
      partidas: db.prepare('SELECT numero, estado FROM partidas').all(),
      pc: db.prepare('SELECT carton_numero n, estado FROM partida_cartones ORDER BY n').all(),
      pagos: db.prepare('SELECT id, partida_id FROM pagos ORDER BY id').all(),
      carton: db.prepare('SELECT estado, jugador_id FROM cartones WHERE numero = 1').get(),
    }; console.log(JSON.stringify(o));`], { cwd: ROOT, encoding: 'utf8' });
  const o = JSON.parse(r.stdout.trim().split('\n').pop());
  assert.deepEqual(o.partidas, [{ numero: 1, estado: 'abierta' }]);
  assert.deepEqual(o.pc, [{ n: 1, estado: 'confirmado' }, { n: 2, estado: 'pendiente' }]);
  assert.deepEqual(o.pagos.map((p) => p.partida_id), [1, 1]);
  assert.deepEqual(o.carton, { estado: 'disponible', jugador_id: null });
  fs.rmSync(dir2, { recursive: true, force: true });
});

