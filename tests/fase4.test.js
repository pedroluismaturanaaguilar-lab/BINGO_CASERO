// Pruebas de las funciones de la versión 4: cartones únicos entre partidas, cancelar (reembolso/repetir), Tabla Llena,
// cuentas de jugador, limpieza de historial y voces. Servidor real y base temporal.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { io } = require('socket.io-client');
const Database = require('better-sqlite3');

const ROOT = path.join(__dirname, '..');
const PORT = 3094, BASE = `http://localhost:${PORT}`;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bingo-f4-'));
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
const publico = async () => (await get('/api/public/estado')).json();
const put = (b) => fetch(BASE + '/api/admin/configuracion', { method: 'PUT', headers: J(adm), body: JSON.stringify(b) });
async function arrancar() {
  proc = spawn(process.execPath, ['server.js'], { cwd: ROOT, env: { ...process.env, PORT: String(PORT), DB_PATH: DB, ADMIN_PASSWORD: '', NODE_ENV: 'test' }, stdio: 'ignore' });
  for (let i = 0; i < 60; i++) { try { if ((await fetch(BASE + '/api/public/health')).ok) return; } catch (_) {} await esperar(150); }
  throw new Error('El servidor no arrancó');
}
async function jugador(nombre, apellido = 'Prueba') {
  const r = await post('/api/jugador/registro', { nombre, apellido });
  assert.equal(r.status, 200, nombre);
  return r.headers.get('set-cookie').split(';')[0];
}
const yoDe = async (c) => (await get('/api/jugador/yo', c)).json();
async function comprar(c, nums, modalidad) { const r = await post('/api/jugador/compra', { cartones: nums, modalidad }, c); assert.equal(r.status, 200, 'compra ' + nums); return (await r.json()).pago; }
async function comprarYConfirmar(c, nums, modalidad) { const p = await comprar(c, nums, modalidad); assert.equal((await ap(`/api/admin/pagos/${p.id}/confirmar`)).status, 200); return p; }
async function hasta(fn, ms = 30000, q = '') { const t0 = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error('Tiempo agotado: ' + q); await esperar(15); } }
const esperarEstado = (n, estado, ms = 60000) => hasta(async () => { const p = (await aj('/api/admin/partidas')).find((x) => x.numero === n); return p?.estado === estado ? p : null; }, ms, `partida ${n} ${estado}`);
const partida = async (n) => (await aj('/api/admin/partidas')).find((x) => x.numero === n);
const disponible = async () => (await aj('/api/admin/garita')).disponible;

let A, B, C, D, id1;
before(async () => {
  await arrancar();
  adm = (await post('/api/admin/login', { usuario: 'admin', password: 'admin123' })).headers.get('set-cookie').split(';')[0];
  for (const [k, v] of [['velocidad_segundos', 0.02], ['pausa_terna_segundos', 0], ['gracia_bingo_segundos', 1], ['garita_fija', 100]]) setCfg(k, v);
  assert.equal((await ap('/api/admin/caja/abrir', { inicial: 0 })).status, 200);
});
after(async () => { if (proc) { proc.kill(); await new Promise((r) => proc.once('exit', r)); } fs.rmSync(dir, { recursive: true, force: true }); });

