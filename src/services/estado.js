// Estado público del juego (lo leen los dos estilos del televisor y los jugadores).
const juego = require('./juego');
module.exports = { estadoPublico: juego.estadoPublico };

