-- Modalidades (normal / Tabla Llena), cancelación y repetición, devoluciones, limpieza de historial y cuentas eliminadas.
ALTER TABLE partidas ADD COLUMN modalidad TEXT NOT NULL DEFAULT 'normal' CHECK (modalidad IN ('normal','tabla_llena'));
ALTER TABLE partidas ADD COLUMN premio_nombre TEXT;
ALTER TABLE partidas ADD COLUMN repite_de INTEGER REFERENCES partidas(id);
ALTER TABLE partidas ADD COLUMN cancelacion TEXT;
ALTER TABLE partidas ADD COLUMN cancelada_en TEXT;
ALTER TABLE partidas ADD COLUMN cancelada_por TEXT;
ALTER TABLE partidas ADD COLUMN garita_fija INTEGER;
ALTER TABLE partidas ADD COLUMN archivado INTEGER NOT NULL DEFAULT 0;
ALTER TABLE pagos ADD COLUMN archivado INTEGER NOT NULL DEFAULT 0;
ALTER TABLE ganadores ADD COLUMN archivado INTEGER NOT NULL DEFAULT 0;
ALTER TABLE cajas ADD COLUMN archivado INTEGER NOT NULL DEFAULT 0;
ALTER TABLE cajas ADD COLUMN devoluciones INTEGER;
ALTER TABLE cajas ADD COLUMN ganancia INTEGER;
ALTER TABLE jugadores ADD COLUMN eliminado_en TEXT;

-- Un cierre de caja no se modifica; solo se puede ocultar del historial (archivado).
DROP TRIGGER cajas_cerradas_fijas;
CREATE TRIGGER cajas_cerradas_fijas BEFORE UPDATE OF dinero_inicial, estado, cierre_en, cerrada_por, recaudado, garita, premios_pagados, premios_pendientes,
  otros_ingresos, otros_egresos, esperado, contado, diferencia, justificacion, devoluciones, ganancia ON cajas WHEN OLD.estado = 'cerrada'
BEGIN SELECT RAISE(ABORT, 'Un cierre de caja no se puede modificar'); END;

CREATE TABLE devoluciones (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  partida_id INTEGER NOT NULL REFERENCES partidas(id),
  jugador_id INTEGER NOT NULL REFERENCES jugadores(id),
  pago_id INTEGER NOT NULL UNIQUE REFERENCES pagos(id),   -- un pago solo se reembolsa una vez
  monto INTEGER NOT NULL CHECK (monto > 0),
  creado_en TEXT NOT NULL DEFAULT (datetime('now')),
  creado_por TEXT
);
CREATE TRIGGER devoluciones_no_borrar BEFORE DELETE ON devoluciones BEGIN SELECT RAISE(ABORT, 'Las devoluciones no se pueden borrar'); END;

-- Un cartón solo puede estar en UNA partida que no haya terminado (así dos jugadores nunca tienen el mismo cartón a la vez).
CREATE VIEW cartones_en_uso AS
  SELECT pc.carton_numero AS carton_numero, pc.jugador_id AS jugador_id, pc.estado AS estado, pc.partida_id AS partida_id,
         p.numero AS partida_numero, p.modalidad AS modalidad, MIN(pc.partida_id) AS primera
  FROM partida_cartones pc JOIN partidas p ON p.id = pc.partida_id
  WHERE p.estado IN ('abierta','apuestas_cerradas','en_juego','pausada','bingo')
  GROUP BY pc.carton_numero;