test('1. Un cartón solo puede estar en UNA partida sin terminar: nadie más lo compra ni lo ve disponible', T, async () => {
  A = await jugador('Ana'); B = await jugador('Beto'); C = await jugador('Carla'); D = await jugador('Diana');
  await comprarYConfirmar(A, [1, 2, 3]);
  assert.equal((await ap('/api/admin/partida/cerrar-compras')).status, 200);
  const r = await post('/api/jugador/compra', { cartones: [1] }, B);
  assert.equal(r.status, 409); assert.match((await r.json()).error, /ya no está disponible/);
  const lista = await (await get('/api/jugador/cartones', B)).json();
  assert.equal(lista[0].estado, 'ocupado', 'el cartón de una partida en juego aparece ocupado (otro color), no disponible');
  assert.equal(lista[0].mio, false);
  assert.equal((await get('/api/jugador/cartones/1', B)).status, 403, 'no se puede ni abrir');
  const propia = await (await get('/api/jugador/cartones', A)).json();
  assert.deepEqual([propia[0].estado, propia[0].mio], ['confirmado', true], 'para su dueña aparece como suyo (azul)');
  await comprar(B, [4]);
  const otro = await (await get('/api/jugador/cartones', C)).json();
  assert.equal(otro[3].estado, 'pendiente', 'un cartón reservado por otro aparece amarillo');
  setCfg('velocidad_segundos', 5);
  assert.equal((await ap('/api/admin/partida/iniciar')).status, 200);
  await ap('/api/admin/partida/pausar'); await ap('/api/admin/partida/terminar');
  await esperarEstado(1, 'finalizada');
  setCfg('velocidad_segundos', 0.02);
  const sigue = await (await get('/api/jugador/cartones', C)).json();
  assert.equal(sigue[0].estado, 'ocupado', 'al terminar la partida el cartón SIGUE siendo de Ana (no se borra)');
  assert.deepEqual((await (await get('/api/jugador/coleccion', A)).json()).cartones.map((c) => [c.numero, c.estado]), [[1, 'reservado'], [2, 'reservado'], [3, 'reservado']]);
  assert.equal((await post('/api/jugador/compra', { cartones: [1] }, C)).status, 409, 'Carla no puede comprar un cartón que es de Ana');
  assert.equal((await post('/api/jugador/coleccion/liberar', { cartones: [1] }, A)).status, 200, 'solo si Ana lo libera');
  const libre = await (await get('/api/jugador/cartones', C)).json();
  assert.equal(libre[0].estado, 'disponible', 'liberado: disponible para otra persona');
  id1 = (await partida(1)).id;
  const pend = (await aj('/api/admin/pagos?estado=pendiente'))[0]; assert.equal((await ap(`/api/admin/pagos/${pend.id}/confirmar`)).status, 200); // el de Beto
  await comprarYConfirmar(C, [1]); // Carla sí puede comprar el 1 para la partida siguiente
  const dos = sql((d) => d.prepare('SELECT carton_numero n, COUNT(*) c FROM cartones_en_uso GROUP BY carton_numero HAVING c > 1').all());
  assert.deepEqual(dos, [], 'nunca hay dos dueños de un cartón');
});

