-- Sesión del jugador (cookie): permite recuperar su participación si pierde la conexión.
CREATE TABLE sesiones_jugador (
  token_hash TEXT PRIMARY KEY,
  jugador_id INTEGER NOT NULL REFERENCES jugadores(id),
  expira_en TEXT NOT NULL,
  creado_en TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Solicitudes de pago. Solo las 'confirmado' cuentan como dinero recibido.
CREATE TABLE pagos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  jugador_id INTEGER NOT NULL REFERENCES jugadores(id),
  cantidad INTEGER NOT NULL,
  precio_unitario INTEGER NOT NULL,
  total INTEGER NOT NULL,
  estado TEXT NOT NULL DEFAULT 'pendiente'
    CHECK (estado IN ('pendiente','confirmado','rechazado','cancelado','vencido')),
  creado_en TEXT NOT NULL DEFAULT (datetime('now')),
  expira_en TEXT NOT NULL,
  resuelto_en TEXT,
  resuelto_por TEXT,
  visto INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE pago_cartones (
  pago_id INTEGER NOT NULL REFERENCES pagos(id),
  carton_numero INTEGER NOT NULL REFERENCES cartones(numero),
  PRIMARY KEY (pago_id, carton_numero)
);

CREATE INDEX idx_pagos_estado ON pagos(estado);
CREATE INDEX idx_pagos_jugador ON pagos(jugador_id);
CREATE INDEX idx_cartones_jugador ON cartones(jugador_id);

