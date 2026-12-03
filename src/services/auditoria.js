const db = require('../database');
function registrar(usuario, accion, detalle, ip) {
  db.prepare('INSERT INTO auditoria (admin_usuario, accion, detalle, ip) VALUES (?, ?, ?, ?)')
    .run(usuario || null, accion, detalle ? String(detalle) : null, ip || null);
}
module.exports = { registrar };

