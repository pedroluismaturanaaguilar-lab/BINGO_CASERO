-- Cartones permanentes: cada cartón comprado queda en la COLECCIÓN del jugador hasta que él lo libere/elimine
-- o el administrador elimine o bloquee su cuenta. Terminar, ganar o cancelar una partida nunca los quita.
CREATE TABLE coleccion (
  carton_numero INTEGER PRIMARY KEY REFERENCES cartones(numero),   -- un cartón solo puede tener UN dueño
  jugador_id INTEGER NOT NULL REFERENCES jugadores(id),
  desde TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_coleccion_jugador ON coleccion(jugador_id);

-- Historial de lo que pasa con cada cartón (comprado, liberado, eliminado...). No se borra.
CREATE TABLE movimientos_cartones (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  carton_numero INTEGER NOT NULL,
  jugador_id INTEGER,
  accion TEXT NOT NULL,
  detalle TEXT,
  creado_por TEXT,
  creado_en TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TRIGGER movimientos_cartones_no_borrar BEFORE DELETE ON movimientos_cartones BEGIN SELECT RAISE(ABORT, 'El historial de cartones no se puede borrar'); END;

-- Devoluciones: ahora el administrador las confirma a mano, jugador por jugador.
ALTER TABLE devoluciones ADD COLUMN estado TEXT NOT NULL DEFAULT 'realizada' CHECK (estado IN ('pendiente','realizada'));
ALTER TABLE devoluciones ADD COLUMN realizada_en TEXT;
ALTER TABLE devoluciones ADD COLUMN realizada_por TEXT;
UPDATE devoluciones SET realizada_en = creado_en, realizada_por = creado_por;

-- Cartones que ya tienen los jugadores: se conservan.
-- 1) El jugador que lo tiene en una partida sin terminar es el dueño.
INSERT OR IGNORE INTO coleccion (carton_numero, jugador_id)
  SELECT u.carton_numero, u.jugador_id FROM cartones_en_uso u JOIN jugadores j ON j.id = u.jugador_id
  WHERE u.estado = 'confirmado' AND j.eliminado_en IS NULL AND j.bloqueado = 0;
-- 2) Si en el historial un cartón solo lo compró UNA persona (y no se reembolsó), es suyo.
--    Si lo compraron varias personas en partidas distintas, NO se le asigna a nadie (queda disponible):
--    no se elige un dueño por el administrador.
INSERT OR IGNORE INTO coleccion (carton_numero, jugador_id)
  SELECT carton_numero, MIN(jugador_id) FROM (
    SELECT pc.carton_numero AS carton_numero, pc.jugador_id AS jugador_id FROM partida_cartones pc
    JOIN partidas p ON p.id = pc.partida_id JOIN jugadores j ON j.id = pc.jugador_id
    WHERE pc.estado = 'confirmado' AND j.eliminado_en IS NULL AND j.bloqueado = 0
      AND NOT (p.estado = 'cancelada' AND p.cancelacion = 'reembolso')
    GROUP BY pc.carton_numero, pc.jugador_id
  ) GROUP BY carton_numero HAVING COUNT(DISTINCT jugador_id) = 1;

