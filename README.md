# Bingo Casero 75 — Versión 6

Bingo casero de 75 bolas con 100 cartones: el administrador controla caja, pagos, partidas y premios; los jugadores compran, juegan y consultan
sus estadísticas desde el celular; el televisor muestra el sorteo con dos diseños.

## Novedades de la versión 6
- **Jugador:** *Inicio* limpio y a pantalla completa: solo los cartones (1, 2 o 4 a la vez, sin desplazarse), con las opciones pequeñas en un costado (modo automático/manual, cantidad de cartones, flechas, cantar y los botones
  **Pagar / Añadir / Quitar**, visibles para todos los jugadores). Después de comprar te lleva solo al inicio. *Elegir cartones* permite **añadir, eliminar (varios) y cambiar** un cartón.
- **Reservar cartones** (menú, voluntario y de pago): el jugador elige cartones de su colección y paga la reserva (por defecto $500 por cartón, configurable). El administrador confirma el pago y los cartones quedan reservados.
  El menú también tiene **Comprar / Pagar**.
- **Administrador:** *Inicio* sin información de partidas ni pagos; las partidas (controles, historial y recibos) están en **Partidas**; los pagos pendientes, partidas por jugar y **ganadores de terna y bingo** (con código del jugador,
  tipo, partida, valor, estado y fecha de pago) están en **Pagos**. Cada premio pagado queda en el historial.
- **Garita:** nuevo recuadro **DINERO DE RESERVAS** (personas, cartones, números y dinero). **Cierre de caja** con dos conteos separados: garita y reservas (el segundo puede quedar en cero); se registran por separado en el mismo cierre.
- **Configuración:** *Configuración de reservas* (activar, precio, límite de reserva y máximo de cartones por jugador) y *Premio especial / Tabla Llena* (nombre, tipo, valor, valor de la casa, descripción, condiciones, activar y desactivar con anuncio por voz y registro).
- **Reglas:** las **cinco modalidades de bingo siempre activas** (horizontal, vertical, diagonal, cuatro esquinas y cartón completo; ya no se elige una). **Terna** = tres números de una fila, columna o diagonal.
- La pantalla del televisor no se modificó.
- Aviso para Render: con SQLite los datos se pierden al redesplegar si no hay disco persistente; la conexión a PostgreSQL todavía no está implementada.

## Novedades de la versión 5 (solo lo que pediste)
- **Cartones permanentes:** lo que compras queda en tu cuenta («colección») hasta que tú lo liberes o elimines, o el administrador elimine o bloquee tu cuenta. Terminar, ganar, cancelar una
  partida o cerrar sesión **no** los quita. Al terminar una partida se limpian las marcas; los números originales no cambian. Un cartón solo puede tener un dueño.
- **Estados de un cartón:** *Disponible* (sin dueño) · *Reservado* (en la colección de un jugador sin jugar, o con pago por confirmar) · *Jugándose* (pagado para una partida sin terminar).
  **Administrador → Cartones** muestra solo esas tres categorías.
- **Panel del jugador:** *Inicio* muestra solo sus cartones habilitados (modo automático/manual, vistas de 1/2/4 y marcas). Cuando no tiene cartones jugando muestra su colección con los botones
  **Comprar / Pagar** (vuelve a pagar los mismos cartones), **Añadir cartón** y **Eliminar cartón**. Nueva opción **Reservar cartones** (menú): marca los que quieres **liberar**; los demás se conservan.
- **Pausar y Cancelar partida** aparecen solo con la partida en marcha. Al cancelar con reembolso las devoluciones quedan **PENDIENTES** y tú las registras jugador por jugador
  (Inicio y ventana de cancelación). No se marca como hecha hasta que la confirmas, y no se puede confirmar dos veces. No se puede cerrar la caja con devoluciones sin registrar.
- **Jugadores (administrador):** **Bloquear** (reversible: no ingresa ni participa y sus cartones quedan disponibles) y **Eliminar** (definitivo, con confirmación; sus cartones quedan disponibles y el historial se conserva).
  Ninguna se permite mientras tenga cartones pagados en una partida sin terminar; para eliminar tampoco con una devolución pendiente.