test('2. Cancelar con REEMBOLSO: lista por jugador, devolución registrada una vez, garita/caja actualizadas, otras partidas intactas', T, async () => {
  assert.equal((await ap('/api/admin/partida/cerrar-compras')).status, 200); // partida 2 (Beto cartón 4, Carla cartón 1)
  await comprarYConfirmar(D, [10, 11]); // partida 3
  const p2 = await partida(2), p3 = await partida(3);
  assert.deepEqual([p2.estado, p3.estado], ['apuestas_cerradas', 'abierta']);
  const v = await aj(`/api/admin/partidas/${p2.id}/reembolso`);
  assert.equal(v.jugadores.length, 2); assert.equal(v.total_pagado, 1000); assert.equal(v.total_devolver, 1000);
  for (const j of v.jugadores) { assert.equal(j.pagado, 500); assert.equal(j.devolver, 500); assert.ok(j.nombre.endsWith('Prueba') && /^J-\d{4}$/.test(j.codigo) && j.cartones.length === 1); }
  sql((d) => d.prepare("INSERT INTO ganadores (partida_id, tipo, carton_numero, jugador_id, bola_orden, origen, premio) VALUES (?, 'bingo', 4, 2, 1, 'manual', 300)").run(p2.id)); // un premio pendiente de esa partida
  const antes = await disponible();
  assert.equal((await ap('/api/admin/partida/cancelar', { partida_id: p2.id })).status, 400, 'hay que elegir una opción');
  const r = await ap('/api/admin/partida/cancelar', { partida_id: p2.id, opcion: 'reembolso' });
  assert.equal(r.status, 200); assert.equal((await r.json()).devuelto, 1000);
  assert.equal(await disponible(), antes, 'cancelar NO marca la devolución como realizada: el dinero sigue en caja');
  const pend = await aj('/api/admin/devoluciones?estado=pendiente'); assert.equal(pend.length, 2); assert.ok(pend.every((x) => x.estado === 'pendiente' && x.monto === 500 && x.partida === 2));
  assert.equal((await ap('/api/admin/partida/cancelar', { partida_id: p2.id, opcion: 'reembolso' })).status, 409, 'no se cancela ni se devuelve dos veces');
  assert.equal((await ap('/api/admin/caja/verificar', { contado: 0 })).status, 200);
  assert.equal((await ap('/api/admin/caja/cerrar', { contado: antes })).status, 409, 'con devoluciones sin registrar no se cierra la caja');
  assert.equal((await ap(`/api/admin/devoluciones/${pend[0].id}/confirmar`)).status, 200);
  assert.equal(await disponible(), antes - 500, 'al confirmar la devolución sale del saldo');
  assert.equal((await ap(`/api/admin/devoluciones/${pend[0].id}/confirmar`)).status, 409, 'no se devuelve dos veces el mismo dinero');
  const eB = await (await get('/api/jugador/estadisticas', B)).json();
  assert.equal((await ap(`/api/admin/devoluciones/${pend[1].id}/confirmar`)).status, 200);
  assert.equal(await disponible(), antes - 1000);
  assert.equal(sql((d) => d.prepare("SELECT COUNT(*) n FROM devoluciones WHERE estado = 'realizada'").get().n), 2);
  assert.equal(sql((d) => d.prepare("SELECT COUNT(*) n FROM devoluciones WHERE partida_id = ?").get(p3.id).n), 0, 'otras partidas no se tocan');
  assert.equal((await aj(`/api/admin/partidas/${p3.id}`)).pagos.t, 1000);
  const est = await publico(); assert.equal(est.partida.estado, 'cancelada'); assert.equal(est.anuncio.tipo, 'cancelada');
  assert.equal((await aj('/api/admin/ganadores')).filter((g) => g.partida === 2).length, 0, 'un premio de una partida cancelada no se paga');
  const g = sql((d) => d.prepare('SELECT id FROM ganadores WHERE partida_id = ?').get(p2.id).id);
  assert.equal((await ap(`/api/admin/ganadores/${g}/pagar`)).status, 409);
  assert.equal((await aj('/api/admin/premios/resumen')).pendiente_total, 0);
  const e = await (await get('/api/jugador/estadisticas', B)).json(); assert.equal(e.gastado, 0, 'lo reembolsado (ya registrado) no cuenta como gasto'); assert.equal(eB.gastado + 0 >= 0, true);
  const comp = await (await get('/api/jugador/comprobantes', B)).json(); assert.equal(comp.at(-1).estado_compra, 'Partida cancelada: dinero devuelto');
  assert.equal((await yoDe(B)).juego.partida.numero >= 3, true);
  assert.equal((await aj('/api/admin/caja/historial')).length, 0);
  const rec = await aj(`/api/admin/partidas/${p2.id}`); assert.match(rec.resultado, /Cancelada\. Devoluciones: \$1\.000 registradas de \$1\.000\./);
  assert.equal((await get('/api/jugador/coleccion', B).then((x) => x.json())).cartones.some((c) => c.numero === 4), true, 'cancelar no quita el cartón de la colección');
  await comprar(B, [4]); // Beto vuelve a pagar su mismo cartón 4 para la siguiente partida
});

