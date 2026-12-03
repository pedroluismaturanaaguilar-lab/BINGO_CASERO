// Uso: npm run verificar-cartones   -> comprueba que los 100 cartones guardados no se repiten.
const db = require('../src/database');
const { migrar } = require('../src/database/migrate');
const { asegurarCartones, verificar } = require('../src/services/cartones');
migrar(db); asegurarCartones(db);
const r = verificar(db);
console.log(`Cartones en la base de datos: ${r.total}`);
console.log(`Cartones distintos entre sí:  ${r.distintos}`);
console.log(`Par más parecido: cartones ${r.parMasParecido.a} y ${r.parMasParecido.b} comparten ${r.parMasParecido.iguales} de 24 casillas en la misma posición.`);
if (r.problemas.length) { console.log('\nPROBLEMAS:'); r.problemas.forEach((p) => console.log(' - ' + p)); process.exit(1); }
console.log('\nRESULTADO: los 100 cartones son todos distintos y válidos.');

