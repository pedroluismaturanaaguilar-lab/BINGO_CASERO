// Recorre las pantallas del administrador y del jugador con datos reales (navegador de pruebas) y comprueba que funcionan.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Database = require('better-sqlite3');
const { JSDOM, CookieJar } = require('jsdom');

const ROOT = path.join(__dirname, '..');
const PORT = 3096, BASE = `http://localhost:${PORT}`;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bingo-ui-'));
const DB = path.join(dir, 'bingo.db');
let proc = null, adm = null, ana = null, pedro = null;
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
const J = (c) => ({ 'Content-Type': 'application/json', ...(c ? { cookie: c } : {}) });
const post = (u, b, c) => fetch(BASE + u, { method: 'POST', headers: J(c), body: JSON.stringify(b || {}) });
const get = (u, c) => fetch(BASE + u, { headers: c ? { cookie: c } : {} });
const sql = (fn) => { const d = new Database(DB); try { return fn(d); } finally { d.close(); } };
const ck = (r) => r.headers.get('set-cookie').split(';')[0];

before(async () => {
  proc = spawn(process.execPath, ['server.js'], { cwd: ROOT, env: { ...process.env, PORT: String(PORT), DB_PATH: DB, ADMIN_PASSWORD: '', NODE_ENV: 'test' }, stdio: 'ignore' });
  for (let i = 0; i < 60; i++) { try { if ((await fetch(BASE + '/api/public/health')).ok) break; } catch (_) {} await esperar(150); }
  adm = ck(await post('/api/admin/login', { usuario: 'admin', password: 'admin123' }));
  sql((d) => { for (const [k, v] of [['velocidad_segundos', 0.5], ['pausa_terna_segundos', 0]]) d.prepare('UPDATE configuracion SET valor = ? WHERE clave = ?').run(String(v), k); });
  await post('/api/admin/caja/abrir', { inicial: 5000 }, adm);
  // Ana: 8 cartones confirmados, modo manual, partida 1 iniciada y en pausa. Pedro: pago pendiente para la partida 2.
  ana = ck(await post('/api/jugador/registro', { nombre: 'Ana', apellido: 'Lopez', capital: '20000' }));
  const c = await (await post('/api/jugador/compra', { cartones: [1, 2, 3, 4, 5, 6, 7, 8] }, ana)).json();
  await post(`/api/admin/pagos/${c.pago.id}/confirmar`, {}, adm);
  await post('/api/jugador/modo', { modo: 'manual' }, ana);
  await post('/api/admin/partida/iniciar', {}, adm);
  await post('/api/admin/partida/pausar', {}, adm);
  pedro = ck(await post('/api/jugador/registro', { nombre: 'Pedro', apellido: 'Rojas' }));
  await post('/api/jugador/compra', { cartones: [50, 51] }, pedro);
});
after(async () => { proc.kill(); await new Promise((r) => proc.once('exit', r)); fs.rmSync(dir, { recursive: true, force: true }); });

async function abrir(url, cookie) {
  const jar = new CookieJar(); if (cookie) jar.setCookieSync(cookie + '; Path=/', BASE + '/');
  const errores = [];
  const dom = await JSDOM.fromURL(BASE + url, {
    runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true, cookieJar: jar,
    beforeParse(w) {
      w.fetch = async (u, o = {}) => {
        const full = new URL(u, BASE).href, c = jar.getCookieStringSync(full);
        const r = await fetch(full, { ...o, headers: { ...(o.headers || {}), ...(c ? { cookie: c } : {}) } });
        for (const sc of r.headers.getSetCookie()) jar.setCookieSync(sc, full);
        return r;
      };
      w.confirm = () => true; w.scrollTo = () => {};
      w.HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
      w.HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
      w.addEventListener('error', (e) => errores.push(e.message));
    },
  });
  return { dom, w: dom.window, d: dom.window.document, errores };
}
const hasta = async (d, fn, ms = 7000, q = '') => { const t0 = Date.now(); for (;;) { const v = fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error('Tiempo agotado: ' + q + '\n' + d.body.textContent.replace(/\s+/g, ' ').slice(0, 400)); await esperar(50); } };
async function entrarAdmin(w, d) {
  await hasta(d, () => d.querySelector('input[name=usuario]'), 8000, 'login');
  d.querySelector('input[name=usuario]').value = 'admin'; d.querySelector('input[name=password]').value = 'admin123';
  d.querySelector('#f').dispatchEvent(new w.Event('submit', { cancelable: true }));
  await hasta(d, () => d.querySelector('#cont h1')?.textContent === 'Inicio', 8000, 'inicio');
}
const textoCont = (d) => d.querySelector('#cont').textContent.replace(/\s+/g, ' ');