test('3. Cancelar con REPETIR: mismos jugadores y cartones, sin cobrar otra vez, sin duplicar el dinero; se puede jugar de nuevo', T, async () => {
  const pend = (await aj('/api/admin/pagos?estado=pendiente'))[0]; await ap(`/api/admin/pagos/${pend.id}/confirmar`); // Beto cartón 4 (partida 3)
  const E = await jugador('Elena'); await comprarYConfirmar(E, [12]);
  const p3 = await partida(3);
  assert.equal((await ap('/api/admin/partida/cancelar', { partida_id: (await aj('/api/admin/inicio')).proxima.id, opcion: 'repetir' })).status, 409, 'repetir solo para partidas con compras cerradas');
  assert.equal((await ap('/api/admin/partida/cerrar-compras')).status, 200);
  setCfg('velocidad_segundos', 5); assert.equal((await ap('/api/admin/partida/iniciar')).status, 200); await ap('/api/admin/partida/pausar');
  const pagosAntes = sql((d) => d.prepare("SELECT COUNT(*) n, SUM(total) t FROM pagos WHERE estado = 'confirmado'").get());
  const garAntes = await aj('/api/admin/garita'); const ventas = garAntes.resumen.ventas, devs = garAntes.resumen.devoluciones;
  const r = await ap('/api/admin/partida/cancelar', { partida_id: p3.id, opcion: 'repetir' }); assert.equal(r.status, 200);
  const nueva = (await r.json()).nueva;
  assert.equal(nueva.repite_de, p3.id); assert.equal(nueva.estado, 'apuestas_cerradas'); assert.equal(nueva.recaudado, 2000); assert.equal(nueva.garita, 100);
  const mismos = (id) => sql((d) => d.prepare("SELECT carton_numero n, jugador_id j FROM partida_cartones WHERE partida_id = ? AND estado = 'confirmado' ORDER BY carton_numero").all(id));
  assert.deepEqual(mismos(nueva.id), mismos(p3.id)); assert.equal(mismos(nueva.id).length, 4);
  assert.deepEqual(sql((d) => d.prepare("SELECT COUNT(*) n, SUM(total) t FROM pagos WHERE estado = 'confirmado'").get()), pagosAntes, 'no hay pagos nuevos');
  const garDesp = await aj('/api/admin/garita'); assert.equal(garDesp.resumen.ventas, ventas); assert.equal(garDesp.resumen.devoluciones, devs);
  assert.equal(sql((d) => d.prepare('SELECT COUNT(*) n FROM bolas WHERE partida_id = ?').get(nueva.id).n), 0, 'empieza desde cero');
  const yo = await yoDe(E); assert.equal(yo.juego.partida.numero, nueva.numero); assert.equal(yo.juego.cartones.length, 1);
  assert.equal((await partida(3)).estado, 'cancelada');
  setCfg('velocidad_segundos', 0.02);
  assert.equal((await ap('/api/admin/partida/iniciar')).status, 200);
  await esperarEstado(nueva.numero, 'finalizada');
  const gan = sql((d) => d.prepare("SELECT COUNT(*) n FROM ganadores WHERE partida_id = ? AND tipo = 'bingo'").get(nueva.id).n); assert.ok(gan >= 1);
  const fees = sql((d) => d.prepare("SELECT COALESCE(SUM(garita + sobrante_terna + sobrante_bingo), 0) t FROM partidas WHERE iniciada_en IS NOT NULL AND estado <> 'cancelada'").get().t);
  assert.equal((await aj('/api/admin/garita')).cobrada.total.t, fees, 'la partida cancelada no suma garita');
  const recibo = await aj(`/api/admin/partidas/${nueva.id}`); assert.equal(recibo.jugadores_lista.length, 3); assert.equal(recibo.pagos.t, 0, 'los pagos pertenecen a la partida original');
  assert.equal(recibo.jugadores_lista.reduce((s, j) => s + j.pagado, 0), 2000, 'el recibo muestra lo pagado por cada jugador');
});

test('4. INICIAR PARTIDA con las compras abiertas: las cierra y empieza; la siguiente queda abierta', T, async () => {
  const F = await jugador('Fabiana'); await comprarYConfirmar(F, [20, 21]);
  const ab = (await aj('/api/admin/inicio')).proxima; assert.equal(ab.estado, 'abierta');
  assert.equal((await ap('/api/admin/partida/iniciar')).status, 200);
  await esperarEstado(ab.numero, 'finalizada');
  const sig = (await aj('/api/admin/inicio')).proxima; assert.ok(sig.numero > ab.numero); assert.equal(sig.estado, 'abierta');
  assert.equal((await ap('/api/admin/partida/iniciar')).status, 409, 'sin cartones no se inicia');
});

