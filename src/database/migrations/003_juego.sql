-- Partidas, sorteo, ganadores, premios, caja y estadísticas.
CREATE TABLE partidas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  numero INTEGER NOT NULL UNIQUE,
  estado TEXT NOT NULL DEFAULT 'abierta'
    CHECK (estado IN ('abierta','apuestas_cerradas','en_juego','pausada','bingo','finalizada','cancelada')),
  patron TEXT,
  -- Reglas económicas congeladas al cerrar las apuestas (no cambian si luego se editan los porcentajes)
  precio_carton INTEGER, garita INTEGER, garita_pct INTEGER, pct_terna INTEGER, pct_bingo INTEGER,
  recaudado INTEGER, fondo_premios INTEGER, fondo_terna INTEGER, fondo_bingo INTEGER,
  cartones_jugando INTEGER, jugadores_jugando INTEGER,
  sobrante_terna INTEGER NOT NULL DEFAULT 0, sobrante_bingo INTEGER NOT NULL DEFAULT 0,
  creada_en TEXT NOT NULL DEFAULT (datetime('now')),
  cerrada_en TEXT, iniciada_en TEXT, finalizada_en TEXT, cerrada_por TEXT, iniciada_por TEXT
);

CREATE TABLE bolas (
  partida_id INTEGER NOT NULL REFERENCES partidas(id),
  orden INTEGER NOT NULL,
  numero INTEGER NOT NULL CHECK (numero BETWEEN 1 AND 75),
  extraida_en TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (partida_id, orden),
  UNIQUE (partida_id, numero)            -- una bola nunca se repite en la misma partida
);
CREATE TRIGGER bolas_inmutables BEFORE UPDATE ON bolas BEGIN SELECT RAISE(ABORT, 'Los numeros sorteados no se pueden modificar'); END;
CREATE TRIGGER bolas_no_borrar BEFORE DELETE ON bolas BEGIN SELECT RAISE(ABORT, 'Los numeros sorteados no se pueden borrar'); END;

-- A qué PARTIDA pertenece cada cartón comprado (un cartón solo puede estar una vez por partida).
CREATE TABLE partida_cartones (
  partida_id INTEGER NOT NULL REFERENCES partidas(id),
  carton_numero INTEGER NOT NULL REFERENCES cartones(numero),
  jugador_id INTEGER NOT NULL REFERENCES jugadores(id),
  pago_id INTEGER NOT NULL REFERENCES pagos(id),
  estado TEXT NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente','confirmado')),
  PRIMARY KEY (partida_id, carton_numero)
);
CREATE INDEX idx_pc_jugador ON partida_cartones(jugador_id, partida_id);

CREATE TABLE modos (
  partida_id INTEGER NOT NULL REFERENCES partidas(id),
  jugador_id INTEGER NOT NULL REFERENCES jugadores(id),
  modo TEXT NOT NULL CHECK (modo IN ('automatico','manual')),
  PRIMARY KEY (partida_id, jugador_id)
);
CREATE TABLE marcas (
  partida_id INTEGER NOT NULL, carton_numero INTEGER NOT NULL, numero INTEGER NOT NULL,
  PRIMARY KEY (partida_id, carton_numero, numero)
);

CREATE TABLE ganadores (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  partida_id INTEGER NOT NULL REFERENCES partidas(id),
  tipo TEXT NOT NULL CHECK (tipo IN ('terna','bingo')),
  carton_numero INTEGER NOT NULL,
  jugador_id INTEGER NOT NULL REFERENCES jugadores(id),
  bola_orden INTEGER NOT NULL,
  origen TEXT NOT NULL CHECK (origen IN ('automatico','manual')),
  validado_en TEXT NOT NULL DEFAULT (datetime('now')),
  premio INTEGER NOT NULL DEFAULT 0,
  estado_pago TEXT NOT NULL DEFAULT 'pendiente' CHECK (estado_pago IN ('pendiente','pagado')),
  pagado_en TEXT, pagado_por TEXT,
  UNIQUE (partida_id, tipo, carton_numero)   -- una misma combinación ganadora no se registra dos veces
);
CREATE TABLE reclamaciones (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  partida_id INTEGER NOT NULL, carton_numero INTEGER NOT NULL, jugador_id INTEGER NOT NULL,
  tipo TEXT NOT NULL, valida INTEGER NOT NULL, motivo TEXT,
  creada_en TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE cajas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  fecha TEXT NOT NULL, mes INTEGER NOT NULL, anio INTEGER NOT NULL,
  apertura_en TEXT NOT NULL DEFAULT (datetime('now')), dinero_inicial INTEGER NOT NULL DEFAULT 0, abierta_por TEXT,
  estado TEXT NOT NULL DEFAULT 'abierta' CHECK (estado IN ('abierta','cerrada')),
  cierre_en TEXT, cerrada_por TEXT,
  recaudado INTEGER, garita INTEGER, premios_pagados INTEGER, premios_pendientes INTEGER,
  otros_ingresos INTEGER, otros_egresos INTEGER, esperado INTEGER, contado INTEGER, diferencia INTEGER, justificacion TEXT
);
CREATE TABLE movimientos_caja (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  caja_id INTEGER NOT NULL REFERENCES cajas(id),
  tipo TEXT NOT NULL CHECK (tipo IN ('ingreso','egreso')),
  concepto TEXT NOT NULL, monto INTEGER NOT NULL CHECK (monto > 0),
  creado_por TEXT, creado_en TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Trazabilidad: los registros económicos no se pueden borrar y un cierre de caja no se modifica.
CREATE TRIGGER pagos_no_borrar BEFORE DELETE ON pagos BEGIN SELECT RAISE(ABORT, 'Los pagos no se pueden borrar'); END;
CREATE TRIGGER ganadores_no_borrar BEFORE DELETE ON ganadores BEGIN SELECT RAISE(ABORT, 'Los ganadores no se pueden borrar'); END;
CREATE TRIGGER cajas_no_borrar BEFORE DELETE ON cajas BEGIN SELECT RAISE(ABORT, 'Un cierre de caja no se puede borrar'); END;
CREATE TRIGGER cajas_cerradas_fijas BEFORE UPDATE ON cajas WHEN OLD.estado = 'cerrada' BEGIN SELECT RAISE(ABORT, 'Un cierre de caja no se puede modificar'); END;

ALTER TABLE pagos ADD COLUMN partida_id INTEGER REFERENCES partidas(id);
ALTER TABLE jugadores ADD COLUMN capital_inicial INTEGER;

-- Partida 1 recibe lo que ya existía (compras de la Fase 2).
INSERT INTO partidas (numero, estado) VALUES (1, 'abierta');
UPDATE pagos SET partida_id = 1;
INSERT INTO partida_cartones (partida_id, carton_numero, jugador_id, pago_id, estado)
  SELECT 1, pc.carton_numero, p.jugador_id, p.id, CASE p.estado WHEN 'pendiente' THEN 'pendiente' ELSE 'confirmado' END
  FROM pago_cartones pc JOIN pagos p ON p.id = pc.pago_id WHERE p.estado IN ('pendiente','confirmado');
UPDATE cartones SET estado = 'disponible', jugador_id = NULL WHERE estado IN ('pendiente','confirmado','ocupado');