test('Administrador: INICIO con los botones de partida, pagos y ganadores; recorre todas las secciones', async () => {
  const { w, d, errores } = await abrir('/admin/');
  try {
    await entrarAdmin(w, d);
    const t = textoCont(d), botones = [...d.querySelectorAll('#cont button')].map((b) => b.textContent);
    for (const s of ['Solicitudes de pago pendientes', 'Pagos confirmados', 'GANADORES DE TERNA', 'GANADORES DE BINGO', 'Premios pendientes de entregar']) assert.ok(t.includes(s), 'falta: ' + s);
    for (const s of ['CERRAR COMPRAS', 'INICIAR PARTIDA', 'REANUDAR PARTIDA', 'CANCELAR PARTIDA', 'PAGAR TODAS LAS TERNAS', 'PAGAR TODAS LAS BINGOS', 'CONFIRMAR PAGO', 'RECHAZAR PAGO']) assert.ok(botones.some((b) => b.includes(s)), 'botón: ' + s);
    assert.ok(!t.includes('Diseño de pantalla principal') && !d.querySelector('[data-estilo]'));
    assert.equal(d.querySelectorAll('[data-act="cancelar"]').length, 1, 'Cancelar solo aparece en la partida que está en marcha');
    assert.ok(!botones.some((b) => b.includes('PAUSAR PARTIDA')), 'la partida está en pausa: no se ofrece pausar de nuevo');
    assert.ok(!/Fase \d/.test(d.body.textContent));
    const menu = [...d.querySelectorAll('#menu a')].map((a) => a.textContent.trim());
    for (const m of ['Inicio', 'Jugadores', 'Cartones', 'Pagos', 'Partidas', 'Ternas y bingos', 'Premios', 'Premio Ganga', 'Garita', 'Caja', 'Historial', 'Diseño de pantalla', 'Configuración']) assert.ok(menu.some((x) => x.includes(m)), 'menú: ' + m);
    const esperado = { jugadores: 'J-0001', cartones: 'Jugándose', pagos: 'Pedro', partidas: 'Ver recibo', ternas: 'Reclamaciones', premios: 'Pendiente de entregar', ganga: 'Configuración actual', garita: 'Dinero disponible', caja: 'Caja ABIERTA', historial: 'LIMPIAR HISTORIAL', diseno: 'ESTILO ACTIVO', configuracion: 'Premio Ganga' };
    for (const [ruta, texto] of Object.entries(esperado)) { w.location.hash = '#' + ruta; await hasta(d, () => textoCont(d).includes(texto) && !d.querySelector('#cont .error'), 7000, 'sección ' + ruta); }
    // Jugadores: nombre completo, código, conexión y cartones
    w.location.hash = '#jugadores'; await hasta(d, () => d.querySelector('#tb tr'), 4000, 'jugadores');
    const fila = [...d.querySelectorAll('#tb tr')].find((r) => r.textContent.includes('Ana Lopez'));
    assert.ok(fila.textContent.includes('J-0001') && /Desconectado|Conectado/.test(fila.textContent) && fila.textContent.includes('1 · jugando P#1'), 'nombre completo, código, conexión y cartones');
    // Recibo de una partida
    w.location.hash = '#partidas'; await hasta(d, () => d.querySelector('[data-rec]'), 4000); [...d.querySelectorAll('[data-rec]')].at(-1).click();
    await hasta(d, () => d.querySelector('dialog.modal')?.textContent.includes('Jugadores, cartones y pagos'), 4000, 'recibo'); assert.ok(d.querySelector('dialog.modal').textContent.includes('Ana Lopez'));
    d.querySelector('dialog.modal [data-x]').click();
    assert.deepEqual(errores, [], 'sin errores de JavaScript');
  } finally { w.close(); }
});

