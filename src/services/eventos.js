// Avisos en tiempo real tras cambios en cartones o pagos.
function tras(io, jugadorIds = []) {
  io.emit('cartones-actualizados');
  io.to('admins').emit('estadisticas');
  io.to('admins').emit('pagos-actualizados');
  for (const id of new Set(jugadorIds)) io.to('j:' + id).emit('mi-estado');
}
module.exports = { tras };

