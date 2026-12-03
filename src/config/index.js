// Configuración de entorno (.env). Todo se lee aquí, en un solo lugar.
const path = require('path');
const root = path.join(__dirname, '..', '..');
require('dotenv').config({ path: path.join(root, '.env'), quiet: true });

module.exports = {
  root,
  puertoFijo: process.env.PORT ? Number(process.env.PORT) : null, // Render define PORT
  puertosLocales: [3456, 3457, 3458, 3459, 3460],
  dbPath: process.env.DB_PATH ? path.resolve(process.env.DB_PATH) : path.join(root, 'database', 'bingo.db'),
  databaseUrl: process.env.DATABASE_URL || null, // PostgreSQL (Fase 7)
  adminUser: process.env.ADMIN_USER || 'admin',
  adminPassword: process.env.ADMIN_PASSWORD || null,
  produccion: process.env.NODE_ENV === 'production',
  sesionHoras: Number(process.env.SESION_HORAS || 12),
};

