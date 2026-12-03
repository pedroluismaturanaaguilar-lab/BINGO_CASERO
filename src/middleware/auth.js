const auth = require('../services/auth');

function requiereAdmin(req, res, next) {
  const admin = auth.validarSesion(auth.parseCookies(req.headers.cookie)[auth.COOKIE]);
  if (!admin) return res.status(401).json({ error: 'Necesitas iniciar sesión como administrador.' });
  req.admin = admin;
  next();
}
// Protección CSRF: las acciones que cambian datos solo se aceptan como JSON.
function soloJson(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (!(req.headers['content-type'] || '').startsWith('application/json')) {
    return res.status(415).json({ error: 'Solicitud no válida.' });
  }
  next();
}
module.exports = { requiereAdmin, soloJson };

