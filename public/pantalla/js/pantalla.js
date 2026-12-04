// Controlador de la pantalla pública: un solo socket, un solo estado, dos estilos intercambiables.
// Hay DOS voces: masculina (números del sorteo) y femenina (ganadores ya validados por el servidor).
(function () {
  const root = document.getElementById('pantalla');
  let estado = null, estadoVisible = null, actual = null, ultimoAnuncio = null; // null = todavía no se cargó el estado inicial
  const NOMBRE_LETRA = { B: 'Be', I: 'I', N: 'Ene', G: 'Ge', O: 'O' };

  // ---------- Voces (compartidas por los dos estilos: no se duplican al cambiar de diseño) ----------
  const Voz = {
    activa: false, cola: [], hablando: false, voces: [],
    cargar() { this.voces = ('speechSynthesis' in window ? speechSynthesis.getVoices() : []).filter((v) => /^es/i.test(v.lang)); if (!this.voces.length && 'speechSynthesis' in window) this.voces = speechSynthesis.getVoices(); },
    elegir(rol) {
      const c = estado?.config || {}, nombre = rol === 'numero' ? c.voz_numeros_nombre : c.voz_ganadores_nombre;
      const elegida = nombre && this.voces.find((v) => v.name === nombre);
      if (elegida) return elegida; // la voz que el administrador eligió en Ajustes
      const H = /jorge|diego|carlos|pablo|miguel|juan|raul|raúl|enrique|alvaro|álvaro|andres|andrés|david|male|hombre/i;
      const M = /sabina|helena|laura|paulina|monica|mónica|maria|maría|marisol|elena|luciana|paloma|sofia|sofía|camila|female|mujer/i;
      const hombre = this.voces.find((v) => H.test(v.name)), mujer = this.voces.find((v) => M.test(v.name));
      if (rol === 'numero') return hombre || this.voces.find((v) => v !== mujer) || this.voces[0] || null;
      return mujer || this.voces.find((v) => v !== hombre) || this.voces[0] || null;
    },
    decir(texto, rol, forzar, alIniciar) {
      const c = estado?.config || {};
      if (!('speechSynthesis' in window)) return false;
      if (!forzar && (rol === 'numero' ? !c.voz_numeros_activa : !c.voz_ganadores_activa)) return false;
      if (!this.activa) return false; // el navegador no deja hablar hasta que se toque la pantalla una vez
      this.cola.push({ texto, rol, alIniciar });
      this.siguiente();
      return true;
    },
    siguiente() {
      if (this.hablando || !this.cola.length) return;
      const it = this.cola.shift(), c = estado?.config || {};
      const u = new SpeechSynthesisUtterance(it.texto), v = this.elegir(it.rol);
      let inicio = false;
      const empezar = () => { if (inicio) return; inicio = true; it.alIniciar?.(); };
      u.onstart = empezar;
      if (v) { u.voice = v; u.lang = v.lang; } else u.lang = 'es-ES';
      u.pitch = it.rol === 'numero' ? 0.6 : 1.4;      // grave = masculina, aguda = femenina
      u.rate = it.rol === 'numero' ? 1 : 0.95;
      const vol = it.rol === 'numero' ? c.vol_numeros : c.vol_ganadores;
      u.volume = Math.max(0, Math.min(1, (vol ?? 100) / 100)); // el volumen configurado se aplica de verdad
      this.hablando = true;
      let fin = false;
      const listo = () => { if (fin) return; empezar(); fin = true; this.hablando = false; this.siguiente(); };
      u.onend = listo; u.onerror = listo; setTimeout(listo, 15000); // seguro por si el navegador no avisa el final
      try { speechSynthesis.resume(); } catch (_) {}
      speechSynthesis.speak(u);
    },
  };
  if ('speechSynthesis' in window) { Voz.cargar(); speechSynthesis.onvoiceschanged = () => Voz.cargar(); }
  const sinAudio = () => document.body.classList.toggle('sin-audio', !Voz.activa);
  function activarSonido() {
    if (Voz.activa) return;
    Voz.activa = true; sinAudio();
    try { if ('speechSynthesis' in window) { speechSynthesis.cancel(); speechSynthesis.resume(); } } catch (_) {}
    Voz.decir('Sonido activado', 'ganador', true); // confirma que se escucha
  }
  document.getElementById('activar-sonido').addEventListener('click', (e) => { e.stopPropagation(); activarSonido(); });
  addEventListener('pointerdown', activarSonido, { once: true });
  addEventListener('keydown', activarSonido, { once: true });
  sinAudio();

  // Aviso de estado grande y claro sobre cualquier diseño.
  function bannerEstado() {
    const b = document.getElementById('banner-estado'); if (!b || !estadoVisible) return;
    const p = estadoVisible.partida, ganga = estadoVisible.ganga || {};
    let t = '', cl = '';
    if (p?.estado === 'pausada') { t = '⏸ PARTIDA EN PAUSA'; cl = 'pausa'; }
    else if (p?.estado === 'cancelada') { t = `PARTIDA #${p.numero} CANCELADA`; cl = 'cancelada'; }
    else if (p?.estado === 'apuestas_cerradas') { t = `COMPRAS CERRADAS · PARTIDA #${p.numero}`; cl = 'compras'; }
    else if (p?.modalidad === 'tabla_llena' && ['en_juego', 'bingo'].includes(p.estado)) { t = `🎁 TABLA LLENA · PREMIO: ${p.premio}`; cl = 'ganga'; }
    else if (ganga.abierta) { t = `🎁 PREMIO GANGA: ${ganga.nombre} · ¡COMPRA TU CARTÓN DE TABLA LLENA!`; cl = 'ganga'; }
    b.textContent = t; b.className = t ? 'ver ' + cl : '';
  }
  function pintar() { if (estadoVisible && actual) window.BingoEstilos[actual].actualizar(root, estadoVisible); bannerEstado(); }
  function aplicarEstilo(nombre) {
    if (!window.BingoEstilos[nombre]) nombre = 'clasico';
    if (nombre === actual) return;
    actual = nombre;
    root.innerHTML = '';
    window.BingoEstilos[nombre].montar(root); // solo cambia el dibujo: el estado del juego no se toca
    pintar();
  }
  function recibir(e) {
    const previo = estado;
    const mismaPartida = previo && previo.partida && e.partida && previo.partida.numero === e.partida.numero;
    const nuevaBola = mismaPartida && e.bolas.length === previo.bolas.length + 1 && e.ultima;
    estado = e;
    const mostrar = () => { estadoVisible = e; aplicarEstilo(e.estilo); pintar(); };
    if (nuevaBola) {
      const texto = `${NOMBRE_LETRA['BINGO'[Math.min(4, Math.floor((e.ultima - 1) / 15))]]}, ${e.ultima}`;
      if (!Voz.decir(texto, 'numero', false, mostrar)) mostrar();
    } else mostrar();
    if (e.anuncio && e.anuncio.id !== ultimoAnuncio) {
      if (ultimoAnuncio !== null && ['terna', 'bingo', 'inicio', 'ganga', 'cancelada'].includes(e.anuncio.tipo)) Voz.decir(e.anuncio.texto, 'ganador'); // ganadores ya validados y avisos de partida
      ultimoAnuncio = e.anuncio.id;
    }
  }
  async function cargar() {
    try { recibir(await (await fetch('/api/public/estado', { cache: 'no-store' })).json()); } catch (_) { /* reintenta al reconectar */ }
  }

  const socket = io({ auth: { rol: 'pantalla' } });
  socket.on('connect', cargar);                  // al abrir y al reconectar: pide el estado guardado
  socket.on('estado-juego', recibir);
  socket.on('probar-voz', (d) => Voz.decir(d.texto, d.rol === 'numero' ? 'numero' : 'ganador', true)); // prueba desde el panel del administrador
  socket.on('cambiar-estilo-pantalla', (d) => { if (estado) estado.estilo = d.estilo; aplicarEstilo(d.estilo); pintar(); });

  const fs = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.());
  document.getElementById('btn-fs').addEventListener('click', fs);
  addEventListener('keydown', (k) => { if (k.key === 'f' || k.key === 'F') fs(); });
})();