- **Garita — ganancias:** *Hoy* = la jornada de la caja (empieza al abrirla; si la reabres vuelve a cero al instante; tras cerrarla se muestra 2 minutos y luego queda en cero). *Semana* = lunes a domingo.
  *Mes* = mes actual. Cerrar la caja o cerrar sesión no reinician semana ni mes, y el historial no se borra. **Hora de apertura** de la caja visible en Caja y Garita, y en el historial de cierres.
- **No se tocó** la pantalla del televisor.

### Pendiente
- **Reglas de terna y bingo de las fotos del cartón 24:** siguen como estaban hasta que reenvíes las fotografías. No se implementó bingo por letras ni la regla de «3 esquinas».
- Si actualizas desde una base de datos anterior: los cartones que ya tenían los jugadores pasan a su colección. Si un mismo cartón lo compraron varias personas en partidas pasadas, **no se le asigna a nadie**
  (queda disponible) para no elegir un dueño por tu cuenta.

## Ejecutar en Windows (CMD)
1. Instala **Node.js LTS (versión 22 o superior)** desde https://nodejs.org (una sola vez).
2. Extrae el ZIP en una carpeta **nueva** y haz doble clic en `INICIAR_BINGO.bat` — o en CMD dentro de la carpeta: `npm install` y `npm start`.

| Panel | Dirección (puerto 3456) |
|---|---|
| Administrador | http://localhost:3456/admin/ |
| Pantalla del televisor | http://localhost:3456/pantalla/ |
| Jugadores (el enlace de tu QR) | http://localhost:3456/jugador/ |

En la primera ejecución, el servidor crea el administrador indicado por `ADMIN_USER`. Configura `ADMIN_PASSWORD` en `.env` antes de arrancar o copia la contraseña temporal que se muestra una sola vez en la consola. Si copias tu carpeta `database/` de una versión anterior, se conserva y se actualiza sola; para cambiar la contraseña ejecuta `npm run reset-admin -- <nueva-clave>`.

## ⚠️ Para probar con varios jugadores
Todas las pestañas de **un mismo navegador comparten la sesión**: si abres dos pestañas, son la misma persona. Para probar con Luis y Pedro usa
**otro navegador, una ventana de incógnito o tu celular**. Cada jugador tiene su cuenta, su código (ej. `J-0007`) y sus propios cartones.

## Flujo de una jornada
1. **Caja → ABRIR CAJA.** Con la caja cerrada nadie puede comprar ni pagar: los jugadores ven «Por favor, acércate al administrador para que habilite el juego».
2. **Jugador:** abre el enlace, escribe nombre y apellido (y, si quiere, con cuánto dinero va a jugar). En **Elegir cartones** toca un cartón para ver sus números,
   lo selecciona, continúa y queda **PENDIENTE**. Colores: verde disponible · amarillo reservado por otro · rojo oscuro comprado por otro · azul tuyo · celeste tu reserva.
3. **Admin → Inicio:** la solicitud aparece sola. **CONFIRMAR PAGO / RECHAZAR PAGO**.
4. **CERRAR COMPRAS:** nadie más compra para esa partida (las compras nuevas van a la siguiente). Los pagos que ya estaban pendientes **se siguen pudiendo confirmar**.
   No cierra la caja ni inicia la partida.
5. **INICIAR PARTIDA** (en Inicio y en Partidas): si las compras seguían abiertas, las cierra; exige que no queden pagos pendientes; guarda recaudación, garita y premios;
   y el televisor empieza a sortear. **PAUSAR / REANUDAR** conservan los números y las marcas. **CANCELAR PARTIDA** pregunta «¿Estás seguro…?» (Sí/No) y luego:
   - **Reembolsar el dinero:** lista por jugador (cartones, valor pagado, a devolver), registra la devolución una sola vez y la descuenta de la garita. Solo toca esa partida.
   - **Repetir partida:** nueva partida desde cero con los mismos jugadores y cartones, sin cobrar otra vez; queda lista para pulsar INICIAR PARTIDA.
