-- Reservas pagadas de cartones, caja con dos conteos (garita y reservas), premios especiales con historial.
ALTER TABLE pagos ADD COLUMN tipo TEXT NOT NULL DEFAULT 'compra' CHECK (tipo IN ('compra','reserva'));
ALTER TABLE coleccion ADD COLUMN reserva_pago_id INTEGER REFERENCES pagos(id);
ALTER TABLE coleccion ADD COLUMN reservado_en TEXT;

ALTER TABLE cajas ADD COLUMN reservas_recaudado INTEGER;
ALTER TABLE cajas ADD COLUMN reservas_esperado INTEGER;
ALTER TABLE cajas ADD COLUMN reservas_contado INTEGER;
ALTER TABLE cajas ADD COLUMN reservas_diferencia INTEGER;

-- Premios especiales (Tabla Llena): tipo (dinero u objeto), valor, descripción y condiciones guardados en cada partida especial.
ALTER TABLE partidas ADD COLUMN premio_tipo TEXT;
ALTER TABLE partidas ADD COLUMN premio_valor INTEGER;
ALTER TABLE partidas ADD COLUMN premio_descripcion TEXT;
ALTER TABLE partidas ADD COLUMN premio_condiciones TEXT;

-- Cuándo se activó, cuándo se desactivó y quién ganó. No se borra.
CREATE TABLE premios_especiales_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  partida_id INTEGER REFERENCES partidas(id),
  evento TEXT NOT NULL,
  detalle TEXT,
  creado_por TEXT,
  creado_en TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TRIGGER premios_especiales_log_no_borrar BEFORE DELETE ON premios_especiales_log BEGIN SELECT RAISE(ABORT, 'El historial de premios especiales no se puede borrar'); END;

-- Un cierre de caja no se modifica (ahora incluye también los campos de reservas).
DROP TRIGGER cajas_cerradas_fijas;
CREATE TRIGGER cajas_cerradas_fijas BEFORE UPDATE OF dinero_inicial, estado, cierre_en, cerrada_por, recaudado, garita, premios_pagados, premios_pendientes,
  otros_ingresos, otros_egresos, esperado, contado, diferencia, justificacion, devoluciones, ganancia,
  reservas_recaudado, reservas_esperado, reservas_contado, reservas_diferencia ON cajas WHEN OLD.estado = 'cerrada'
BEGIN SELECT RAISE(ABORT, 'Un cierre de caja no se puede modificar'); END;

