// Cálculo de premios con números enteros (pesos). La garita se descuenta primero.
function calcular(recaudado, { garita_fija = 0, garita_pct = 0, pct_terna = 40 } = {}) {
  const garita = Math.min(recaudado, garita_fija + Math.floor((recaudado * garita_pct) / 100));
  const fondo = recaudado - garita;
  const terna = Math.floor((fondo * pct_terna) / 100);
  const bingo = fondo - terna; // el resto va al bingo: terna + bingo = fondo exacto
  return { recaudado, garita, fondo_premios: fondo, fondo_terna: terna, fondo_bingo: bingo };
}
// Reparte un fondo entre n ganadores; el sobrante (menos de n pesos) se registra y pasa a la garita.
function repartir(fondo, n) {
  if (!n) return { cada: 0, sobrante: 0 };
  const cada = Math.floor(fondo / n);
  return { cada, sobrante: fondo - cada * n };
}
module.exports = { calcular, repartir };

