// Generación de los 100 cartones permanentes (5x5, B-I-N-G-O, centro LIBRE = 0).
const crypto = require('crypto');
const RANGOS = [[1, 15], [16, 30], [31, 45], [46, 60], [61, 75]];
const TOTAL = 100;

function elegir(min, max, n) {
  const p = [];
  for (let i = min; i <= max; i++) p.push(i);
  for (let i = p.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [p[i], p[j]] = [p[j], p[i]];
  }
  return p.slice(0, n);
}

function generarCarton() {
  const cols = RANGOS.map(([a, b], c) => {
    const n = elegir(a, b, c === 2 ? 4 : 5);
    if (c === 2) n.splice(2, 0, 0); // casilla central N3 = LIBRE
    return n;
  });
  return [0, 1, 2, 3, 4].map((r) => cols.map((col) => col[r])); // filas
}

function validarCarton(filas) {
  if (!Array.isArray(filas) || filas.length !== 5) return false;
  const vistos = new Set();
  for (let r = 0; r < 5; r++) {
    if (filas[r].length !== 5) return false;
    for (let c = 0; c < 5; c++) {
      const v = filas[r][c];
      if (r === 2 && c === 2) { if (v !== 0) return false; continue; }
      if (v < RANGOS[c][0] || v > RANGOS[c][1] || vistos.has(v)) return false;
      vistos.add(v);
    }
  }
  return true;
}

function asegurarCartones(db) {
  const existentes = db.prepare('SELECT numero, firma FROM cartones').all();
  if (existentes.length >= TOTAL) return 0;
  const tengo = new Set(existentes.map((x) => x.numero));
  const firmas = new Set(existentes.map((x) => x.firma));
  const ins = db.prepare('INSERT INTO cartones (numero, numeros, firma) VALUES (?, ?, ?)');
  let creados = 0;
  db.transaction(() => {
    for (let n = 1; n <= TOTAL; n++) {
      if (tengo.has(n)) continue;
      let filas, firma;
      do { filas = generarCarton(); firma = filas.flat().join(','); } while (firmas.has(firma));
      firmas.add(firma);
      ins.run(n, JSON.stringify(filas), firma);
      creados++;
    }
  })();
  return creados;
}

// Verificación estricta de que los 100 cartones son distintos entre sí.
function verificar(db) {
  const filas = db.prepare('SELECT numero, numeros FROM cartones ORDER BY numero').all();
  const problemas = [];
  if (filas.length !== TOTAL) problemas.push(`Hay ${filas.length} cartones y deberían ser ${TOTAL}.`);
  const firmas = new Map(), conjuntos = new Map(), lista = [];
  filas.forEach((f, i) => {
    if (f.numero !== i + 1) problemas.push(`Falta el cartón ${i + 1}.`);
    const g = JSON.parse(f.numeros);
    if (!validarCarton(g)) problemas.push(`El cartón ${f.numero} no cumple las reglas B-I-N-G-O.`);
    const plano = g.flat();
    const firma = plano.join(',');
    if (firmas.has(firma)) problemas.push(`El cartón ${f.numero} es IDÉNTICO al cartón ${firmas.get(firma)}.`);
    else firmas.set(firma, f.numero);
    const conj = plano.filter(Boolean).sort((a, b) => a - b).join(',');
    if (conjuntos.has(conj)) problemas.push(`El cartón ${f.numero} tiene los mismos 24 números que el cartón ${conjuntos.get(conj)} (otro orden).`);
    else conjuntos.set(conj, f.numero);
    lista.push({ n: f.numero, plano });
  });
  let max = { iguales: 0, a: null, b: null };
  for (let i = 0; i < lista.length; i++) for (let j = i + 1; j < lista.length; j++) {
    let k = 0;
    for (let x = 0; x < 25; x++) if (lista[i].plano[x] && lista[i].plano[x] === lista[j].plano[x]) k++;
    if (k > max.iguales) max = { iguales: k, a: lista[i].n, b: lista[j].n };
  }
  return { total: filas.length, distintos: firmas.size, problemas, parMasParecido: max };
}

module.exports = { generarCarton, validarCarton, asegurarCartones, verificar, RANGOS, TOTAL };