test('5. Premio Ganga (Tabla Llena): configuración, anuncio, compra aparte, ganador con cartón completo, sin afectar partidas normales', T, async () => {
  assert.equal((await ap('/api/admin/ganga/activar')).status, 409, 'sin nombre del premio no se activa');
  assert.equal((await put({ ganga_nombre: 'una lavadora', ganga_precio: 1000, ganga_garita: 200 })).status, 200);
  assert.equal((await put({ ganga_activa: false })).status, 200); assert.equal((await ap('/api/admin/ganga/activar')).status, 409, 'desactivada no se activa'); await put({ ganga_activa: true });
  const normal = await jugador('Normal'); await comprarYConfirmar(normal, [30]); // una compra normal que no debe verse afectada
  const antesNormal = (await aj('/api/admin/inicio')).proxima;
  assert.equal((await ap('/api/admin/ganga/activar')).status, 200);
  const est = await publico();
  assert.equal(est.anuncio.tipo, 'ganga');
  assert.equal(est.anuncio.texto, '¡Atención, jugadores! Prepárense para jugar Tabla Llena. El primer jugador que complete su cartón con todos los números se llevará una lavadora.');
  assert.deepEqual([est.ganga.abierta, est.ganga.nombre], [true, 'una lavadora']);
  assert.equal((await ap('/api/admin/ganga/activar')).status, 409, 'ya hay una activa');
  const G = await jugador('Gonzalo'), H = await jugador('Helena');
  const y = await yoDe(G); assert.deepEqual([y.compra.ganga.nombre, y.compra.ganga.precio], ['una lavadora', 1000]);
  const pg = await comprar(G, [40, 41], 'tabla_llena'); assert.equal(pg.total, 2000, 'se cobra el valor del cartón de Tabla Llena');
  assert.equal((await post('/api/jugador/compra', { cartones: [30] , modalidad: 'tabla_llena' }, H)).status, 409, 'un cartón de la partida normal no se puede usar en Tabla Llena');
  await ap(`/api/admin/pagos/${pg.id}/confirmar`);
  const hp = await comprarYConfirmar(H, [42], 'tabla_llena');
  const n1 = await aj('/api/admin/inicio'); assert.deepEqual([n1.proxima.cartones, n1.proxima.numero], [antesNormal.cartones, antesNormal.numero], 'la partida normal sigue igual');
  const gaPartida = n1.ganga; assert.equal(gaPartida.modalidad, 'tabla_llena');
  assert.equal((await ap('/api/admin/partida/cerrar-compras', { partida_id: gaPartida.id })).status, 200);
  assert.equal((await post('/api/jugador/modo', { modo: 'manual' }, H)).status, 200);
  assert.equal((await ap('/api/admin/partida/iniciar', { partida_id: gaPartida.id })).status, 200);
  assert.equal((await post('/api/jugador/reclamar', { carton: 42, tipo: 'terna' }, H)).status, 409, 'Tabla Llena no tiene terna');
  await esperarEstado(gaPartida.numero, 'finalizada', 90000);
  // verificación independiente: el ganador completó TODOS los números de su cartón y nadie lo había hecho antes
  const v = sql((d) => {
    const bolas = d.prepare('SELECT numero FROM bolas WHERE partida_id = ? ORDER BY orden').all(gaPartida.id).map((x) => x.numero);
    // solo cartones en modo automático: Helena está en modo manual y no cantó, así que su cartón no gana solo
    const cartas = d.prepare("SELECT pc.carton_numero n, c.numeros FROM partida_cartones pc JOIN cartones c ON c.numero = pc.carton_numero LEFT JOIN modos m ON m.partida_id = pc.partida_id AND m.jugador_id = pc.jugador_id WHERE pc.partida_id = ? AND pc.estado = 'confirmado' AND COALESCE(m.modo, 'automatico') = 'automatico'").all(gaPartida.id);
    const ord = new Map(bolas.map((n, i) => [n, i + 1])); const co = (c) => Math.max(...JSON.parse(c.numeros).flat().filter(Boolean).map((n) => ord.get(n) ?? Infinity));
    return { bolas, comp: cartas.map((c) => ({ n: c.n, co: co(c) })).filter((x) => x.co !== Infinity), ganadores: d.prepare('SELECT tipo, carton_numero n, premio FROM ganadores WHERE partida_id = ?').all(gaPartida.id) };
  });
  const min = Math.min(...v.comp.map((x) => x.co));
  assert.deepEqual(v.ganadores.map((g) => g.n).sort(), v.comp.filter((x) => x.co === min).map((x) => x.n).sort());
  assert.ok(v.ganadores.every((g) => g.tipo === 'bingo' && g.premio === 0), 'sin terna y sin dinero: el premio es el objeto');
  assert.equal(v.bolas.length, min, 'la máquina se detiene cuando alguien completa el cartón');
  const fin = await publico(); assert.match(fin.anuncio.texto, /Fin de Tabla Llena\. Ganador: .* Se lleva una lavadora\./);
  const q = await aj(`/api/admin/partidas/${gaPartida.id}`);
  assert.deepEqual([q.recaudado, q.fondo_premios, q.garita, q.modalidad], [3000, 200, 2800, 'tabla_llena']);
  const gan = (await aj('/api/admin/ganadores')).filter((g) => g.modalidad === 'tabla_llena'); assert.ok(gan.length >= 1 && gan[0].premio_nombre === 'una lavadora');
  const pagadosAntes = (await aj('/api/admin/garita')).resumen.premios_pagados;
  assert.equal((await ap(`/api/admin/ganadores/${gan[0].id}/pagar`)).status, 200, 'se registra la entrega del premio');
  assert.equal((await ap(`/api/admin/ganadores/${gan[0].id}/pagar`)).status, 409);
  assert.equal((await aj('/api/admin/garita')).resumen.premios_pagados, pagadosAntes, 'entregar un objeto no mueve dinero');
  assert.equal(hp.total, 1000);
  assert.equal((await aj('/api/admin/inicio')).proxima.cartones, antesNormal.cartones, 'la partida normal no se afectó');
});

