// Bingo Casero 75 - servidor principal
const http = require('http');
const path = require('path');
const express = require('express');
const { Server } = require('socket.io');
const cfg = require('./src/config');
const db = require('./src/database');
const { migrar } = require('./src/database/migrate');
const config = require('./src/services/config');
const { asegurarCartones } = require('./src/services/cartones');
const auth = require('./src/services/auth');
const { configurarSockets } = require('./src/sockets');
const { ErrorHttp } = require('./src/utils/errores');
const compras = require('./src/services/compras');
const eventos = require('./src/services/eventos');

console.log('\n=== BINGO CASERO 75 ===');
if (cfg.databaseUrl) console.log('Aviso: DATABASE_URL detectada. El adaptador PostgreSQL llega en la Fase 7; por ahora se usa SQLite.');
migrar(db);
config.sembrar();
const nuevos = asegurarCartones(db);
if (nuevos) console.log(`  ${nuevos} cartones generados y guardados de forma permanente.`);
const inicial = auth.crearAdminInicial();

const app = express();
const server = http.createServer(app);
const io = new Server(server);
app.set('io', io);
app.disable('x-powered-by');
if (cfg.produccion) app.set('trust proxy', 1);

app.use((req, res, next) => {
  res.set({ 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'SAMEORIGIN', 'Referrer-Policy': 'same-origin' });
  if (req.path.startsWith('/admin') || req.path.startsWith('/api/admin')) res.set({ 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' });
  next();
});
app.use(express.json({ limit: '100kb' }));
app.use('/api/public', require('./src/routes/publico'));
app.use('/api/admin', require('./src/routes/admin'));
app.use('/api/jugador', require('./src/routes/jugador'));
app.use('/api', (req, res) => res.status(404).json({ error: 'No encontrado.' }));
app.use(express.static(path.join(__dirname, 'public')));
app.get('/', (req, res) => res.redirect('/jugador/'));
app.use((err, req, res, next) => {
  if (err instanceof ErrorHttp) return res.status(err.status).json({ error: err.message, ...err.extra });
  const malJson = err.type === 'entity.parse.failed';
  if (!malJson) console.error(err);
  res.status(malJson ? 400 : 500).json({ error: malJson ? 'JSON no válido.' : 'Error interno del servidor.' });
});

configurarSockets(io);
require('./src/services/juego').init(io);
// Cada 15 s libera las reservas cuyo tiempo venció y avisa a todos.
setInterval(() => {
  try { const v = compras.liberarVencidos(); if (v.length) eventos.tras(io, v.map((x) => x.jugador_id)); } catch (e) { console.error(e); }
}, 15000).unref();

const lista = cfg.puertoFijo ? [cfg.puertoFijo] : cfg.puertosLocales;
function escuchar(i) {
  const puerto = lista[i];
  const alError = (e) => {
    if (e.code === 'EADDRINUSE' && i + 1 < lista.length) {
      console.log(`  Puerto ${puerto} ocupado, probando ${lista[i + 1]}...`);
      escuchar(i + 1);
    } else { console.error('No se pudo iniciar el servidor:', e.message); process.exit(1); }
  };
  server.once('error', alError);
  server.listen(puerto, () => {
    server.off('error', alError);
    const base = `http://localhost:${puerto}`;
    console.log(`\n  Servidor listo en ${base}`);
    console.log(`  Panel administrador : ${base}/admin/`);
    console.log(`  Pantalla del TV     : ${base}/pantalla/`);
    console.log(`  Panel de jugadores  : ${base}/jugador/`);
    if (inicial) {
      console.log(`\n  Administrador creado -> usuario: ${inicial.usuario}  contraseña: ${inicial.password}`);
    }
    console.log('\n  Para detener el servidor: Ctrl + C\n');
    if (process.env.ABRIR_NAVEGADOR === '1' && process.platform === 'win32') {
      require('child_process').exec(`start "" "${base}/admin/"`); // abre el navegador en el puerto realmente usado
    }
  });
}
escuchar(0);

