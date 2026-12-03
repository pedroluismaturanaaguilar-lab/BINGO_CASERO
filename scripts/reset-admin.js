// Uso: npm run reset-admin -- NUEVA_CLAVE   (usuario: ADMIN_USER del .env, por defecto "admin")
const cfg = require('../src/config');
const db = require('../src/database');
const { migrar } = require('../src/database/migrate');
const auth = require('../src/services/auth');
const nueva = process.argv[2];
if (!nueva || nueva.length < 8) { console.error('Escribe una contraseña de al menos 8 caracteres.'); process.exit(1); }
migrar(db);
console.log(auth.cambiarPassword(cfg.adminUser, nueva) ? `Contraseña de "${cfg.adminUser}" actualizada. Se cerraron todas las sesiones.` : `No existe el usuario "${cfg.adminUser}".`);