test('6. Cuentas: apellido obligatorio, ingreso con nombre + apellido + código, eliminar cuenta conservando el historial, conectado/desconectado', T, async () => {
  assert.equal((await post('/api/jugador/registro', { nombre: 'Solo' })).status, 400);
  const L = await post('/api/jugador/registro', { nombre: 'Luis', apellido: 'Aguilar' }); const cl = L.headers.get('set-cookie').split(';')[0];
  const yo = (await yoDe(cl)).jugador; assert.match(yo.codigo, /^J-\d{4}$/); assert.equal(yo.nombre, 'Luis Aguilar');
  const adminLista = await aj('/api/admin/jugadores?q=Aguilar'); assert.equal(adminLista[0].codigo, yo.codigo); assert.equal(adminLista[0].nombre, 'Luis Aguilar'); assert.equal(adminLista[0].conectado, false);
  const s = io(BASE, { auth: { rol: 'jugador' }, extraHeaders: { cookie: cl }, transports: ['websocket'], reconnection: false }); await new Promise((r) => s.on('connect', r)); await esperar(100);
  assert.equal((await aj('/api/admin/jugadores?q=Aguilar'))[0].conectado, true, 'conectado');
  s.close(); await hasta(async () => (await aj('/api/admin/jugadores?q=Aguilar'))[0].conectado === false, 5000, 'desconectado');
  const pago = await comprar(cl, [60, 61]); const lst = (await aj('/api/admin/jugadores?q=Aguilar'))[0];
  assert.deepEqual(lst.cartones_lista.map((c) => [c.n, c.estado]), [[60, 'pendiente'], [61, 'pendiente']]); assert.ok(lst.cartones_lista[0].partida >= 1);
  await ap(`/api/admin/pagos/${pago.id}/rechazar`);
  // el mismo nombre con distinto código no entra y no se crea cuenta nueva
  const total = (await aj('/api/admin/jugadores')).length;
  assert.equal((await post('/api/jugador/entrar', { nombre: 'Luis', apellido: 'Aguilar', codigo: 'J-0999' })).status, 404);
  assert.equal((await post('/api/jugador/entrar', { nombre: 'Luis', apellido: 'Otro', codigo: yo.codigo })).status, 404);
  const ok = await post('/api/jugador/entrar', { nombre: 'luis', apellido: 'aguilar', codigo: yo.codigo.toLowerCase() }); assert.equal(ok.status, 200);
  assert.equal((await aj('/api/admin/jugadores')).length, total, 'entrar no crea una cuenta nueva');
  const c2 = ok.headers.get('set-cookie').split(';')[0]; assert.equal((await yoDe(c2)).jugador.codigo, yo.codigo);
  // eliminar: con cartones pagados en una partida sin terminar no se permite
  const conCartones = await jugador('Marta', 'Rios'); await comprarYConfirmar(conCartones, [70]);
  const bad = await post('/api/jugador/eliminar-cuenta', { confirmar: true }, conCartones); assert.equal(bad.status, 409); assert.match((await bad.json()).error, /No puedes eliminar tu cuenta/);
  assert.equal((await post('/api/jugador/eliminar-cuenta', {}, c2)).status, 400, 'pide confirmación');
  const pagosAntes = sql((d) => d.prepare('SELECT COUNT(*) n FROM pagos WHERE jugador_id = ?').get(yo.id).n);
  assert.equal((await post('/api/jugador/eliminar-cuenta', { confirmar: true }, c2)).status, 200);
  assert.equal((await get('/api/jugador/yo', c2)).status, 401); assert.equal((await get('/api/jugador/yo', cl)).status, 401);
  assert.equal((await post('/api/jugador/entrar', { nombre: 'Luis', apellido: 'Aguilar', codigo: yo.codigo })).status, 404, 'una cuenta eliminada no entra');
  assert.equal((await aj('/api/admin/jugadores?q=Aguilar')).length, 0);
  assert.equal(sql((d) => d.prepare('SELECT COUNT(*) n FROM pagos WHERE jugador_id = ?').get(yo.id).n), pagosAntes, 'sus pagos siguen guardados');
  assert.ok(sql((d) => d.prepare('SELECT eliminado_en e FROM jugadores WHERE id = ?').get(yo.id).e));
  const nuevo = await post('/api/jugador/registro', { nombre: 'Luis', apellido: 'Aguilar' }); assert.equal(nuevo.status, 200);
  assert.notEqual((await yoDe(nuevo.headers.get('set-cookie').split(';')[0])).jugador.codigo, yo.codigo, 'puede registrarse de nuevo desde cero');
});

