// Tiempo real. Roles: admin (requiere sesión), pantalla (televisor) y jugador.
const auth = require('../services/auth');
const jug = require('../services/jugadores');

function difundir(io) {
  const n = (r) => io.sockets.adapter.rooms.get(r)?.size || 0;
  io.to('admins').emit('conexiones', { pantallas: n('pantallas'), jugadores: n('jugadores') });
  io.to('admins').emit('estadisticas'); // refresca quién está conectado
}

function configurarSockets(io) {
  io.use((socket, next) => {
    const rol = socket.handshake.auth?.rol;
    socket.data.rol = ['admin', 'pantalla', 'jugador'].includes(rol) ? rol : 'jugador';
    if (socket.data.rol === 'admin') {
      const cookies = auth.parseCookies(socket.handshake.headers.cookie);
      const admin = auth.validarSesion(cookies[auth.COOKIE]);
      if (!admin) return next(new Error('no autorizado'));
      socket.data.admin = admin;
    }
    if (socket.data.rol === 'jugador') {
      const j = jug.porToken(auth.parseCookies(socket.handshake.headers.cookie)[jug.COOKIE]);
      if (j) socket.data.jugadorId = j.id;
    }
    next();
  });
  io.on('connection', (socket) => {
    const sala = { admin: 'admins', pantalla: 'pantallas', jugador: 'jugadores' }[socket.data.rol];
    socket.join(sala);
    if (socket.data.jugadorId) socket.join('j:' + socket.data.jugadorId); // avisos personales
    difundir(io);
    socket.on('disconnect', () => difundir(io));
  });
}
module.exports = { configurarSockets };

