CREATE TABLE administradores (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  usuario TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  activo INTEGER NOT NULL DEFAULT 1,
  creado_en TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE sesiones (
  token_hash TEXT PRIMARY KEY,
  admin_id INTEGER NOT NULL REFERENCES administradores(id),
  expira_en TEXT NOT NULL,
  creado_en TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE configuracion (
  clave TEXT PRIMARY KEY,
  valor TEXT NOT NULL,
  actualizado_en TEXT NOT NULL DEFAULT (datetime('now')),
  actualizado_por TEXT
);

CREATE TABLE jugadores (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nombre TEXT NOT NULL,
  apellido TEXT,
  bloqueado INTEGER NOT NULL DEFAULT 0,
  creado_en TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE cartones (
  numero INTEGER PRIMARY KEY CHECK (numero BETWEEN 1 AND 100),
  numeros TEXT NOT NULL,            -- JSON 5x5, 0 = casilla LIBRE
  firma TEXT NOT NULL UNIQUE,       -- garantiza que no haya dos cartones iguales
  estado TEXT NOT NULL DEFAULT 'disponible'
    CHECK (estado IN ('disponible','ocupado','pendiente','confirmado','bloqueado')),
  jugador_id INTEGER REFERENCES jugadores(id)
);

-- Los números de un cartón son permanentes: la base de datos impide cambiarlos.
CREATE TRIGGER cartones_numeros_inmutables
BEFORE UPDATE OF numeros, firma ON cartones
BEGIN
  SELECT RAISE(ABORT, 'Los numeros de un carton no se pueden modificar');
END;

CREATE TABLE auditoria (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  admin_usuario TEXT,
  accion TEXT NOT NULL,
  detalle TEXT,
  ip TEXT,
  creado_en TEXT NOT NULL DEFAULT (datetime('now'))
);