6. Ternas y bingos los valida el servidor. En **Inicio / Premios**: **PAGAR** por ganador o **PAGAR TODAS** (con confirmación del total).
7. **Caja → CERRAR CAJA:** pide el dinero que tienes en la garita. Si no coincide con el saldo registrado **no cierra** (dice si faltan o sobran). Si coincide, guarda el cierre
   (fecha, registrado, contado, ventas, devoluciones, premios entregados, ganancia y diferencia). **Garita** muestra el dinero disponible y los movimientos.

## Premio Ganga (Tabla Llena)
**Configuración → Premio Ganga:** nombre del premio (ej. «una lavadora»), valor del cartón, garita destinada al premio y activar/desactivar.
**Premio Ganga → ACTIVAR TABLA LLENA:** el televisor anuncia por voz: «¡Atención, jugadores! Prepárense para jugar Tabla Llena. El primer jugador que complete su cartón con todos los números se llevará [premio]».
Los jugadores la ven como opción aparte en Elegir cartones y compran a su propio precio. Se cierra e inicia como cualquier partida, gana quien complete **un** cartón entero y no afecta las partidas normales.
Interpretación: «garita destinada al premio» = la parte de lo recaudado que se reserva para el premio; el resto queda como garita de la casa. Dime si la entiendes de otra forma.

## Jugadores y cuentas
- Registro con **nombre y apellido**; cada cuenta recibe un código único. Para volver a entrar: nombre + apellido + código (no crea cuentas nuevas). El admin ve el código y si el jugador está conectado en **Jugadores**.
- **Cerrar sesión** solo desconecta. **Cerrar y eliminar cuenta** (con confirmación) permite registrarse desde cero; los pagos, partidas y premios quedan guardados.
  No se puede eliminar una cuenta con cartones pagados en una partida sin terminar ni con premios por entregar.
- Los cartones de una partida terminada vuelven a mostrarse sin marcas en tu colección; para jugar de nuevo debes pagarlos otra vez (Comprar / Pagar).

## Pantalla del jugador
Inicio: sus cartones de la partida actual en vista de **1, 2 o 4** cartones con flechas (se adapta a celular y computador). En modo manual, tocar un número lo marca y volver a tocarlo lo desmarca
(se guarda en el servidor). Comprobantes (con «Cerrar» que solo limpia la vista), Estadísticas y Elegir cartones.

## Historial y limpieza
En **Historial** (partidas, pagos, premios, cierres de caja, acciones del administrador) el botón **LIMPIAR HISTORIAL** pide confirmación y **oculta** los registros ya terminados.
No se borran: siguen contando para la caja, pagos pendientes, devoluciones y ganancias, y se pueden consultar y restaurar. Lo pendiente o en juego nunca se oculta.

## Voces del televisor (si no se escucha nada)
1. En la pantalla del televisor aparece un botón verde **ACTIVAR SONIDO**: tócalo **una vez** (los navegadores no dejan hablar hasta que alguien toca la página). Dirá «Sonido activado».
2. En **Configuración → Voces** pulsa **🔊 Probar aquí** (suena en el computador del administrador) y **📺 Probar en el televisor**.
3. Elige en las listas una voz real de tu equipo y guarda. Si la lista está vacía, instala una voz en español en Windows (Configuración → Hora e idioma → Voz).
4. El volumen configurado se aplica a cada voz. Hay dos: masculina (números: «Be, doce») y femenina (ganadores y anuncios: inicio, terna, bingo, cancelación y Premio Ganga).

## Pruebas automáticas
```
npm install
npm test
```
Hay pruebas con servidor real y base temporal (`npm test`); las de la versión 5 están en `tests/fase5.test.js`. Para comprobar que los 100 cartones no se repiten: `npm run verificar-cartones`.

## No incluido todavía
Máquina de bolas animada en el televisor, pantalla de los 100 cartones entre partidas, reportes Excel/PDF, copias de seguridad desde el panel, y PostgreSQL/Render (hoy SQLite).