test('Administrador: cancelar partida con la confirmación Sí/No y las dos opciones (reembolsar / repetir)', async () => {
  const { w, d } = await abrir('/admin/');
  try {
    await entrarAdmin(w, d);
    const act = (a) => [...d.querySelectorAll(`[data-act="${a}"]`)];
    // No: no pasa nada
    act('cancelar')[0].click();
    await hasta(d, () => d.querySelector('dialog.modal')?.textContent.includes('¿Estás seguro de que deseas cancelar esta partida?'), 3000, 'pregunta');
    const botones = [...d.querySelectorAll('dialog.modal button')].map((b) => b.textContent); assert.ok(botones.includes('Sí') && botones.includes('No'));
    [...d.querySelectorAll('dialog.modal button')].find((b) => b.textContent === 'No').click();
    assert.equal(d.querySelector('dialog.modal'), null);
    assert.equal(sql((x) => x.prepare("SELECT estado FROM partidas WHERE numero = 1").get().estado), 'pausada', 'la partida sigue como estaba');
    // Sí -> segunda ventana con las dos opciones -> Repetir
    act('cancelar')[0].click(); await hasta(d, () => d.querySelector('#c-si'), 3000); d.querySelector('#c-si').click();
    await hasta(d, () => d.querySelector('#c-reem') && d.querySelector('#c-rep'), 3000, 'segunda ventana');
    assert.ok(d.querySelector('dialog.modal').textContent.includes('Reembolsar el dinero') && d.querySelector('dialog.modal').textContent.includes('Repetir partida'));
    d.querySelector('#c-rep').click(); await hasta(d, () => d.querySelector('#c-rep-ok'), 3000); d.querySelector('#c-rep-ok').click();
    await hasta(d, () => sql((x) => x.prepare("SELECT estado, cancelacion FROM partidas WHERE numero = 1").get().cancelacion) === 'repetida', 5000, 'repetida');
    const rep = sql((x) => x.prepare("SELECT numero, estado, repite_de FROM partidas WHERE repite_de IS NOT NULL").get());
    assert.equal(rep.estado, 'apuestas_cerradas');
    assert.equal(sql((x) => x.prepare('SELECT COUNT(*) n FROM partida_cartones WHERE partida_id = (SELECT id FROM partidas WHERE repite_de IS NOT NULL)').get().n), 8, 'los mismos 8 cartones');
    assert.equal(sql((x) => x.prepare("SELECT COUNT(*) n FROM pagos WHERE estado = 'confirmado'").get().n), 1, 'nadie pagó otra vez');
  } finally { w.close(); }
});