test('7. Limpiar historial: oculta lo terminado con confirmación previa y no toca caja, pendientes, devoluciones ni ganancias; se puede restaurar', T, async () => {
  const antes = (await aj('/api/admin/garita')).resumen;
  const pendientesAntes = (await aj('/api/admin/pagos?estado=pendiente')).length;
  const premiosPend = (await aj('/api/admin/premios/resumen')).pendiente_total;
  const statsAna = await (await get('/api/jugador/estadisticas', A)).json();
  for (const tipo of ['partidas', 'pagos', 'premios', 'cierres']) {
    const n = (await aj(`/api/admin/historial/previa?tipo=${tipo}`)).n;
    if (tipo === 'cierres') { assert.equal(n, 0); continue; }
    assert.ok(n > 0, 'hay algo que limpiar: ' + tipo);
  }
  assert.equal((await aj('/api/admin/historial/previa?tipo=raro')).error !== undefined, true);
  const visiblesPagos = (await aj('/api/admin/pagos?estado=todos')).length, visiblesPartidas = (await aj('/api/admin/partidas')).length;
  const lp = await (await ap('/api/admin/historial/limpiar', { tipo: 'pagos' })).json(); assert.ok(lp.ocultados > 0);
  const lpa = await (await ap('/api/admin/historial/limpiar', { tipo: 'partidas' })).json(); assert.ok(lpa.ocultados > 0);
  await ap('/api/admin/historial/limpiar', { tipo: 'premios' });
  assert.ok((await aj('/api/admin/pagos?estado=todos')).length < visiblesPagos); assert.ok((await aj('/api/admin/partidas')).length < visiblesPartidas);
  assert.equal((await aj('/api/admin/pagos?estado=pendiente')).length, pendientesAntes, 'los pagos pendientes nunca se ocultan');
  assert.ok((await aj('/api/admin/partidas')).some((p) => p.estado === 'abierta'), 'lo que está abierto no se oculta');
  const desp = (await aj('/api/admin/garita')).resumen;
  assert.deepEqual([desp.ventas, desp.devoluciones, desp.premios_pagados, desp.premios_pendientes, desp.esperado, desp.ganancia], [antes.ventas, antes.devoluciones, antes.premios_pagados, antes.premios_pendientes, antes.esperado, antes.ganancia], 'la caja no cambia');
  assert.equal((await aj('/api/admin/premios/resumen')).pendiente_total, premiosPend, 'los premios sin entregar no se ocultan');
  assert.deepEqual(await (await get('/api/jugador/estadisticas', A)).json(), statsAna, 'las estadísticas de los jugadores no cambian');
  assert.ok((await aj('/api/admin/pagos?estado=todos&ocultos=1')).length > 0, 'los ocultos se pueden consultar');
  const r = await (await ap('/api/admin/historial/restaurar', { tipo: 'pagos' })).json(); assert.ok(r.restaurados > 0);
  assert.equal((await aj('/api/admin/pagos?estado=todos')).length, visiblesPagos, 'restaurados');
  assert.ok((await aj('/api/admin/auditoria')).some((a) => a.accion === 'limpiar_historial'), 'la limpieza queda registrada');
  assert.ok(sql((d) => d.prepare('SELECT COUNT(*) n FROM pagos').get().n) >= visiblesPagos, 'nada se borró de la base de datos');
});

