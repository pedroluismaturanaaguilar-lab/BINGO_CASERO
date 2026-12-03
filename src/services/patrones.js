// Patrones de terna y bingo. Funciones puras.
// TERNA: tres números de una misma línea (fila, columna o diagonal), no hace falta que estén seguidos.
// BINGO: las cinco modalidades están SIEMPRE activas: línea horizontal, vertical, diagonal, cuatro esquinas y cartón completo.
const R5 = [0, 1, 2, 3, 4];
const FILAS = R5.map((r) => R5.map((c) => [r, c]));
const COLUMNAS = R5.map((c) => R5.map((r) => [r, c]));
const DIAGONALES = [R5.map((i) => [i, i]), R5.map((i) => [i, 4 - i])];
const combinaciones3 = (a) => { const o = []; for (let i = 0; i < a.length; i++) for (let j = i + 1; j < a.length; j++) for (let k = j + 1; k < a.length; k++) o.push([a[i], a[j], a[k]]); return o; };
const TERNAS = [...FILAS, ...COLUMNAS, ...DIAGONALES].flatMap(combinaciones3); // 12 líneas x 10 combinaciones
const PATRONES = {
  horizontal: FILAS,
  vertical: COLUMNAS,
  diagonal: DIAGONALES,
  esquinas: [[[0, 0], [0, 4], [4, 0], [4, 4]]],
  completo: [R5.flatMap((r) => R5.map((c) => [r, c]))],
};
const BINGO_TODOS = [...PATRONES.horizontal, ...PATRONES.vertical, ...PATRONES.diagonal, ...PATRONES.esquinas, ...PATRONES.completo];
// Devuelve la ORDEN de la bola en que el cartón completó un grupo (o null si no lo ha completado).
// orden: Map numero->orden de salida. marcas: Set de números marcados por el jugador (modo manual) o null (automático).
// La casilla LIBRE cuenta como marcada pero no como bola extraída.
function ordenCompletado(filas, grupos, orden, marcas) {
  let mejor = null;
  for (const g of grupos) {
    let max = 0, ok = true;
    for (const [r, c] of g) {
      const v = filas[r][c];
      if (v === 0) continue;
      const o = orden.get(v);
      if (!o || (marcas && !marcas.has(v))) { ok = false; break; }
      if (o > max) max = o;
    }
    if (ok && (mejor === null || max < mejor)) mejor = max;
  }
  return mejor;
}
module.exports = { TERNAS, PATRONES, BINGO_TODOS, ordenCompletado };