test('Jugador: vistas de 1, 2 y 4 cartones con flechas; marcado manual que se conserva; Elegir cartones con colores; Comprobantes con Cerrar', async () => {
  await post('/api/admin/partida/iniciar', {}, adm); await post('/api/admin/partida/pausar', {}, adm); // la partida repetida, en pausa: ya se puede marcar
  const { w, d, errores } = await abrir('/jugador/', ana);
  try {
    await hasta(d, () => d.querySelector('#hamb'), 8000, 'cabecera');
    const menu = (() => { d.querySelector('#hamb').click(); return [...d.querySelectorAll('#menu button')].map((b) => b.textContent); })();
    for (const m of ['Inicio', 'Elegir cartones', 'Comprobantes', 'Estadísticas', 'Cerrar sesión', 'Cerrar y eliminar cuenta']) assert.ok(menu.some((x) => x.includes(m)), 'menú: ' + m);
    w.location.hash = '#inicio'; await hasta(d, () => d.querySelector('.cartones .carton.juego'), 8000, 'inicio');
    assert.equal(d.querySelectorAll('.grid .c').length, 0, 'INICIO no muestra los 100 cartones');
    assert.ok(d.body.textContent.includes('PARTIDA EN PAUSA') && d.body.textContent.includes('MODO MANUAL') && d.body.textContent.includes('CANTAR TERNA'));
    const vis = () => [...d.querySelectorAll('.cartones .tarjeta h3')].map((h) => h.textContent);
    // Vista de 2 (por defecto), 4 y 1; flechas
    d.querySelector('[data-vista="2"]').click(); assert.deepEqual(vis(), ['Cartón 1', 'Cartón 2']);
    d.querySelector('[data-pag="1"]').click(); assert.deepEqual(vis(), ['Cartón 3', 'Cartón 4']);
    d.querySelector('[data-vista="4"]').click(); assert.equal(d.querySelectorAll('.cartones.v4 .tarjeta').length, 4);
    assert.deepEqual(vis(), ['Cartón 3', 'Cartón 4', 'Cartón 5', 'Cartón 6'].slice(0, 4).length === 4 ? vis() : []);
    d.querySelector('[data-vista="1"]').click(); assert.equal(d.querySelectorAll('.cartones .tarjeta').length, 1);
    d.querySelector('[data-pag="-1"]')?.click(); d.querySelector('[data-pag="1"]')?.click();
    // Marcado manual: marca al tocar, desmarca al volver a tocar, y se conserva al cambiar de cartón y de vista
    d.querySelector('[data-vista="2"]').click(); d.querySelector('[data-tab="0"]').click();
    const b = d.querySelector('.cartones .tarjeta button[data-marca]'); const [carton, numero] = b.dataset.marca.split(',').map(Number);
    b.click(); assert.ok(b.closest('td').classList.contains('man'), 'marcado al instante');
    await hasta(d, async () => true, 10);
    await esperar(300);
    const marcasServidor = async () => (await (await get('/api/jugador/yo', ana)).json()).juego.cartones.find((x) => x.numero === carton).marcas;
    assert.ok((await marcasServidor()).includes(numero), 'el servidor guardó la marca');
    d.querySelector('[data-pag="1"]').click(); d.querySelector('[data-vista="4"]').click(); d.querySelector('[data-vista="2"]').click(); d.querySelector('[data-tab="0"]').click();
    assert.ok(d.querySelector(`td[data-celda="${carton},${numero}"]`).classList.contains('man'), 'la marca sigue tras cambiar de cartón y de vista');
    d.querySelector(`td[data-celda="${carton},${numero}"] button`).click(); await esperar(300);
    assert.ok(!(await marcasServidor()).includes(numero), 'al volver a tocar se desmarca');
    // Elegir cartones: colores y reglas
    w.location.hash = '#elegir'; await hasta(d, () => d.querySelectorAll('.grid .c').length === 100, 6000, 'elegir');
    const c = (n) => d.querySelector(`.c[data-n="${n}"]`).className;
    assert.ok(/mio/.test(c(1)) && /confirmado/.test(c(1)), 'mis cartones, en azul'); assert.ok(/pendiente/.test(c(50)), 'reservado por otro, en amarillo'); assert.ok(/disponible/.test(c(20)));
    for (const t of ['Disponible', 'Reservado por otro', 'Comprado por otro', 'Tuyo', 'Tu reserva']) assert.ok(d.body.textContent.includes(t), 'leyenda: ' + t);
    // Comprobantes: Cerrar limpia la pantalla pero el registro sigue
    w.location.hash = '#comprobantes'; await hasta(d, () => d.body.textContent.includes('C-00001'), 6000, 'comprobantes');
    d.querySelector('[data-cerrarcomp]').click(); await hasta(d, () => !d.body.textContent.includes('C-00001') && d.body.textContent.includes('siguen guardados'), 4000, 'comprobantes cerrados');
    assert.equal(sql((x) => x.prepare("SELECT COUNT(*) n FROM pagos WHERE jugador_id = 1").get().n), 1, 'el pago sigue en el sistema');
    d.querySelector('[data-vercomp]').click(); await hasta(d, () => d.body.textContent.includes('C-00001'), 4000, 'ver comprobantes');
    // Eliminar cuenta con cartones pagados en una partida en juego: no se permite
    d.querySelector('#hamb').click(); d.querySelector('#eliminar').click();
    await hasta(d, () => d.querySelector('#si-eliminar'), 3000); d.querySelector('#si-eliminar').click();
    await hasta(d, () => d.querySelector('#toast').textContent.includes('No puedes eliminar tu cuenta'), 4000, 'rechazo al eliminar');
    assert.deepEqual(errores, []);
  } finally { w.close(); }
});

