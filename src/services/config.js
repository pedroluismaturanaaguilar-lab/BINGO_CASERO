// Configuración del sistema guardada en la base de datos (no en el código).
const db = require('../database');

const DEFECTOS = {
  estilo_pantalla: 'clasico',
  precio_carton: '500',
  garita_fija: '1000',
  velocidad_segundos: '2',
  voz_activa: 'true',
  max_cartones_jugador: '10',
  reserva_minutos: '15',
  pct_terna: '40',
  pct_bingo: '60',
  garita_pct: '0',
  voz_numeros_activa: 'true',
  voz_ganadores_activa: 'true',
  vol_numeros: '100',
  vol_ganadores: '100',
  pausa_terna_segundos: '6',
  gracia_bingo_segundos: '20',
  ganga_activa: 'true',
  ganga_nombre: '',
  ganga_precio: '1000',
  ganga_garita: '0',
  ganga_descripcion: '',
  ganga_valor: '0',
  ganga_tipo: 'objeto',
  ganga_condiciones: '',
  reservas_activa: 'true',
  reserva_precio: '500',
  reserva_max: '10',
  voz_numeros_nombre: '',
  voz_ganadores_nombre: '',
  patron_bingo: 'horizontal',
  moneda: 'COP',
};
const ESTILOS = { clasico: 'Bingo clásico oscuro', moderno: 'Bingo moderno iluminado' };
const PATRONES = { horizontal: 'Línea horizontal', vertical: 'Línea vertical', diagonal: 'Diagonal', esquinas: 'Cuatro esquinas', completo: 'Cartón completo' };
const ETIQUETA_BINGO = 'Línea, diagonal, esquinas o cartón completo';

function sembrar() {
  const ins = db.prepare('INSERT OR IGNORE INTO configuracion (clave, valor) VALUES (?, ?)');
  db.transaction(() => { for (const [k, v] of Object.entries(DEFECTOS)) ins.run(k, v); })();
}
function obtenerTodo() {
  const o = {};
  for (const r of db.prepare('SELECT clave, valor FROM configuracion').all()) o[r.clave] = r.valor;
  return o;
}
function guardar(clave, valor, usuario) {
  db.prepare(`INSERT INTO configuracion (clave, valor, actualizado_en, actualizado_por)
              VALUES (?, ?, datetime('now'), ?)
              ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor,
                actualizado_en = excluded.actualizado_en, actualizado_por = excluded.actualizado_por`)
    .run(clave, String(valor), usuario || null);
}
function infoEstilo() {
  const f = db.prepare("SELECT valor, actualizado_en, actualizado_por FROM configuracion WHERE clave = 'estilo_pantalla'").get();
  return { activo: f.valor, nombre: ESTILOS[f.valor], cambiado_en: f.actualizado_en, cambiado_por: f.actualizado_por };
}
function configPublica() {
  const c = obtenerTodo();
  return {
    voz_activa: c.voz_activa === 'true',
    voz_numeros_activa: c.voz_numeros_activa !== 'false' && c.voz_activa === 'true',
    voz_ganadores_activa: c.voz_ganadores_activa !== 'false' && c.voz_activa === 'true',
    vol_numeros: Number(c.vol_numeros), vol_ganadores: Number(c.vol_ganadores),
    voz_numeros_nombre: c.voz_numeros_nombre || '', voz_ganadores_nombre: c.voz_ganadores_nombre || '',
    ganga: { activa: c.ganga_activa !== 'false', nombre: c.ganga_nombre || '', precio: Number(c.ganga_precio) },
    reservas: { activa: c.reservas_activa !== 'false', precio: Number(c.reserva_precio), max: Number(c.reserva_max) },
    velocidad_segundos: Number(c.velocidad_segundos),
    precio_carton: Number(c.precio_carton),
    max_cartones_jugador: Number(c.max_cartones_jugador),
    reserva_minutos: Number(c.reserva_minutos),
  };
}
module.exports = { sembrar, obtenerTodo, guardar, infoEstilo, configPublica, ESTILOS, PATRONES, ETIQUETA_BINGO };

