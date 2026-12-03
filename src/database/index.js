// Conexión a la base de datos. Fase 1: SQLite local (database/bingo.db).
// El archivo nunca se sobrescribe: solo se crea si no existe.
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const cfg = require('../config');

fs.mkdirSync(path.dirname(cfg.dbPath), { recursive: true });
const db = new Database(cfg.dbPath);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
module.exports = db;