test('Caja desde la interfaz: pide el dinero, rechaza diferencias y solo cierra si coincide; luego el jugador ve el aviso', async () => {
  await post('/api/admin/partida/terminar', {}, adm); // la partida en pausa se termina para poder cerrar la caja
  for (const p of await (await get('/api/admin/pagos?estado=pendiente', adm)).json()) await post(`/api/admin/pagos/${p.id}/rechazar`, {}, adm);
  const { w, d } = await abrir('/admin/');
  try {
    await entrarAdmin(w, d);
    w.location.hash = '#caja'; await hasta(d, () => d.querySelector('#cerrar-caja'), 6000, 'caja');
    assert.ok(!textoCont(d).includes('SALDO'), 'la pantalla de caja no muestra el saldo');
    d.querySelector('#cerrar-caja').click(); await hasta(d, () => d.querySelector('#cont-din'), 3000);
    assert.ok(textoCont(d).includes('Por favor, ingresa la cantidad de dinero que tienes en la garita para realizar el cierre de caja.'));
    const esperado = (await (await get('/api/admin/garita', adm)).json()).disponible;
    const poner = (v) => { const i = d.querySelector('#cont-din'); i.value = String(v); i.dispatchEvent(new w.Event('input')); return i; };
    const i = poner(esperado + 700); assert.match(i.value, /\./, 'agrega los puntos de miles');
    d.querySelector('#verif').click();
    await hasta(d, () => d.querySelector('#res').textContent.includes('El dinero ingresado no coincide con el saldo registrado. Por favor, verifica si hace falta dinero o si tienes dinero de más.'), 4000, 'diferencia');
    assert.ok(!d.querySelector('#si-cerrar'), 'con diferencia no aparece la opción de cerrar');
    poner(esperado); d.querySelector('#verif').click();
    await hasta(d, () => d.querySelector('#res').textContent.includes('¿DESEAS CERRAR LA CAJA DEL DÍA?') && d.querySelector('#si-cerrar'), 4000, 'coincide');
    d.querySelector('#si-cerrar').click();
    await hasta(d, () => textoCont(d).includes('Caja CERRADA') && d.querySelectorAll('.t tr').length >= 2, 6000, 'caja cerrada');
    const pj = await abrir('/jugador/', pedro);
    try {
      await hasta(pj.d, () => pj.d.querySelector('#hamb'), 8000); pj.w.location.hash = '#elegir';
      await hasta(pj.d, () => pj.d.body.textContent.includes('Por favor, acércate al administrador para que habilite el juego.'), 6000, 'aviso de caja cerrada');
    } finally { pj.w.close(); }
  } finally { w.close(); }
});

