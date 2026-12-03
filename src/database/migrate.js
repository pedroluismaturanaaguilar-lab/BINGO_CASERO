// Aplica en orden los archivos .sql de migrations/ que todavía no se hayan ejecutado.
const fs = require('fs');
const path = require('path');

function migrar(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS migraciones (
    nombre TEXT PRIMARY KEY, aplicada_en TEXT NOT NULL DEFAULT (datetime('now')))`);
  const dir = path.join(__dirname, 'migrations');
  const hechas = new Set(db.prepare('SELECT nombre FROM migraciones').all().map((r) => r.nombre));
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) {
    if (hechas.has(f)) continue;
    db.transaction(() => {
      db.exec(fs.readFileSync(path.join(dir, f), 'utf8'));
      db.prepare('INSERT INTO migraciones (nombre) VALUES (?)').run(f);
    })();
    console.log('  Migración aplicada:', f);
  }
}
module.exports = { migrar };