test('8. Voces: nombres y volúmenes se guardan, la prueba llega al televisor con el texto correcto', T, async () => {
  assert.equal((await put({ voz_numeros_nombre: 'Microsoft Jorge', voz_ganadores_nombre: 'Microsoft Sabina', vol_numeros: 35, vol_ganadores: 70 })).status, 200);
  assert.equal((await put({ voz_numeros_nombre: 'x'.repeat(200) })).status, 400);
  const c = (await publico()).config; assert.deepEqual([c.voz_numeros_nombre, c.voz_ganadores_nombre, c.vol_numeros, c.vol_ganadores], ['Microsoft Jorge', 'Microsoft Sabina', 35, 70]);
  const tv = io(BASE, { auth: { rol: 'pantalla' }, transports: ['websocket'], reconnection: false }); await new Promise((r) => tv.on('connect', r));
  const recibidos = []; tv.on('probar-voz', (d) => recibidos.push(d));
  const r1 = await (await ap('/api/admin/voz/probar', { rol: 'numero' })).json(); assert.equal(r1.pantallas, 1);
  await ap('/api/admin/voz/probar', { rol: 'ganador' }); await ap('/api/admin/voz/probar', { rol: 'ganga' });
  assert.equal((await ap('/api/admin/voz/probar', { rol: 'otra' })).status, 400);
  await hasta(() => recibidos.length === 3, 3000, 'pruebas recibidas');
  assert.deepEqual(recibidos.map((x) => x.rol), ['numero', 'ganador', 'ganador']);
  assert.equal(recibidos[0].texto, 'Be, doce'); assert.match(recibidos[2].texto, /Prepárense para jugar Tabla Llena\. El primer jugador .* se llevará una lavadora\.$/);
  tv.close();
});