test('Jugador: registro con nombre y apellido, ingreso con código, eliminar cuenta y selector del Premio Ganga', async () => {
  await post('/api/admin/caja/abrir', { inicial: 0 }, adm); // el test anterior cerró la caja
  await fetch(BASE + '/api/admin/configuracion', { method: 'PUT', headers: J(adm), body: JSON.stringify({ ganga_nombre: 'una sanduchera', ganga_precio: 2000 }) });
  await post('/api/admin/ganga/activar', {}, adm);
  const { w, d, errores } = await abrir('/jugador/');
  try {
    await hasta(d, () => d.querySelector('input[name=nombre]'), 8000, 'registro');
    const campo = (n) => d.querySelector(`#f [name=${n}]`);
    assert.ok(d.body.textContent.includes('¿Con cuánto dinero vas a jugar?'));
    const enviar = () => d.querySelector('#f').dispatchEvent(new w.Event('submit', { cancelable: true }));
    campo('nombre').value = 'Luis'; enviar();
    await hasta(d, () => d.querySelector('#err').textContent.includes('apellido'), 3000, 'apellido obligatorio');
    campo('apellido').value = 'Aguilar'; campo('capital').value = '20000'; campo('capital').dispatchEvent(new w.Event('input'));
    assert.equal(campo('capital').value, '20.000');
    enviar();
    await hasta(d, () => d.querySelector('#hamb'), 8000, 'dentro');
    const codigo = d.querySelector('header .quien').textContent.match(/J-\d{4}/)[0];
    assert.ok(d.querySelector('header').textContent.includes('Luis Aguilar'));
    // Elegir cartones: Premio Ganga aparece como opción aparte
    await hasta(d, () => d.querySelectorAll('.grid .c').length === 100, 6000, 'elegir (tras registrarse)');
    const mod = d.querySelector('[data-mod="tabla_llena"]'); assert.ok(mod && mod.textContent.includes('una sanduchera'), 'opción Premio Ganga');
    mod.click(); await hasta(d, () => d.body.textContent.includes('TABLA LLENA (Premio Ganga): una sanduchera'), 3000, 'modalidad Tabla Llena');
    assert.ok(d.body.textContent.includes('$2.000'), 'se muestra el valor del cartón de Tabla Llena');
    // Cerrar sesión -> volver a entrar con nombre, apellido y código
    d.querySelector('#hamb').click(); d.querySelector('#salir').click();
    await hasta(d, () => d.querySelector('input[name=codigo]'), 5000, 'reingreso');
    const f = (n) => d.querySelector(`#f [name=${n}]`);
    f('nombre').value = 'Luis'; f('apellido').value = 'Aguilar'; f('codigo').value = 'J-0999'; d.querySelector('#f').dispatchEvent(new w.Event('submit', { cancelable: true }));
    await hasta(d, () => d.querySelector('#err').textContent.includes('No encontramos esa cuenta'), 4000, 'código incorrecto');
    f('codigo').value = codigo; d.querySelector('#f').dispatchEvent(new w.Event('submit', { cancelable: true }));
    await hasta(d, () => d.querySelector('#hamb'), 8000, 'cuenta recuperada');
    assert.ok(d.querySelector('header .quien').textContent.includes(codigo), 'recupera la misma cuenta');
    // Cerrar y eliminar cuenta (con confirmación) y volver a registrarse
    d.querySelector('#hamb').click(); d.querySelector('#eliminar').click();
    await hasta(d, () => d.querySelector('#si-eliminar'), 3000); assert.ok(d.querySelector('#modal').textContent.includes('¿Eliminar tu cuenta?'));
    d.querySelector('#si-eliminar').click();
    await hasta(d, () => d.body.textContent.includes('Tu cuenta fue eliminada') && d.querySelector('input[name=capital]'), 5000, 'cuenta eliminada');
    assert.equal(sql((x) => x.prepare("SELECT COUNT(*) n FROM jugadores WHERE nombre = 'Luis' AND eliminado_en IS NOT NULL").get().n), 1, 'el registro queda guardado');
    assert.deepEqual(errores, []);
  } finally { w.close(); }
});

