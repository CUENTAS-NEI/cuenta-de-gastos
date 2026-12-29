/* Mis Cuentas — interfaz. Los datos viven en tu hoja de Google; aquí solo se muestran y se anotan. */
(function () {
  'use strict';
  const { Core, Charts, Acceso } = window;
  const $ = s => document.querySelector(s);
  const $$ = s => [...document.querySelectorAll(s)];
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

  const icono = n => `<svg class="i" aria-hidden="true"><use href="#i-${n}"/></svg>`;

  const LS = { cx: 'mc.conexion', datos: 'mc.datos', cola: 'mc.cola', cierres: 'mc.cierres', saldos: 'mc.saldos', saldosPend: 'mc.saldosPendientes', saldosMig: 'mc.saldosSubidos', pres: 'mc.presupuestos', presPend: 'mc.presupuestosPendientes' };
  const leer = k => { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } };
  const guardar = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* almacenamiento lleno o bloqueado */ } };
  const borrarLS = k => { try { localStorage.removeItem(k); } catch (e) { } };
  // sesión que dura hasta cerrar la app (cuando no se marca "no volver a pedirla")
  const SS = {
    leer: k => { try { return JSON.parse(sessionStorage.getItem(k)); } catch (e) { return null; } },
    guardar: (k, v) => { try { sessionStorage.setItem(k, JSON.stringify(v)); } catch (e) { } },
    borrar: k => { try { sessionStorage.removeItem(k); } catch (e) { } }
  };

  const S = {
    cx: null,               // {url, token}
    recordar: true,         // ¿se queda abierta la sesión en este dispositivo?
    acceso: null,           // contenido de acceso.json (cifrado)
    accesoNuevo: null,      // acceso.json recién creado, pendiente de subir
    hoja: [],               // movimientos que hay en la hoja de Google
    data: null,             // {cfg, cats, movs}; movs = los de la hoja + los que están por subir (pend: true)
    saldos: {},             // { 'YYYY-MM': céntimos al terminar el mes } — los anota el usuario
    saldosHoja: false,      // ¿la hoja de Google guarda los saldos (pestaña Saldos)?
    pres: {},               // { '2027': { 'gasto|Vivienda': céntimos al año } }
    presHoja: false,        // ¿la hoja de Google guarda los presupuestos (pestaña Presupuesto)?
    sync: null,             // fecha de la última sincronización
    sinRed: false,
    alias: {},              // id provisional -> id en la hoja, de lo subido en esta sesión
    F: Object.assign({}, Core.FILTRO_VACIO),
    perAuto: true,          // el periodo lo ha puesto la app (no lo has movido tú)
    vista: 'resumen', rtipo: 'gasto', limite: 150, editando: null, catVista: null,
    infSel: null, pAnio: null, abrir: null
  };

  /* ---------------- API ---------------- */
  async function api(action, extra, seguir) {
    let r, j;
    try {
      r = await fetch(S.cx.url, {
        method: 'POST', redirect: 'follow', keepalive: !!seguir, // seguir: termina de enviarse aunque cierres la app
        headers: { 'Content-Type': 'text/plain;charset=utf-8' }, // evita la comprobación CORS previa
        body: JSON.stringify(Object.assign({ token: S.cx.token, action }, extra || {}))
      });
    } catch (e) { throw new Error('No hay conexión con Google. Revisa internet y vuelve a intentarlo.'); }
    try { j = await r.json(); } catch (e) {
      throw new Error('La API no ha respondido como esperaba. Comprueba la dirección y que esté publicada para "Cualquier usuario".');
    }
    if (!j.ok) {
      const err = new Error(j.error || 'Error desconocido.');
      err.code = j.code; err.rechazo = !j.code && !/^Error en el servidor/.test(err.message); // la hoja dice que no: repetir no sirve
      throw err;
    }
    return j;
  }

  // lo que habla con la hoja va de uno en uno: así una lectura no pisa un cambio a medio guardar
  let cadena = Promise.resolve();
  function enSerie(fn) { const p = cadena.then(fn, fn); cadena = p.catch(() => { }); return p; }

  function guardarDatos() {
    if (S.recordar && S.data) guardar(LS.datos, { data: Object.assign({}, S.data, { movs: S.hoja }), sync: (S.sync || new Date()).toISOString() });
  }
  function ponerDatos(data) { S.hoja = data.movs; S.data = data; mezclar(); guardarDatos(); }

  async function sincronizar(silencioso) {
    $('#btnRecargar').classList.add('girando');
    try {
      await enSerie(async () => {
        await subirCola();
        const j = await api('getAll');
        S.sync = new Date(); S.sinRed = false;
        ponerDatos(j.data);
      });
      ajustarPeriodo(); render();
      sincronizarSaldos(); sincronizarPresupuestos();
      return true;
    } catch (e) {
      if (e.code === 'AUTH') { claveCaducada(); return false; }
      S.sinRed = true;
      if (S.data) render();
      if (!silencioso || !S.data) aviso(e.message, { error: true });
      return false;
    } finally { $('#btnRecargar').classList.remove('girando'); pintarEstado(); }
  }

  /* ---------------- cola de subida ----------------
     Lo que anotas se guarda al momento en el móvil y sube a la hoja por detrás.
     Elemento: { tmp, mov, env, antes, id, anulado, error }
       mov = lo que quieres guardar · env = lo que se llegó a enviar (null si nada)
       antes = ids iguales que ya había en la hoja al enviarlo · id = el suyo cuando la hoja lo confirma
     Si un envío se queda sin respuesta, antes de repetirlo se mira en la hoja si llegó: así nunca se duplica. */
  let colaMem = [];
  const leerCola = () => { const c = leer(LS.cola); return Array.isArray(c) ? c : colaMem; };
  function guardarCola(c) { colaMem = c; guardar(LS.cola, c); }
  const deCola = tmp => leerCola().find(x => x.tmp === tmp);
  function cambiarCola(tmp, cambio) { guardarCola(leerCola().map(x => x.tmp === tmp ? Object.assign({}, x, cambio) : x)); return deCola(tmp); }
  const quitarDeCola = tmp => guardarCola(leerCola().filter(x => x.tmp !== tmp));
  const pendientes = () => leerCola().filter(x => !x.anulado).length;
  const mismo = (a, b) => a.fecha === b.fecha && a.tipo === b.tipo && a.categoria === b.categoria && String(a.concepto).trim() === String(b.concepto).trim() && Core.cents(a.importe) === Core.cents(b.importe);

  /** S.data.movs = lo que hay en la hoja + lo que está por subir */
  function mezclar() {
    if (!S.data) return;
    const cola = leerCola(), ids = new Set(cola.map(x => x.id).filter(Boolean));
    S.data.movs = S.hoja.filter(m => !ids.has(m.id))
      .concat(cola.filter(x => !x.anulado).map(x => Object.assign({}, x.mov, { id: x.tmp, origen: 'manual', pend: true, error: x.error || '' })));
  }

  async function subirCola() { // siempre dentro de enSerie
    const fn = async () => { for (;;) { const x = leerCola().find(y => !y.error); if (!x || !S.cx || !S.data) return; await subirUno(x.tmp); } };
    return navigator.locks ? navigator.locks.request('mc.cola', fn) : fn(); // por si hay dos ventanas abiertas
  }
  async function subirUno(tmp) {
    let x = deCola(tmp);
    try {
      if (!x.id && x.env) { // hubo un envío sin respuesta: ¿llegó?
        const data = (await api('getAll')).data;
        const m = data.movs.find(y => mismo(y, x.env) && x.antes.indexOf(y.id) < 0);
        x = cambiarCola(tmp, m ? { id: m.id } : { env: null });
        ponerDatos(data);
      }
      if (!x.id) {
        if (x.anulado) { quitarDeCola(tmp); return; }
        const env = Object.assign({}, x.mov);
        cambiarCola(tmp, { env, antes: S.hoja.filter(y => mismo(y, env)).map(y => y.id) });
        const j = await api('add', { mov: env }, true);
        x = cambiarCola(tmp, { id: j.mov.id });
        S.hoja.push(j.mov);
      }
      // ya está en la hoja: aplicar lo que hayas cambiado mientras subía
      x = deCola(tmp);
      if (x.anulado) {
        await borrarEnHoja(x.id);
      } else if (!mismo(x.mov, x.env)) {
        const mov = Object.assign({}, x.mov), j = await api('update', { id: x.id, mov });
        S.hoja = S.hoja.map(m => m.id === x.id ? j.mov : m);
        x = cambiarCola(tmp, { env: mov });
        if (x.anulado || !mismo(x.mov, mov)) return; // ha vuelto a cambiar: otra pasada
      }
      S.alias[tmp] = x.id;
      quitarDeCola(tmp);
    } catch (e) {
      const y = deCola(tmp);
      if (e.rechazo && y) cambiarCola(tmp, { error: e.message, env: y.id ? y.env : null });
      else throw e;
    } finally { mezclar(); guardarDatos(); }
  }
  async function borrarEnHoja(id) {
    try { await api('delete', { id }); } catch (e) { if (!e.rechazo) throw e; /* ya no estaba */ }
    S.hoja = S.hoja.filter(m => m.id !== id);
  }

  let tCola;
  /** sube lo pendiente; si no hay conexión, vuelve a probar solo */
  async function empujarCola() {
    clearTimeout(tCola);
    if (!S.cx || !S.data || !leerCola().some(x => !x.error)) { pintarEstado(); return; }
    try { await enSerie(subirCola); S.sinRed = false; }
    catch (e) {
      if (e.code === 'AUTH') { claveCaducada(); return; }
      S.sinRed = true;
      tCola = setTimeout(empujarCola, 30000);
    }
    render();
  }

  /* Saldos en la hoja (pestaña Saldos). Si el Apps Script aún no lo admite, se quedan en el móvil
     y se suben solos en cuanto pueda. Pendientes: { 'YYYY-MM': céntimos | null (borrar) }. */
  let subiendoSaldos = false;
  async function sincronizarSaldos() {
    if (subiendoSaldos || !S.cx) return;
    subiendoSaldos = true;
    try {
      const pend = leer(LS.saldosPend) || {};
      if (!leer(LS.saldosMig)) Object.keys(S.saldos).forEach(k => { if (!(k in pend)) pend[k] = S.saldos[k]; });
      let j = await api('getSaldos');             // falla con «Acción desconocida» si el script es antiguo
      const habia = Object.keys(pend).length;
      for (const k of Object.keys(pend)) {
        await api('setSaldo', { mes: k, saldo: pend[k] === null ? null : pend[k] / 100 });
        delete pend[k]; guardar(LS.saldosPend, pend);
      }
      guardar(LS.saldosMig, true);
      if (habia) j = await api('getSaldos');
      S.saldosHoja = true;
      S.saldos = Object.assign({}, j.saldos || {});
      const nuevos = leer(LS.saldosPend) || {};  // anotados mientras se sincronizaba
      Object.keys(nuevos).forEach(k => { if (nuevos[k] === null) delete S.saldos[k]; else S.saldos[k] = nuevos[k]; });
      guardar(LS.saldos, S.saldos);
      if (S.data) render();
    } catch (e) { S.saldosHoja = false; /* sin conexión o script antiguo: siguen en el móvil */ }
    finally {
      subiendoSaldos = false;
      if (S.saldosHoja && Object.keys(leer(LS.saldosPend) || {}).length) setTimeout(sincronizarSaldos, 500); // anotados mientras tanto
    }
  }

  /* Presupuestos: igual que los saldos. Se guardan en el dispositivo y, si el Apps Script lo admite, en la pestaña Presupuesto. */
  let subiendoPres = false, presNoAdmite = false;
  function guardarPresupuesto(anio, partidas) {
    if (Object.keys(partidas).length) S.pres[anio] = partidas; else delete S.pres[anio];
    guardar(LS.pres, S.pres);
    guardar(LS.presPend, Object.assign(leer(LS.presPend) || {}, { [anio]: true }));
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => { }); // que el móvil no lo borre para hacer sitio
    sincronizarPresupuestos();
  }
  async function sincronizarPresupuestos() {
    if (subiendoPres || presNoAdmite || !S.cx) return;
    subiendoPres = true;
    const pend = () => leer(LS.presPend) || {};
    try {
      let j = await api('getPresupuestos'), hubo = false; // falla con «Acción desconocida» si el script es antiguo
      for (const a of Object.keys(pend())) {
        const envio = JSON.stringify(S.pres[a] || {});
        await api('setPresupuesto', { anio: +a, partidas: JSON.parse(envio) });
        hubo = true;
        if (JSON.stringify(S.pres[a] || {}) === envio) { const p = pend(); delete p[a]; guardar(LS.presPend, p); } // si no, ha cambiado mientras subía
      }
      if (hubo) j = await api('getPresupuestos');
      const p = pend(), nuevo = Object.assign({}, j.presupuestos || {});
      Object.keys(p).forEach(a => { if (S.pres[a]) nuevo[a] = S.pres[a]; else delete nuevo[a]; });
      S.presHoja = true; S.pres = nuevo; guardar(LS.pres, S.pres);
      if (S.data && S.vista === 'analisis' && !hojaAbierta()) render();
    } catch (e) { S.presHoja = false; if (/Acción desconocida/.test(e.message)) presNoAdmite = true; }
    finally {
      subiendoPres = false;
      if (S.presHoja && Object.keys(pend()).length) setTimeout(sincronizarPresupuestos, 500);
    }
  }

  const hora = d => d.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
  /** solo se ve cuando hay algo que saber */
  function pintarEstado() {
    const n = pendientes(), mal = leerCola().some(x => x.error && !x.anulado);
    const t = mal ? 'Revisa lo que falta' : n && S.sinRed ? `${n} por subir` : S.sinRed ? 'Sin conexión' : '';
    $('#estado').textContent = t; $('#estado').hidden = !t;
  }

  /* ---------------- acceso ---------------- */
  async function iniciar() {
    if (location.hash.indexOf('#cfg=') === 0) history.replaceState(null, '', location.pathname + location.search); // enlaces antiguos: ya no se usan
    enlazar();
    pintarInstalar(); Acceso.alCambiarInstalar(pintarInstalar);
    ['mc.filtros', 'mc.ultimaCategoria'].forEach(borrarLS); // de versiones anteriores
    S.abrir = new URLSearchParams(location.search).get('abrir'); // accesos directos del icono
    if (S.abrir || history.state) history.replaceState(null, '', location.pathname); // al recargar se empieza de cero
    S.saldos = leer(LS.saldos) || {}; S.pres = leer(LS.pres) || {};

    S.cx = leer(LS.cx); S.recordar = !!S.cx;
    if (!S.cx) S.cx = SS.leer(LS.cx);
    if (S.cx) { entrarApp(); return; }

    mostrarPuerta('entrada'); // mientras se comprueba si existe acceso.json
    $('#enBoton').disabled = true;
    S.acceso = await Acceso.cargar();
    $('#enBoton').disabled = false;
    if (S.acceso) { mostrarPuerta('entrada'); setTimeout(() => $('#enClave').focus(), 50); }
    else mostrarPuerta('preparar');
  }

  function entrarApp() {
    const cache = S.recordar ? leer(LS.datos) : null;
    if (cache && cache.data) { S.sync = new Date(cache.sync); ponerDatos(cache.data); }
    $('#entrada').hidden = true; $('#preparar').hidden = true; $('#app').hidden = false;
    S.perAuto = true;
    if (S.data) ajustarPeriodo(); else $('#pEt').textContent = 'Cargando tus cuentas…';
    irA('resumen', true); abrirAcceso();
    sincronizar(true).then(ok => { if (!S.data && S.cx) $('#pEt').textContent = 'Sin conexión'; abrirAcceso(); });
  }
  function abrirAcceso() {
    if (!S.data || !S.abrir) return;
    const a = S.abrir; S.abrir = null;
    if (a === 'gasto' || a === 'ingreso') abrirMov(null, { tipo: a });
    if (a === 'cierre') irACierre(mesPorCerrar() || ultimoMes());
  }

  function mostrarPuerta(cual, error) {
    $('#app').hidden = true;
    $('#entrada').hidden = cual !== 'entrada';
    $('#preparar').hidden = cual !== 'preparar';
    $('#irEntrada').hidden = !S.acceso;
    if (cual === 'entrada') $('#enError').textContent = error || '';
    if (cual === 'preparar') $('#prError').textContent = error || '';
  }

  function guardarSesion(cx, recordar) {
    S.cx = cx; S.recordar = recordar;
    if (recordar) { guardar(LS.cx, cx); SS.borrar(LS.cx); }
    else { SS.guardar(LS.cx, cx); borrarLS(LS.cx); borrarLS(LS.datos); }
  }

  function cerrarSesion() {
    // los saldos se conservan en el móvil (y en la hoja, si el script ya los guarda)
    // lo que esté por subir también se queda, y sube al volver a entrar
    [LS.cx, LS.datos].forEach(borrarLS); SS.borrar(LS.cx);
    cerrarHojas();
    S.cx = null; S.data = null; S.hoja = []; S.sync = null;
    $('#enClave').value = '';
  }

  async function claveCaducada() {
    cerrarSesion();
    S.acceso = S.acceso || await Acceso.cargar();
    mostrarPuerta('preparar', 'La clave de Apps Script ya no es válida (¿la has cambiado?). Vuelve a preparar el acceso con la clave nueva.');
  }

  async function entrar(e) {
    e.preventDefault();
    const clave = $('#enClave').value;
    if (!clave) { $('#enError').textContent = 'Escribe tu contraseña.'; return; }
    const b = $('#enBoton'); b.disabled = true; b.textContent = 'Comprobando…'; $('#enError').textContent = '';
    try {
      if (!S.acceso) S.acceso = await Acceso.cargar();
      if (!S.acceso) { mostrarPuerta('preparar', 'Todavía no hay ningún acceso preparado. Hazlo aquí una vez.'); return; }
      const cx = await Acceso.descifrar(S.acceso, clave);
      guardarSesion(cx, $('#enRecordar').checked);
      $('#enClave').value = '';
      entrarApp();
    } catch (err) {
      $('#enError').textContent = err.message === 'CLAVE' ? 'Esa no es la contraseña. Prueba otra vez.' : 'No se ha podido comprobar: ' + err.message;
      $('#enClave').select();
    } finally { b.disabled = false; b.textContent = 'Entrar'; }
  }

  function revisarClaves(c1, c2) {
    if (c1.length < 8) return 'La contraseña debe tener al menos 8 caracteres.';
    if (c1 !== c2) return 'Las dos contraseñas no coinciden.';
    return '';
  }

  function descargarAcceso(acc) {
    descargar(new TextEncoder().encode(JSON.stringify(acc, null, 1)), 'acceso.json', 'application/json');
  }

  async function preparar(e) {
    e.preventDefault();
    const url = $('#prUrl').value.trim(), token = $('#prToken').value.trim();
    const c1 = $('#prClave1').value, c2 = $('#prClave2').value;
    let err = '';
    if (!/^https:\/\/script\.google(usercontent)?\.com\/.+\/exec/.test(url)) err = 'La dirección debe ser la de la aplicación web de Apps Script y terminar en /exec.';
    else if (token.length < 20) err = 'La clave de Apps Script es la cadena larga que tienes en el editor (mínimo 20 caracteres).';
    else err = revisarClaves(c1, c2);
    if (err) { $('#prError').textContent = err; return; }
    const b = $('#prBoton'); b.disabled = true; $('#prError').textContent = '';
    try {
      b.textContent = 'Comprobando la conexión…';
      S.cx = { url, token };
      try { await api('ping'); } catch (e2) { S.cx = null; throw new Error(e2.code === 'AUTH' ? 'La clave de Apps Script no es correcta.' : e2.message); }
      b.textContent = 'Cifrando…';
      S.accesoNuevo = await Acceso.cifrar(S.cx, c1);
      S.acceso = S.accesoNuevo;
      guardarSesion(S.cx, true);
      ['#prToken', '#prClave1', '#prClave2'].forEach(s => { $(s).value = ''; });
      descargarAcceso(S.accesoNuevo);
      entrarApp();
      abrirHoja('#hojaSubir');
    } catch (e2) { $('#prError').textContent = e2.message; }
    finally { b.disabled = false; b.textContent = 'Crear acceso y entrar'; }
  }

  async function cambiarClave(e) {
    e.preventDefault();
    const err = revisarClaves($('#ccClave1').value, $('#ccClave2').value);
    if (err) { $('#ccError').textContent = err; return; }
    const b = $('#ccBoton'); b.disabled = true; b.textContent = 'Cifrando…';
    try {
      S.accesoNuevo = await Acceso.cifrar(S.cx, $('#ccClave1').value);
      $('#ccClave1').value = ''; $('#ccClave2').value = '';
      descargarAcceso(S.accesoNuevo);
      abrirHoja('#hojaSubir');
    } catch (e2) { $('#ccError').textContent = e2.message; }
    finally { b.disabled = false; b.textContent = 'Crear archivo nuevo'; }
  }

  /* ---------------- instalar ---------------- */
  function pintarInstalar() {
    const st = Acceso.estadoInstalar();
    const html = {
      boton: '<p><b>Tenla en tu pantalla de inicio</b> y ábrela como una app más.</p><button type="button" class="btn primario" data-accion="instalar">Instalar app</button>',
      ios: '<p><b>Tenla en tu pantalla de inicio:</b> en Safari pulsa el botón <b>Compartir</b> <span class="ico-compartir" aria-hidden="true"></span> y luego <b>«Añadir a pantalla de inicio»</b>.</p>',
      manual: '<p><b>Tenla en tu pantalla de inicio:</b> abre el menú del navegador <b>⋮</b> y elige <b>«Instalar aplicación»</b> o <b>«Añadir a pantalla de inicio»</b>.</p>',
      hecho: ''
    }[st.modo];
    $$('[data-instalar]').forEach(el => { el.innerHTML = html; el.hidden = !html; });
  }

  /* ---------------- periodo y filtros ----------------
     S.F.anio / S.F.mes: el periodo, único para toda la app. S.F.tipo / S.F.cats: solo filtran Movimientos. */
  const hoyIso = d => { d = d || new Date(); return `${d.getFullYear()}-${Core.pad2(d.getMonth() + 1)}-${Core.pad2(d.getDate())}`; };
  const hoyYm = () => hoyIso().slice(0, 7);
  const mesesConDatos = () => [...new Set(S.data.movs.map(m => m.fecha.slice(0, 7)))].sort();
  const ultimoMes = () => mesesConDatos().filter(k => k <= hoyYm()).pop() || hoyYm();
  const modo = F => F.anio === 'all' ? 'todo' : F.mes === 'all' ? 'anio' : 'mes';
  const ymF = () => Core.ymDe(S.F.anio, S.F.mes);
  const Fper = () => ({ anio: S.F.anio, mes: S.F.mes, tipo: 'all', cats: [] });
  const Fmes = ym => ({ anio: +ym.slice(0, 4), mes: +ym.slice(5), tipo: 'all', cats: [] });
  const nombreMesLargo = ym => Core.cap(Core.MESES[+ym.slice(5) - 1]) + ' ' + ym.slice(0, 4);
  const nombreMes = ym => Core.MESES[+ym.slice(5) - 1];
  function primerAnio() { const a = Core.aniosConDatos(S.data.movs); return a.length ? a[0] : new Date().getFullYear(); }
  const cerrado = ym => Core.saldoFin(S.saldos, ym) !== null;

  /** al abrir (y mientras no lo muevas tú), el último mes con movimientos */
  function ajustarPeriodo() {
    if (S.perAuto) Object.assign(S.F, Fmes(ultimoMes()), { tipo: S.F.tipo, cats: S.F.cats });
    const validas = new Set(S.data.cats.map(c => Core.claveCat(c.tipo, c.nombre)));
    S.F.cats = S.F.cats.filter(k => validas.has(k));
  }
  function setFiltro(cambio) {
    Object.assign(S.F, cambio);
    if ('anio' in cambio || 'mes' in cambio) S.perAuto = false;
    if (cambio.tipo && cambio.tipo !== 'all') S.F.cats = S.F.cats.filter(k => k.startsWith(cambio.tipo + '|'));
    S.limite = 150;
    $('#sError').textContent = '';
    render();
  }
  function moverPeriodo(d) {
    const m = modo(S.F);
    if (m === 'mes') { let y = S.F.anio, mo = S.F.mes + d; if (mo < 1) { mo = 12; y--; } if (mo > 12) { mo = 1; y++; } setFiltro({ anio: y, mes: mo }); }
    else if (m === 'anio') setFiltro({ anio: S.F.anio + d });
  }
  function pintarPeriodo() {
    const m = modo(S.F), hoy = hoyYm(), en = v => S.vista === v;
    $('#periodo').hidden = en('ajustes') || en('analisis');
    $('#anTapa').hidden = !en('analisis');
    $('#hero').hidden = !en('resumen');
    $('#segInf').hidden = !en('informes');
    $('#tAjustes').hidden = !en('ajustes');
    $('#pEt').textContent = m === 'todo' ? 'Desde el principio' : m === 'anio' ? 'Año ' + S.F.anio : nombreMesLargo(ymF());
    $('#pAnt').style.visibility = $('#pSig').style.visibility = m === 'todo' ? 'hidden' : '';
    $('#pSig').disabled = m === 'mes' ? ymF() >= hoy : m === 'anio' && S.F.anio >= +hoy.slice(0, 4);
    $('#pAnt').disabled = m === 'mes' ? S.F.anio < primerAnio() || (S.F.anio === primerAnio() && S.F.mes === 1) : m === 'anio' && S.F.anio <= primerAnio();
  }

  // hoja de periodo: los 12 meses del año, con lo gastado en cada uno
  function abrirPeriodo() { S.pAnio = S.F.anio === 'all' ? new Date().getFullYear() : S.F.anio; pintarHojaPeriodo(); abrirHoja('#hojaPeriodo'); }
  function pintarHojaPeriodo() {
    const hoy = hoyYm(), m = modo(S.F), gas = {};
    S.data.movs.forEach(x => { if (x.tipo === 'gasto') { const k = x.fecha.slice(0, 7); gas[k] = (gas[k] || 0) + Core.cents(x.importe); } });
    $('#hpAnio').textContent = S.pAnio;
    $('#hpAnt').disabled = S.pAnio <= primerAnio();
    $('#hpSig').disabled = S.pAnio >= +hoy.slice(0, 4);
    let hayCerrado = false;
    $('#hpMeses').innerHTML = Core.MESES.map((c, i) => {
      const ym = Core.ymDe(S.pAnio, i + 1), on = m === 'mes' && ymF() === ym, ce = cerrado(ym);
      hayCerrado = hayCerrado || ce;
      return `<button type="button" data-mes="${i + 1}" class="${on ? 'on' : ''}${ce ? ' cerrado' : ''}"${ym > hoy ? ' disabled' : ''}${on ? ' aria-pressed="true"' : ''}><b>${Core.cap(c)}</b><small>${gas[ym] ? euros(gas[ym]) : '–'}</small></button>`;
    }).join('');
    $('#hpNota').hidden = !hayCerrado;
    $('#hpTodoAnio').textContent = 'Todo ' + S.pAnio;
    $('#hpTodoAnio').classList.toggle('on', m === 'anio' && S.F.anio === S.pAnio);
    $('#hpTodo').classList.toggle('on', m === 'todo');
    $('#hpTodo').hidden = S.vista === 'informes';
  }
  const euros = c => Math.round(c / 100).toLocaleString('es-ES', { useGrouping: 'always' }) + ' €';

  // hoja de filtros de Movimientos
  function abrirFiltro() { pintarHojaFiltro(); abrirHoja('#hojaFiltro'); }
  function pintarHojaFiltro() {
    $(`#hojaFiltro input[name="ftipo"][value="${S.F.tipo}"]`).checked = true;
    const grupos = [['gasto', 'Gastos'], ['ingreso', 'Ingresos']].filter(([t]) => S.F.tipo === 'all' || S.F.tipo === t);
    $('#listaCats').innerHTML = grupos.map(([t, et]) => `<fieldset class="campo"><legend>${et}</legend><div class="pildoras">` +
      Core.catsDe(S.data.cats, t).map(n => { const k = Core.claveCat(t, n); return `<label><input type="checkbox" value="${esc(k)}"${S.F.cats.indexOf(k) >= 0 ? ' checked' : ''}><span>${esc(n)}</span></label>`; }).join('') +
      '</div></fieldset>').join('');
    const n = listaMovs().length;
    $('#fVer').textContent = n === 1 ? 'Ver 1 movimiento' : `Ver ${n} movimientos`;
  }
  function pintarChips() {
    const chips = [], chip = (k, t) => `<button type="button" class="chip" data-quitar="${esc(k)}" aria-label="Quitar filtro ${esc(t)}">${esc(t)}${icono('cerrar')}</button>`;
    if (S.F.tipo !== 'all') chips.push(chip('tipo', S.F.tipo === 'gasto' ? 'Solo gastos' : 'Solo ingresos'));
    S.F.cats.forEach(k => chips.push(chip(k, k.split('|')[1])));
    $('#chips').innerHTML = chips.join('') + (chips.length > 1 ? '<button type="button" class="enlace" data-quitar="todo">Quitar todos</button>' : '');
    $('#chips').hidden = !chips.length;
    const n = chips.length;
    $('#fBadge').textContent = n; $('#fBadge').hidden = !n;
    $('#btnFiltrar').classList.toggle('activo', n > 0);
  }

  /* ---------------- render ---------------- */
  function render() {
    $('#app').classList.toggle('cargando', !S.data);
    if (!S.data) return;
    if (S.vista === 'informes' && modo(S.F) === 'todo') Object.assign(S.F, { anio: +ultimoMes().slice(0, 4), mes: 'all' });
    pintarPeriodo(); pintarEstado();
    if (S.vista === 'resumen') pintarResumen();
    if (S.vista === 'movs') pintarLista();
    if (S.vista === 'analisis') An.pintar();
    if (S.vista === 'informes') pintarInformes();
    if (S.vista === 'ajustes') pintarAjustes();
  }

  /* ---------------- resumen ---------------- */
  function pintarResumen() {
    const { cats, movs } = S.data;
    const F = Fper(), m = modo(F), ym = m === 'mes' ? ymF() : null;
    const lista = Core.filtrar(movs, F), t = Core.totales(lista);

    // portada: lo gastado en el periodo, con contexto
    $('#hero').classList.toggle('cerrado', !!ym && cerrado(ym));
    $('#hEt').textContent = m === 'mes' ? `Gastado en ${nombreMes(ym)}` : m === 'anio' ? `Gastado en ${F.anio}` : 'Gastado en total';
    $('#hNum').textContent = Core.eurC(t.gas);
    $('#hComp').innerHTML = compararMes(m, ym, t, F);
    $('#hComp').hidden = !$('#hComp').textContent;
    $('#kpis').innerHTML = [['Ingresos', t.ing], ['Ingresos − gastos', t.res]].map(([et, c]) => `<div><dt>${et}</dt><dd class="num">${menos(Core.eurC(c))}</dd></div>`).join('');

    pintarTocaCerrar();
    pintarCategorias(lista);

    // mes a mes: con un mes elegido, los últimos doce; si no, los del periodo
    let serie = Core.serieMensual(movs, { anio: ym ? 'all' : F.anio, mes: 'all', tipo: 'all', cats: [] }, S.saldos);
    if (ym) { const fin = Math.max(serie.findIndex(x => x.ym === ym) + 1, Math.min(serie.length, 12)); serie = serie.slice(Math.max(0, fin - 12), fin); }
    const varios = new Set(serie.map(x => x.y)).size > 1;
    $('#tGMeses').textContent = m === 'anio' ? `Mes a mes en ${F.anio}` : 'Mes a mes';
    const dat = serie.map(x => ({ ym: x.ym, et: Core.cap(Core.MES_C[x.m - 1]), ing: x.ing / 100, gas: x.gas / 100, res: x.res / 100 }));
    if (!dat.length) $('#gMeses').innerHTML = '<p class="vacio">Aquí verás tus meses en cuanto anotes algo.</p>';
    else Charts.columnas($('#gMeses'), dat, {
      series: [{ k: 'ing', color: '--c-ingreso' }, { k: 'gas', color: '--c-gasto' }], sel: ym,
      aria: 'Ingresos y gastos por mes. Toca un mes para verlo.',
      html: d => `<b>${nombreMesLargo(d.ym)}</b><span><i style="background:var(--c-ingreso)"></i>Ingresos ${Core.eur(d.ing)}</span><span><i style="background:var(--c-gasto)"></i>Gastos ${Core.eur(d.gas)}</span>`,
      alTocar: d => { if (d.ym !== ym) { setFiltro(Object.assign({}, Fmes(d.ym), { tipo: S.F.tipo, cats: S.F.cats })); window.scrollTo({ top: 0, behavior: 'smooth' }); } }
    });
    const fila = (f, tag) => `<tr>${f.map((c, i) => `<${tag}${i ? ' class="num"' : ''}>${esc(c)}</${tag}>`).join('')}</tr>`;
    $('#tMeses').innerHTML = `<table class="tabla"><thead>${fila(['Mes', 'Ingresos', 'Gastos', 'Diferencia'], 'th')}</thead><tbody>${dat.map(d => fila([d.et + (varios ? ' ' + d.ym.slice(2, 4) : ''), Core.eur(d.ing), Core.eur(d.gas), menos(Core.eur(d.res))], 'td')).join('')}</tbody></table>`;
  }
  const menos = s => s.replace(/^-/, '−');

  /** frase bajo la cifra: el mes en curso se compara a la misma altura del mes, si se sabe el día de cada gasto */
  function compararMes(m, ym, t, F) {
    const { movs } = S.data;
    if (m !== 'mes') {
      const ms = Core.mesesRango(movs, F.anio), a = ms[0], b = ms[ms.length - 1];
      return ms.length > 1 ? `De ${nombreMes(a)}${a.slice(0, 4) !== b.slice(0, 4) ? ' de ' + a.slice(0, 4) : ''} a ${nombreMes(b)}${a.slice(0, 4) !== b.slice(0, 4) ? ' de ' + b.slice(0, 4) : ''}` : '';
    }
    const ant = Core.ymAnterior(ym), previos = Core.filtrar(movs, Fmes(ant)), gAnt = Core.totales(previos).gas;
    if (!gAnt) return '';
    if (ym === hoyYm()) {
      const dia = hoyIso().slice(8);
      if (!previos.some(x => x.origen === 'migración')) return `En ${nombreMes(ant)}, a día ${+dia}, llevabas <b>${Core.eurC(Core.totales(previos.filter(x => x.fecha.slice(8) <= dia)).gas)}</b>`;
      return `En todo ${nombreMes(ant)} fueron <b>${Core.eurC(gAnt)}</b>`;
    }
    const d = t.gas - gAnt;
    return !d ? `Lo mismo que en ${nombreMes(ant)}` : `<b>${Core.eurC(Math.abs(d))}</b> ${d > 0 ? 'más' : 'menos'} que en ${nombreMes(ant)}`;
  }

  /** el total repartido en una sola barra y, debajo, cada parte con su nombre, su porcentaje y su importe.
      Un solo color, de más a menos intenso según el peso; la cola va en gris. */
  function pintarCategorias(lista) {
    const tipo = S.rtipo, TONOS = 5;
    $('#tCat').textContent = tipo === 'gasto' ? 'En qué se ha ido' : 'De dónde ha venido';
    const filas = Core.porCategoria(lista, S.data.cats, tipo, false).sort((a, b) => b.c - a.c), total = filas.reduce((s, f) => s + f.c, 0);
    const color = i => i < TONOS ? `var(--${tipo}-${i + 1})` : 'var(--resto)';
    const pct = c => { const x = c / total * 100; return (x < 1 ? '<1' : Math.round(x)) + ' %'; };
    $('#gReparto').hidden = filas.length < 2;
    $('#gReparto').innerHTML = filas.map((f, i) => `<i style="flex:${f.c} 1 0;background:${color(i)}"></i>`).join('');
    $('#gReparto').setAttribute('aria-label', filas.map(f => `${f.nombre}, ${pct(f.c)}`).join('; '));
    $('#gCat').innerHTML = filas.map((f, i) => `<li><button type="button" class="cat" data-cat="${esc(Core.claveCat(tipo, f.nombre))}"><i style="background:${color(i)}"></i><span>${esc(f.nombre)}</span><small class="num">${esc(pct(f.c))}</small><span class="num">${Core.eurC(f.c)}</span></button></li>`).join('') ||
      `<li class="vacio">${tipo === 'gasto' ? 'Sin gastos en este periodo.' : 'Sin ingresos en este periodo.'}</li>`;
  }

  /** una categoría por dentro: cuánto, mes a mes y en qué conceptos */
  function abrirCategoria(k) {
    S.catVista = k;
    const i = k.indexOf('|'), tipo = k.slice(0, i), nombre = k.slice(i + 1), { movs } = S.data;
    const F = Object.assign(Fper(), { cats: [k] }), m = modo(F), ym = m === 'mes' ? ymF() : null;
    const lista = Core.filtrar(movs, F), total = lista.reduce((s, x) => s + Core.cents(x.importe), 0);
    $('#tHCat').textContent = nombre;
    $('#hcNum').textContent = Core.eurC(total);
    $('#hcComp').textContent = $('#pEt').textContent;
    const grupos = Core.porConcepto(lista), top = grupos.slice(0, grupos.length > 9 ? 8 : 9), resto = grupos.slice(top.length);
    if (resto.length) top.push({ nombre: `Otros ${resto.length} conceptos`, n: resto.reduce((s, x) => s + x.n, 0), c: resto.reduce((s, x) => s + x.c, 0) });
    $('#hcConceptos').innerHTML = top.map(g => `<li><span>${esc(g.nombre)}</span>${g.n > 1 ? `<small>${g.n} veces</small>` : ''}<span class="num">${Core.eurC(g.c)}</span></li>`).join('');
    $('#hcVer').textContent = lista.length === 1 ? 'Ver el movimiento' : `Ver los ${lista.length} movimientos`;
    abrirHoja('#hojaCat');
    const fin = ym && ym > ultimoMes() ? ym : ultimoMes();
    const serie = Core.mesesRango(movs, m === 'anio' ? F.anio : 'all').filter(x => x <= fin).slice(-12).map(x => ({
      ym: x, et: Core.cap(Core.MES_C[+x.slice(5) - 1]), v: movs.reduce((s, y) => y.tipo === tipo && y.categoria === nombre && y.fecha.slice(0, 7) === x ? s + Core.cents(y.importe) : s, 0) / 100
    }));
    $('#hcMeses').hidden = serie.length < 2;
    if (serie.length > 1) Charts.columnas($('#hcMeses'), serie, {
      series: [{ k: 'v', color: '--c-' + tipo }], sel: ym, alto: 150, aria: `${nombre}, mes a mes`,
      html: d => `<b>${nombreMesLargo(d.ym)}</b><span>${Core.eur(d.v)}</span>`,
      alTocar: d => { if (d.ym !== ym) { setFiltro(Object.assign({}, Fmes(d.ym), { tipo: S.F.tipo, cats: S.F.cats })); abrirCategoria(k); } }
    });
  }
  function verCategoria() {
    Object.assign(S.F, { tipo: 'all', cats: [S.catVista] });
    $('#buscar').value = '';
    irA('movs');
  }

  /* ---------------- movimientos ---------------- */
  const textoBusca = () => Core.sinAcentos($('#buscar').value);
  function listaMovs() {
    const q = textoBusca();
    if (!q) return Core.filtrar(S.data.movs, S.F);
    // al buscar se mira en todos los meses
    return Core.filtrar(S.data.movs, { anio: 'all', mes: 'all', tipo: S.F.tipo, cats: S.F.cats })
      .filter(m => Core.sinAcentos(m.concepto + ' ' + m.categoria).includes(q) || Core.eur(m.importe).startsWith(q));
  }
  const DIAS = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
  function nombreDia(iso) {
    const ayer = new Date(); ayer.setDate(ayer.getDate() - 1);
    if (iso === hoyIso()) return 'Hoy';
    if (iso === hoyIso(ayer)) return 'Ayer';
    const d = new Date(iso + 'T12:00:00');
    return `${DIAS[d.getDay()]} ${d.getDate()}`;
  }
  function pintarLista() {
    pintarChips();
    const q = textoBusca(), porDias = !q && modo(S.F) === 'mes';
    const lista = Core.ordenar(listaMovs()).reverse(), ol = $('#lista');
    $('#periodo').hidden = !!q;
    const t = Core.totales(lista), filtrado = Core.hayFiltroDeContenido(S.F);
    $('#cuenta').hidden = !(q || filtrado) || !lista.length;
    $('#cuenta').innerHTML = `${lista.length === 1 ? '1 movimiento' : lista.length + ' movimientos'}: ` +
      [t.gas ? `${Core.eurC(t.gas)} en gastos` : '', t.ing ? `${Core.eurC(t.ing)} en ingresos` : ''].filter(Boolean).join(' y ');
    if (!lista.length) {
      ol.innerHTML = `<li class="vacio">${q ? 'Nada coincide con lo que buscas.' : filtrado ? 'No hay movimientos con estos filtros en este periodo.' : 'No hay movimientos en este periodo. Pulsa «Anotar» para añadir uno.'}</li>`;
      $('#masMovs').hidden = true; return;
    }
    // por días si se ve un mes; si no, por meses. Los de las pestañas antiguas no tenían día
    const clave = m => porDias ? (m.origen === 'migración' ? 'sin' : m.fecha) : m.fecha.slice(0, 7);
    if (porDias) lista.sort((a, b) => (a.origen === 'migración') - (b.origen === 'migración')); // estable: van al final
    const suma = {};
    lista.forEach(m => { const k = clave(m); suma[k] = suma[k] || { gas: 0, ing: 0 }; suma[k][m.tipo === 'ingreso' ? 'ing' : 'gas'] += Core.cents(m.importe); });
    let html = '', act = '';
    lista.slice(0, S.limite).forEach(m => {
      const k = clave(m);
      if (k !== act) {
        act = k;
        html += `<li class="sep"><span>${porDias ? (k === 'sin' ? 'Sin día (hoja antigua)' : nombreDia(k)) : nombreMesLargo(k)}</span><span class="num">${suma[k].gas ? Core.eurC(suma[k].gas) : ''}</span></li>`;
      }
      const ing = m.tipo === 'ingreso', cuando = porDias ? '' : m.origen === 'migración' ? '' : ', día ' + (+m.fecha.slice(8));
      const sub = m.error ? `<span class="mov-sub mal">No se ha guardado: ${esc(m.error)} Tócalo para corregirlo.</span>`
        : `<span class="mov-sub">${m.pend && S.sinRed ? icono('reloj') + 'Por subir. ' : ''}${esc(m.concepto ? m.categoria : 'Sin concepto')}${cuando}</span>`;
      html += `<li><button type="button" class="mov" data-id="${esc(m.id)}"><span class="mov-txt"><span class="mov-con">${esc(m.concepto || m.categoria)}</span>${sub}</span>` +
        `<span class="mov-imp num${ing ? ' ing' : ''}">${ing ? '+' : ''}${esc(Core.eur(m.importe))}</span></button></li>`;
    });
    ol.innerHTML = html;
    $('#masMovs').hidden = lista.length <= S.limite;
  }

  /* ---------------- informes: el cierre de un mes o los de todo el año ---------------- */
  const NOMBRE_INF = { secretario: 'Para el Secretario', ordinarios: 'Gastos ordinarios', mensual: 'Informe mensual completo', anual: 'Anual', meses: 'Por meses', catmeses: 'Categorías por meses', detalle: 'Todos los movimientos', presupuesto: 'Presupuesto' };
  const INF_ENVIAR = [['secretario', 'Totales del mes por categoría'], ['ordinarios', 'Uno a uno, para el director']];
  const INF_MES = [['mensual', 'Saldos, resumen y todos los movimientos'], ['detalle', 'La lista, con fecha y concepto']];
  const INF_ANIO = [
    ['secretario', 'Totales del año por categoría'],
    ['presupuesto', 'Lo previsto, lo real y la diferencia'],
    ['anual', 'Totales por categoría, con porcentajes'],
    ['meses', 'Ingresos, gastos y saldos de cada mes'],
    ['catmeses', 'Cada categoría, mes a mes'],
    ['detalle', 'La lista, con fecha y concepto']
  ];
  const docDe = (id, F, hasta) => Core.construirInforme(id, { cfg: S.data.cfg, cats: S.data.cats, movs: S.data.movs, F: F || Fper(), saldos: S.saldos, pres: S.pres, hasta, hoy: hoyIso() });
  function filaInf(id, desc, clase) {
    const doc = docDe(id);
    const motivo = id === 'presupuesto' ? 'Ponlo en Análisis, en la parte de Presupuesto' : doc.sinCategoria ? 'Falta la categoría «Ordinarios» en tu hoja' : id === 'ordinarios' ? 'No hay gastos ordinarios este mes' : 'No hay movimientos en este periodo';
    return `<button type="button" class="inf-fila" data-inf="${id}"${doc.vacio ? ' disabled' : ''}><span><b>${NOMBRE_INF[id]}</b><small${clase && !doc.vacio ? ` class="${clase}"` : ''}>${doc.vacio ? motivo : desc}</small></span>${doc.vacio ? '' : icono('sig')}</button>`;
  }

  // lo que se ha hecho en cada cierre (en este dispositivo): { 'YYYY-MM': { secretario: {f, c}, ordinarios: {f, c}, ok: [claves] } }
  const cierre = ym => Object.assign({ ok: [] }, (leer(LS.cierres) || {})[ym]);
  function ponerCierre(ym, cambio) { const t = leer(LS.cierres) || {}; t[ym] = Object.assign({ ok: [] }, t[ym], cambio); guardar(LS.cierres, t); }

  const CONSTANCIA_DESDE = '2026-12'; // primer mes en que la app apunta qué informes se han enviado

  /** cómo va el cierre de un mes */
  function estadoCierre(ym) {
    const movs = S.data.movs, c = cierre(ym), F = Fmes(ym), visto = x => c.ok.indexOf(x.clave) >= 0;
    // antes de fin de mes, solo lo que otros meses ya estaba a estas alturas
    const dia = hoyIso().slice(8), toca = x => ym !== hoyYm() || dia >= '28' || (x.ultimo.origen !== 'migración' && x.ultimo.fecha.slice(8) <= dia);
    const falta = cerrado(ym) ? [] : Core.faltan(movs, ym).filter(x => !visto(x) && toca(x)).slice(0, 5);
    const dobles = Core.iguales(movs, ym).filter(x => !visto(x));
    const subir = movs.filter(m => m.pend && m.fecha.slice(0, 7) === ym);
    const enviar = INF_ENVIAR.map(x => x[0]).filter(id => !docDe(id, F).vacio);
    const antiguo = cerrado(ym) && ym < CONSTANCIA_DESDE;
    const sinEnviar = antiguo ? [] : enviar.filter(id => !c[id]);
    return { c, falta, dobles, subir, sinEnviar, repaso: !falta.length && !dobles.length && !subir.length, saldo: cerrado(ym), envio: enviar.length > 0 && !sinEnviar.length };
  }
  /** el mes que toca cerrar: el actual desde el día 28 o el anterior hasta el día 12 */
  function mesPorCerrar() {
    const d = new Date().getDate(), ym = d >= 28 ? hoyYm() : d <= 12 ? Core.ymAnterior(hoyYm()) : null;
    return ym && S.data.movs.some(m => m.fecha.slice(0, 7) === ym) ? ym : null;
  }
  function pintarTocaCerrar() {
    const b = $('#tocaCerrar'), ym = mesPorCerrar(), e = ym && estadoCierre(ym);
    const viendo = modo(S.F) === 'mes' ? ymF() : ''; // solo al ver ese mes o el actual: no estorba al mirar otros
    b.hidden = !ym || (viendo !== ym && viendo !== hoyYm()) || (e.repaso && e.saldo && e.envio);
    if (b.hidden) return;
    const n = e.falta.length + e.dobles.length + e.subir.length, ne = e.sinEnviar.length;
    const queda = [n ? (n === 1 ? 'repasar una cosa' : `repasar ${n} cosas`) : '', e.saldo ? '' : 'anotar el saldo', ne ? (ne === 1 ? 'enviar un informe' : `enviar ${ne} informes`) : ''].filter(Boolean);
    const hechos = [e.repaso, e.saldo, e.envio].filter(Boolean).length;
    b.dataset.ym = ym;
    b.innerHTML = `<span class="medidor" style="--p:${hechos / 3 * 100}%" aria-hidden="true">${hechos}/3</span><span><b>Cierra ${nombreMes(ym)}</b><small>Te queda ${queda.length > 1 ? queda.slice(0, -1).join(', ') + ' y ' + queda[queda.length - 1] : queda[0]}</small></span>${icono('sig')}`;
  }
  function irACierre(ym) { setFiltro({ anio: +ym.slice(0, 4), mes: +ym.slice(5) }); irA('informes'); }

  function pintarInformes() {
    const m = modo(S.F);
    $(`#segInf input[value="${m}"]`).checked = true;
    $('#infMesCaja').hidden = m !== 'mes'; $('#infAnioCaja').hidden = m === 'mes';
    if (m !== 'mes') {
      $('#infAnio').innerHTML = INF_ANIO.map(([id, d]) => filaInf(id, d)).join('');
      $('#btnTodoXlsx').disabled = docDe('anual').vacio;
      return;
    }
    const ym = ymF(), e = estadoCierre(ym), t = Core.filtrar(S.data.movs, Fmes(ym));
    [['#paso1', e.repaso && t.length > 0], ['#paso2', e.saldo], ['#paso3', e.envio]].forEach(([id, ok], i) => {
      $(id).classList.toggle('hecho', ok); $(id + ' .paso-n').innerHTML = ok ? icono('ok') : i + 1;
    });
    pintarRepaso(e, t);
    pintarSaldos();
    $('#infEnviar').innerHTML = INF_ENVIAR.map(([id, d]) => {
      const c = e.c[id];
      return filaInf(id, c ? `${icono('ok')}${c.c ? 'Enviado' : 'Descargado'} el ${+c.f.slice(8, 10)} de ${Core.MESES[+c.f.slice(5, 7) - 1]}` : d, c ? 'ya' : '');
    }).join('');
    $('#cerradoNota').hidden = !e.saldo;
    $('#cerradoNota').innerHTML = e.saldo ? `<b>${Core.cap(nombreMes(ym))} está cerrado</b> con ${menos(Core.eurC(Core.saldoFin(S.saldos, ym)))}.` : '';
    $('#infMes').innerHTML = INF_MES.map(([id, d]) => filaInf(id, d)).join('');
  }
  function pintarRepaso(e, t) {
    const n = t.length, bot = (acc, k, txt) => `<button type="button" class="btn peq" data-rep="${acc}" data-k="${esc(k)}">${txt}</button>`;
    const fila = (tit, sub, botones) => `<div class="pendiente">${tit}<small>${sub}</small><div class="botones">${botones}</div></div>`;
    const html = e.falta.map(x => fila(`Aún no está <b>${esc(x.concepto)}</b>`, `El mes pasado: ${Core.eur(x.ultimo.importe)}${x.ultimo.origen === 'migración' ? '' : `, el día ${+x.ultimo.fecha.slice(8)}`}`, bot('anotar', x.clave, 'Anotar') + bot('vale', x.clave, 'Este mes no')))
      .concat(e.dobles.map(x => fila(`<b>${esc(x.b.concepto || x.b.categoria)}</b> está dos veces`, `${Core.eur(x.b.importe)}, el día ${+x.b.fecha.slice(8)}`, bot('ver', x.b.id, 'Ver el segundo') + bot('vale', x.clave, 'Son dos'))))
      .concat(e.subir.length ? [`<div class="pendiente">${e.subir.length === 1 ? 'Hay un movimiento' : `Hay ${e.subir.length} movimientos`} por subir a tu hoja<small>Suben solos en cuanto haya conexión.</small></div>`] : []);
    $('#repaso').innerHTML = html.join('') || `<p class="repaso-ok">${!n ? 'No hay movimientos este mes.' : `${n === 1 ? '1 movimiento' : n + ' movimientos'}. ${e.saldo ? 'Nada repetido.' : 'Nada repetido y no falta nada de lo habitual.'}`}</p>`;
  }
  function tocarRepaso(b) {
    const ym = ymF(), k = b.dataset.k, acc = b.dataset.rep;
    if (acc === 'vale') { ponerCierre(ym, { ok: cierre(ym).ok.concat(k) }); render(); }
    if (acc === 'ver') abrirMov(S.data.movs.find(m => m.id === k));
    if (acc === 'anotar') {
      const x = Core.faltan(S.data.movs, ym).find(y => y.clave === k); if (!x) return;
      abrirMov(null, Object.assign({}, x, { fecha: ym === hoyYm() ? hoyIso() : ultimoDia(ym) }));
    }
  }
  const ultimoDia = ym => `${ym}-${Core.pad2(new Date(+ym.slice(0, 4), +ym.slice(5), 0).getDate())}`;

  /** F y hasta: solo si no es el periodo que se está viendo */
  function abrirInforme(id, F, hasta) {
    F = F || Fper(); const doc = docDe(id, F, hasta);
    S.infSel = { id, F, doc, pdf: null };
    $('#tInf').textContent = NOMBRE_INF[id];
    $('#previa').innerHTML = docHtml(doc);
    const comp = puedeCompartir();
    $('#btnCompartir').hidden = !comp;
    $('#btnPdf').classList.toggle('primario', !comp);
    abrirHoja('#hojaInf'); $('#hojaInf .hoja-cuerpo').scrollTop = 0;
    S.infSel.pdf = pdfDe(doc); S.infSel.pdf.catch(() => { }); // se prepara ya, para que al enviar sea inmediato
  }
  const pdfListo = async () => { const s = S.infSel; try { return await s.pdf; } catch (e) { return (s.pdf = pdfDe(s.doc)); } };
  function anotarEnvio(compartido) {
    const { id, F } = S.infSel;
    if (F.mes === 'all' || !INF_ENVIAR.some(x => x[0] === id)) return;
    const ym = Core.ymDe(F.anio, F.mes), antes = cierre(ym)[id];
    if (compartido || !(antes && antes.c)) ponerCierre(ym, { [id]: { f: hoyIso(), c: compartido } });
    render();
  }

  /* ---------------- saldos anotados a mano ---------------- */
  const fmtSaldo = c => c === null ? '' : (c / 100).toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: false });
  /** texto -> céntimos; '' si está vacío; NaN si no se entiende. Admite negativos. */
  function leerSaldo(s) {
    s = String(s).replace(/[\s€]/g, '');
    if (!s) return '';
    const neg = /^[-−]/.test(s); if (neg) s = s.slice(1);
    if (s.indexOf(',') >= 0) s = s.replace(/\./g, '').replace(',', '.');
    if (!/^\d+(\.\d{1,2})?$/.test(s)) return NaN;
    return (neg ? -1 : 1) * Math.round(Number(s) * 100);
  }
  function ponerSaldo(ym, c) {
    if (c === '' || c === null) delete S.saldos[ym]; else S.saldos[ym] = c;
    guardar(LS.saldos, S.saldos);
    const pend = leer(LS.saldosPend) || {};
    pend[ym] = (c === '' || c === null) ? null : c;
    guardar(LS.saldosPend, pend);
    sincronizarSaldos();
  }
  function pintarSaldos() {
    const ym = ymF(), ant = Core.ymAnterior(ym);
    const [y, m] = ym.split('-').map(Number), sig = Core.ymDe(m === 12 ? y + 1 : y, m === 12 ? 1 : m + 1);
    const ini = Core.saldoIni(S.saldos, ym), fin = Core.saldoFin(S.saldos, ym);
    if (document.activeElement !== $('#sIni')) $('#sIni').value = fmtSaldo(ini);
    if (document.activeElement !== $('#sFin')) $('#sFin').value = fmtSaldo(fin);
    $('#sIniAyuda').textContent = `El de cierre de ${nombreMes(ant)}`;
    $('#sFinAyuda').textContent = `Será el de inicio de ${nombreMes(sig)}`;
    const sug = Core.saldoSugerido(S.data.movs, S.saldos, ym);
    const p = $('#sSugerido');
    if (fin !== null) p.hidden = true; // ya lo has anotado tú: manda tu cifra
    else if (sug === null) { p.hidden = false; p.innerHTML = 'Anota el saldo al empezar y te sugiero el del final.'; }
    else {
      p.hidden = false;
      p.innerHTML = `<span>Sugerido: <b class="num">${esc(menos(Core.eurC(sug)))}</b><small>Inicio, más ingresos, menos gastos</small></span><button type="button" class="btn peq" id="sUsar">Usar</button>`;
      p.dataset.valor = sug;
    }
  }
  function cambiarSaldo(input, ym) {
    const c = leerSaldo(input.value);
    if (Number.isNaN(c)) { $('#sError').textContent = 'Escribe un importe como 1234,56 (o déjalo vacío).'; return; }
    $('#sError').textContent = '';
    ponerSaldo(ym, c);
    render();
  }

  function docHtml(doc) {
    const meta = doc.meta.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(Core.textoCelda(v))}</dd></div>`).join('');
    const secs = doc.secciones.map(sec => {
      const cab = sec.sinCabecera ? '' : `<thead><tr>${sec.cols.map(c => `<th class="${c.num ? 'num' : ''}">${esc(c.h)}</th>`).join('')}</tr></thead>`;
      const filas = sec.filas.map(f => `<tr class="${f.k || ''}">${f.c.map((c, j) => `<td class="${(sec.cols[j] || {}).num || (c && typeof c === 'object') ? 'num' : ''}">${esc(Core.textoCelda(c, sec))}</td>`).join('')}</tr>`).join('');
      return `<div class="p-sec ${sec.sinCabecera && sec.cols.length <= 3 ? 'estrecha' : ''}">${sec.titulo ? `<h4 class="tono-${sec.tono}">${esc(sec.titulo)}</h4>` : ''}<div class="desliza"><table class="tabla">${cab}<tbody>${filas}</tbody></table></div></div>`;
    }).join('');
    const notas = (doc.notas || []).map(n => `<p class="nota">${esc(n)}</p>`).join('');
    return `<h3>${esc(doc.titulo)}</h3><dl class="p-meta">${meta}</dl>${secs}${notas}`;
  }

  let pdfLibP = null;
  function cargarPdfLib() {
    if (window.PDFLib) return Promise.resolve(window.PDFLib);
    return pdfLibP || (pdfLibP = new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = 'vendor/pdf-lib.min.js';
      s.onload = () => res(window.PDFLib);
      s.onerror = () => { pdfLibP = null; rej(new Error('No se pudo cargar el generador de PDF. Revisa la conexión.')); };
      document.head.appendChild(s);
    }));
  }
  async function pdfDe(doc) { return PDFW.crearPdf(doc, Core.textoCelda, await cargarPdfLib()); }

  function descargar(bytes, nombre, tipo) {
    const url = URL.createObjectURL(new Blob([bytes], { type: tipo }));
    const a = document.createElement('a');
    a.href = url; a.download = nombre; document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 5000);
  }
  const MIME_PDF = 'application/pdf', MIME_XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  function puedeCompartir() {
    try { return !!(navigator.canShare && navigator.canShare({ files: [new File(['x'], 'x.pdf', { type: MIME_PDF })] })); } catch (e) { return false; }
  }

  async function conBoton(btn, fn) {
    const txt = btn.textContent; btn.disabled = true; btn.textContent = 'Preparando…';
    try { await fn(); } catch (e) { if (e && e.name !== 'AbortError') aviso(e.message || String(e), { error: true }); }
    finally { btn.disabled = false; btn.textContent = txt; }
  }

  /* ---------------- ajustes ---------------- */
  function pintarAjustes() {
    const { cfg, cats, movs } = S.data;
    const fila = (k, v) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`;
    const nSaldos = Object.keys(S.saldos).length, n = pendientes();
    $('#ajustesDatos').innerHTML = fila('Nombre', cfg.nombre || '—') +
      fila('Categorías', `${cats.filter(c => c.tipo === 'gasto').length} de gasto y ${cats.filter(c => c.tipo === 'ingreso').length} de ingreso`) +
      fila('Movimientos', movs.length + (n ? ` (${n} por subir)` : '')) +
      fila('Meses cerrados', nSaldos ? `${nSaldos} ${S.saldosHoja ? '(en tu hoja, pestaña Saldos)' : '(guardados en este dispositivo)'}` : 'Ninguno') +
      fila('Presupuestos', Object.keys(S.pres).length ? `${Object.keys(S.pres).sort().join(', ')} ${S.presHoja ? '(en tu hoja, pestaña Presupuesto)' : '(guardados en este dispositivo)'}` : 'Ninguno') +
      fila('Actualizado', S.sync ? S.sync.toLocaleString('es-ES', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }) : '—');
    $('#ajSesion').textContent = S.recordar
      ? 'Este dispositivo recuerda tu sesión: entras directamente al abrir la app.'
      : 'Este dispositivo te pide la contraseña cada vez que abres la app.';
  }
  async function salir() {
    const b = $('#btnSalir');
    if (pendientes() && !b.dataset.confirmar) {
      b.disabled = true;
      try { await enSerie(subirCola); } catch (e) { S.sinRed = true; }
      b.disabled = false; render();
      if (pendientes()) {
        $('#ajError').textContent = `Tienes ${pendientes()} sin subir a tu hoja. Si sales ahora se quedan en este dispositivo y subirán cuando vuelvas a entrar.`;
        b.dataset.confirmar = '1'; b.textContent = 'Salir de todas formas';
        return;
      }
    }
    b.dataset.confirmar = ''; b.textContent = 'Cerrar sesión'; $('#ajError').textContent = '';
    cerrarSesion();
    S.acceso = S.acceso || await Acceso.cargar();
    mostrarPuerta(S.acceso ? 'entrada' : 'preparar');
  }

  /* ---------------- anotar ---------------- */
  const M = { todas: false, elegida: false }; // ¿todas las categorías a la vista? · ¿la categoría la has elegido tú?
  const tipoMov = () => $('#formMov').tipo.value;
  const catMov = () => { const r = $('#mCats input:checked'); return r ? r.value : ''; };

  /** mov: el que se edita · datos: con qué empezar uno nuevo {tipo, concepto, categoria, importe, fecha} */
  function abrirMov(mov, datos) {
    const d = mov || Object.assign({ tipo: 'gasto' }, datos);
    S.editando = mov || null;
    $('#tMov').textContent = mov ? 'Editar' : 'Anotar';
    $(`#formMov input[name="tipo"][value="${d.tipo}"]`).checked = true;
    $('#mImporte').value = d.importe ? String(d.importe).replace('.', ',') : '';
    $('#mConcepto').value = d.concepto || '';
    M.todas = false; M.elegida = !!mov;
    pintarCats(d.categoria || '');
    ponerFecha(d.fecha || hoyIso());
    $('#mHab').hidden = !!mov; pintarHabituales();
    $('#mBorrar').hidden = !mov; $('#mBorrar').dataset.confirmar = ''; $('#mBorrar').textContent = 'Eliminar';
    $('#mOtro').hidden = !!mov;
    $('#mError').textContent = mov && mov.error ? mov.error : '';
    $('#mAviso').hidden = !(mov && mov.origen === 'migración');
    $('#mAviso').textContent = 'Viene de las pestañas antiguas y no tenía día: por eso figura el día 1.';
    abrirHoja('#hojaMov');
    $('#hojaMov .hoja-cuerpo').scrollTop = 0;
    if (!mov) $('#mImporte').focus();
  }

  /** categorías como botones: primero las que más usas */
  function pintarCats(elegida) {
    const tipo = tipoMov(), desde = hoyIso(new Date(Date.now() - 120 * 864e5)), uso = {};
    S.data.movs.forEach(m => { if (m.tipo === tipo && m.fecha >= desde) uso[m.categoria] = (uso[m.categoria] || 0) + 1; });
    const todas = Core.catsDe(S.data.cats, tipo).map((n, i) => ({ n, i })).sort((a, b) => (uso[b.n] || 0) - (uso[a.n] || 0) || a.i - b.i).map(x => x.n);
    let ver = todas;
    if (!M.todas && todas.length > 7) { ver = todas.slice(0, 5); if (elegida && todas.indexOf(elegida) >= 5) ver = ver.concat(elegida); }
    $('#mCats').innerHTML = ver.map(n => `<label><input type="radio" name="cat" value="${esc(n)}"${n === elegida ? ' checked' : ''}><span>${esc(n)}</span></label>`).join('') +
      (ver.length < todas.length ? '<button type="button" class="mas" id="mMas">Más categorías</button>' : '');
  }

  function ponerFecha(iso) {
    const ayer = new Date(); ayer.setDate(ayer.getDate() - 1);
    const v = iso === hoyIso() ? 'hoy' : iso === hoyIso(ayer) ? 'ayer' : 'otra';
    $('#mFecha').value = iso;
    $(`#mFechas input[value="${v}"]`).checked = true;
    $('#mFecha').hidden = v !== 'otra';
  }
  function elegirFecha(v) {
    const ayer = new Date(); ayer.setDate(ayer.getDate() - 1);
    if (v === 'hoy') $('#mFecha').value = hoyIso();
    if (v === 'ayer') $('#mFecha').value = hoyIso(ayer);
    $('#mFecha').hidden = v !== 'otra';
    if (v === 'otra') { $('#mFecha').focus(); try { $('#mFecha').showPicker(); } catch (e) { /* se abre al tocarlo */ } }
  }

  /** atajos: sin escribir, lo que usas estos días; al escribir el concepto, lo que coincide */
  function pintarHabituales() {
    const txt = $('#mConcepto').value.trim(), r = txt ? Core.raiz(txt) : '';
    let xs = Core.habituales(S.data.movs, tipoMov(), hoyIso(), txt);
    const validas = new Set(Core.catsDe(S.data.cats, tipoMov()));
    xs = xs.filter(x => validas.has(x.categoria));
    S.habs = xs;
    $('#mHab').innerHTML = xs.map((x, i) => `<button type="button" class="hab${r && x.clave === tipoMov() + '|' + r ? ' on' : ''}" data-hab="${i}"><b>${esc(x.concepto)}</b><small>${x.importe ? `${Core.eur(x.importe)}, ` : ''}${esc(x.categoria)}</small></button>`).join('');
  }
  function usarHabitual(x) {
    $('#mConcepto').value = x.concepto;
    if (x.importe && !$('#mImporte').value.trim()) $('#mImporte').value = String(x.importe).replace('.', ',');
    M.elegida = false; pintarCats(x.categoria);
    $('#mError').textContent = '';
    $$('#mHab .hab').forEach(b => b.classList.toggle('on', S.habs[+b.dataset.hab] === x));
    if (!$('#mImporte').value.trim()) $('#mImporte').focus(); else if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
  }
  function alEscribirConcepto() {
    pintarHabituales();
    if (M.elegida) return;
    const k = tipoMov() + '|' + Core.raiz($('#mConcepto').value), x = $('#mConcepto').value.trim() && S.habs.find(y => y.clave === k);
    if (x && x.categoria !== catMov()) pintarCats(x.categoria); // ya lo habías anotado antes: misma categoría
  }

  function leerImporte(s) {
    s = String(s).replace(/[\s€]/g, '');
    if (s.indexOf(',') >= 0) s = s.replace(/\./g, '').replace(',', '.');
    return /^\d*(\.\d{1,2})?$/.test(s) && s ? Number(s) : NaN;
  }

  async function guardarMov(e) {
    e.preventDefault();
    const otro = e.submitter && e.submitter.dataset.otro === '1';
    const mov = { tipo: tipoMov(), categoria: catMov(), concepto: $('#mConcepto').value.trim(), importe: leerImporte($('#mImporte').value), fecha: $('#mFecha').value };
    const falta = !(mov.importe > 0) ? ['Escribe un importe mayor que 0, por ejemplo 12,50.', '#mImporte'] :
      !mov.categoria ? ['Elige una categoría.', ''] : !/^\d{4}-\d{2}-\d{2}$/.test(mov.fecha) ? ['Elige una fecha.', '#mFecha'] : null;
    if (falta) { $('#mError').textContent = falta[0]; if (falta[1]) $(falta[1]).focus(); return; }
    $('#mError').textContent = '';

    if (S.editando) { editarMov(mov); return; }
    const tmp = 'nuevo-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
    guardarCola(leerCola().concat({ tmp, mov, env: null, antes: [], id: '', anulado: false, error: '' }));
    mezclar();
    if (S.perAuto) ajustarPeriodo(); // el primer gasto de un mes nuevo te lleva a ese mes
    render();
    aviso(`${mov.tipo === 'gasto' ? 'Gasto' : 'Ingreso'} guardado: ${Core.eur(mov.importe)}`, { boton: 'Deshacer', fn: () => deshacer(tmp) });
    if (otro) {
      $('#mImporte').value = ''; $('#mConcepto').value = '';
      M.elegida = false; pintarCats(mov.categoria); pintarHabituales();
      $('#hojaMov .hoja-cuerpo').scrollTop = 0; $('#mImporte').focus();
    } else cerrarHojas();
    empujarCola();
  }

  /** anula algo recién anotado, haya subido ya o no */
  async function deshacer(tmp) {
    if (deCola(tmp)) { cambiarCola(tmp, { anulado: true, error: '' }); mezclar(); render(); aviso('Deshecho'); empujarCola(); return; }
    const id = S.alias[tmp]; if (!id) return;
    try { await enSerie(async () => { await borrarEnHoja(id); mezclar(); guardarDatos(); }); render(); aviso('Deshecho'); }
    catch (e) { aviso(e.message, { error: true }); }
  }

  async function editarMov(mov) {
    const ed = S.editando;
    if (ed.pend && deCola(ed.id)) { // aún no ha subido (o está subiendo): se cambia aquí y la cola se encarga
      cambiarCola(ed.id, { mov, error: '' }); mezclar(); render(); cerrarHojas(); aviso('Cambios guardados'); empujarCola(); return;
    }
    const id = S.alias[ed.id] || ed.id, b = $('#mGuardar'), botones = $$('#formMov .hoja-pie .btn');
    botones.forEach(x => { x.disabled = true; }); b.textContent = 'Guardando…';
    try {
      await enSerie(async () => { const j = await api('update', { id, mov }); S.hoja = S.hoja.map(m => m.id === id ? j.mov : m); mezclar(); guardarDatos(); });
      render(); cerrarHojas(); aviso('Cambios guardados');
    } catch (e) {
      if (e.code === 'AUTH') claveCaducada(); else $('#mError').textContent = e.message;
    } finally { botones.forEach(x => { x.disabled = false; }); b.textContent = 'Guardar'; }
  }

  async function borrarMov() {
    const b = $('#mBorrar'), ed = S.editando;
    if (!b.dataset.confirmar) {
      b.dataset.confirmar = '1'; b.textContent = '¿Seguro? Eliminar';
      setTimeout(() => { b.dataset.confirmar = ''; b.textContent = 'Eliminar'; }, 4000);
      return;
    }
    if (ed.pend && deCola(ed.id)) { cambiarCola(ed.id, { anulado: true, error: '' }); mezclar(); render(); cerrarHojas(); aviso('Movimiento eliminado'); empujarCola(); return; }
    b.disabled = true;
    try {
      await enSerie(async () => { await borrarEnHoja(S.alias[ed.id] || ed.id); mezclar(); guardarDatos(); });
      render(); cerrarHojas(); aviso('Movimiento eliminado');
    } catch (e) { if (e.code === 'AUTH') claveCaducada(); else $('#mError').textContent = e.message; }
    finally { b.disabled = false; }
  }

  /* ---------------- hojas, avisos, navegación ----------------
     El botón «atrás» del móvil cierra la hoja abierta o vuelve al Resumen, en vez de cerrar la app. */
  let foco = null, saltar = 0;
  const hojaAbierta = () => $$('.hoja-fondo').some(h => !h.hidden);
  function abrirHoja(sel) {
    if (!hojaAbierta()) { foco = document.activeElement; history.pushState({ mc: 'hoja' }, ''); }
    $$('.hoja-fondo').forEach(h => { h.hidden = !h.matches(sel); });
    document.body.classList.add('con-hoja'); $('#app').inert = true;
  }
  function ocultarHojas() {
    $$('.hoja-fondo').forEach(h => { h.hidden = true; });
    document.body.classList.remove('con-hoja'); $('#app').inert = false;
    if (foco && foco.focus && document.contains(foco)) foco.focus({ preventScroll: true });
    foco = null;
    if (S.versionNueva) location.reload();
  }
  function cerrarHojas() {
    if (!hojaAbierta()) return;
    ocultarHojas();
    if (history.state && history.state.mc === 'hoja') { saltar++; history.back(); }
  }

  function irA(v, atras) {
    const antes = S.vista;
    if (hojaAbierta()) { // de una hoja a otra sección: la entrada del historial de la hoja pasa a ser la de la sección
      foco = null; ocultarHojas();
      if (antes === 'resumen' && v !== 'resumen') history.replaceState({ mc: 'vista' }, ''); else { saltar++; history.back(); }
    } else if (!atras && antes !== v) {
      if (antes === 'resumen') history.pushState({ mc: 'vista' }, '');
      else if (v === 'resumen' && history.state && history.state.mc === 'vista') { saltar++; history.back(); }
    }
    if (antes === 'movs' && v !== 'movs') { $('#buscar').value = ''; Object.assign(S.F, { tipo: 'all', cats: [] }); } // los filtros no se quedan puestos a escondidas
    S.vista = v; S.limite = 150;
    $$('.vista').forEach(s => { s.hidden = s.id !== 'v-' + v; });
    $$('.pestanas [data-v]').forEach(b => { if (b.dataset.v === v) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
    render();
    window.scrollTo(0, 0);
  }
  window.addEventListener('popstate', () => {
    if (saltar > 0) { saltar--; return; }
    if (hojaAbierta()) ocultarHojas();
    else if (S.vista !== 'resumen') irA('resumen', true);
  });

  let tAviso;
  /** o = { error, boton, fn } */
  function aviso(txt, o) {
    o = o || {};
    const a = $('#aviso'), b = $('#avBoton');
    $('#avTexto').textContent = txt; a.classList.toggle('error', !!o.error);
    b.hidden = !o.boton; b.textContent = o.boton || ''; b.onclick = o.fn ? () => { a.hidden = true; o.fn(); } : null;
    a.hidden = false;
    clearTimeout(tAviso); tAviso = setTimeout(() => { a.hidden = true; }, o.error ? 6000 : o.boton ? 5000 : 2500);
  }

  const An = window.Analisis.crear({ S, esc, icono, euros, menos, nombreMes, nombreMesLargo, hoyIso, ultimoMes, abrirHoja, cerrarHojas, abrirMov, aviso, guardarPresupuesto,
    informePresupuesto: (anio, hasta) => abrirInforme('presupuesto', { anio, mes: 'all', tipo: 'all', cats: [] }, hasta) });

  function enlazar() {
    An.enlazar();
    $('#formEntrada').addEventListener('submit', entrar);
    $('#formPreparar').addEventListener('submit', preparar);
    $('#formClave').addEventListener('submit', cambiarClave);
    $('#irPreparar').addEventListener('click', () => mostrarPuerta('preparar'));
    $('#irEntrada').addEventListener('click', () => mostrarPuerta('entrada'));
    $$('[data-ver]').forEach(b => b.addEventListener('click', () => {
      const i = document.getElementById(b.dataset.ver);
      const ver = i.type === 'password';
      i.type = ver ? 'text' : 'password';
      b.textContent = ver ? 'Ocultar' : 'Ver';
      i.focus();
    }));
    document.addEventListener('click', async e => {
      if (!e.target.closest('[data-accion="instalar"]')) return;
      if (await Acceso.instalar()) aviso('Instalada. Ya la tienes en tu pantalla de inicio.');
    });
    $('#btnCambiarClave').addEventListener('click', () => { $('#ccError').textContent = ''; abrirHoja('#hojaClave'); setTimeout(() => $('#ccClave1').focus(), 60); });
    $('#btnBajarOtra').addEventListener('click', () => { if (S.accesoNuevo) descargarAcceso(S.accesoNuevo); });
    $('#btnSalir').addEventListener('click', salir);
    $('#btnRecargar').addEventListener('click', async () => { if (await sincronizar(false)) aviso('Datos actualizados'); });
    $('#btnAjustes').addEventListener('click', () => irA(S.vista === 'ajustes' ? 'resumen' : 'ajustes'));
    $('#estado').addEventListener('click', () => { if (leerCola().some(x => x.error && !x.anulado)) { S.perAuto = false; Object.assign(S.F, { anio: 'all', mes: 'all' }); irA('movs'); } else sincronizar(false); });

    // periodo
    $('#pAnt').addEventListener('click', () => moverPeriodo(-1));
    $('#pSig').addEventListener('click', () => moverPeriodo(1));
    $('#pTexto').addEventListener('click', abrirPeriodo);
    $('#hpAnt').addEventListener('click', () => { S.pAnio--; pintarHojaPeriodo(); });
    $('#hpSig').addEventListener('click', () => { S.pAnio++; pintarHojaPeriodo(); });
    $('#hpMeses').addEventListener('click', e => { const b = e.target.closest('[data-mes]'); if (!b) return; setFiltro({ anio: S.pAnio, mes: +b.dataset.mes }); cerrarHojas(); });
    $('#hpTodoAnio').addEventListener('click', () => { setFiltro({ anio: S.pAnio, mes: 'all' }); cerrarHojas(); });
    $('#hpTodo').addEventListener('click', () => { setFiltro({ anio: 'all', mes: 'all' }); cerrarHojas(); });

    // filtros de Movimientos
    $('#btnFiltrar').addEventListener('click', abrirFiltro);
    $$('#hojaFiltro input[name="ftipo"]').forEach(r => r.addEventListener('change', () => { setFiltro({ tipo: r.value }); pintarHojaFiltro(); }));
    $('#listaCats').addEventListener('change', () => { setFiltro({ cats: $$('#listaCats input:checked').map(i => i.value) }); $('#fVer').textContent = `Ver ${listaMovs().length} movimientos`; });
    $('#fQuitar').addEventListener('click', () => { setFiltro({ tipo: 'all', cats: [] }); pintarHojaFiltro(); });
    $('#chips').addEventListener('click', e => {
      const b = e.target.closest('[data-quitar]'); if (!b) return;
      const q = b.dataset.quitar;
      if (q === 'todo') setFiltro({ tipo: 'all', cats: [] });
      else if (q === 'tipo') setFiltro({ tipo: 'all' });
      else setFiltro({ cats: S.F.cats.filter(k => k !== q) });
    });

    // resumen
    $$('input[name="rtipo"]').forEach(r => r.addEventListener('change', () => { S.rtipo = r.value; render(); }));
    $('#gCat').addEventListener('click', e => { const b = e.target.closest('[data-cat]'); if (b) abrirCategoria(b.dataset.cat); });
    $('#hcVer').addEventListener('click', verCategoria);
    $('#tocaCerrar').addEventListener('click', () => irACierre($('#tocaCerrar').dataset.ym));

    // informes
    $$('#segInf input').forEach(r => r.addEventListener('change', () => {
      if (r.value === 'anio') setFiltro({ mes: 'all' });
      else { const ms = mesesConDatos().filter(k => +k.slice(0, 4) === S.F.anio && k <= hoyYm()); setFiltro({ mes: ms.length ? +ms[ms.length - 1].slice(5) : 1 }); }
    }));
    $('#repaso').addEventListener('click', e => { const b = e.target.closest('[data-rep]'); if (b) tocarRepaso(b); });
    $('#sIni').addEventListener('change', e => cambiarSaldo(e.target, Core.ymAnterior(ymF())));
    $('#sFin').addEventListener('change', e => cambiarSaldo(e.target, ymF()));
    ['#sIni', '#sFin'].forEach(id => $(id).addEventListener('keydown', e => { if (e.key === 'Enter') e.target.blur(); }));
    $('#sSugerido').addEventListener('click', e => { if (e.target.closest('#sUsar')) { ponerSaldo(ymF(), +$('#sSugerido').dataset.valor); render(); } });
    ['#infEnviar', '#infMes', '#infAnio'].forEach(id => $(id).addEventListener('click', e => { const b = e.target.closest('.inf-fila'); if (b) abrirInforme(b.dataset.inf); }));
    $('#btnPdf').addEventListener('click', e => conBoton(e.currentTarget, async () => {
      descargar(await pdfListo(), S.infSel.doc.archivo + '.pdf', MIME_PDF); anotarEnvio(false);
    }));
    $('#btnXlsx').addEventListener('click', e => conBoton(e.currentTarget, async () => {
      descargar(XLSXW.crearXlsx([S.infSel.doc], Core.textoCelda), S.infSel.doc.archivo + '.xlsx', MIME_XLSX); anotarEnvio(false);
    }));
    $('#btnCompartir').addEventListener('click', e => conBoton(e.currentTarget, async () => {
      const doc = S.infSel.doc, file = new File([await pdfListo()], doc.archivo + '.pdf', { type: MIME_PDF });
      await navigator.share({ files: [file], title: doc.titulo });
      anotarEnvio(true); cerrarHojas();
    }));
    $('#btnTodoXlsx').addEventListener('click', e => conBoton(e.currentTarget, async () => {
      const docs = INF_ANIO.map(([id]) => docDe(id)).filter(d => !d.vacio);
      if (!docs.length) throw new Error('No hay movimientos en este año.');
      descargar(XLSXW.crearXlsx(docs, Core.textoCelda), `Informes_${S.F.anio}.xlsx`, MIME_XLSX);
    }));

    $$('.pestanas [data-v]').forEach(b => b.addEventListener('click', () => { if (S.vista === b.dataset.v) window.scrollTo({ top: 0, behavior: 'smooth' }); else irA(b.dataset.v); }));
    $('#btnAnotar').addEventListener('click', () => { if (S.data) abrirMov(null); });
    $('#lista').addEventListener('click', e => {
      const b = e.target.closest('.mov'); if (!b) return;
      abrirMov(S.data.movs.find(m => m.id === b.dataset.id));
    });
    $('#masMovs').addEventListener('click', () => { S.limite += 150; pintarLista(); });
    let tBus; $('#buscar').addEventListener('input', () => { clearTimeout(tBus); tBus = setTimeout(pintarLista, 150); });

    $('#formMov').addEventListener('submit', guardarMov);
    $$('#formMov input[name="tipo"]').forEach(r => r.addEventListener('change', () => { M.todas = false; M.elegida = false; pintarCats(''); pintarHabituales(); }));
    $('#mImporte').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); $('#mConcepto').focus(); } });
    $('#mConcepto').addEventListener('input', alEscribirConcepto);
    $('#mConcepto').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); } });
    $('#mHab').addEventListener('click', e => { const b = e.target.closest('[data-hab]'); if (b) usarHabitual(S.habs[+b.dataset.hab]); });
    $('#mCats').addEventListener('click', e => { if (e.target.closest('#mMas')) { M.todas = true; pintarCats(catMov()); } });
    $('#mCats').addEventListener('change', () => { M.elegida = true; $('#mError').textContent = ''; });
    $$('#mFechas input[type="radio"]').forEach(r => r.addEventListener('change', () => elegirFecha(r.value)));
    $('#mBorrar').addEventListener('click', borrarMov);
    $$('[data-cerrar]').forEach(b => b.addEventListener('click', cerrarHojas));
    $$('.hoja-fondo').forEach(h => h.addEventListener('click', e => { if (e.target === h) cerrarHojas(); }));
    document.addEventListener('keydown', e => { if (e.key === 'Escape') cerrarHojas(); });

    let tRes;
    window.addEventListener('resize', () => { clearTimeout(tRes); tRes = setTimeout(() => { if (S.data && !hojaAbierta() && (S.vista === 'resumen' || S.vista === 'analisis')) render(); }, 150); });
    document.addEventListener('visibilitychange', () => { // al volver a la app
      if (document.visibilityState !== 'visible' || !S.cx) return;
      if (S.data) { ajustarPeriodo(); render(); }
      if (S.sync && Date.now() - S.sync > 5 * 60 * 1000) sincronizar(true); else empujarCola();
      if (S.sw) S.sw.update().catch(() => { });
    });
    window.addEventListener('online', () => { if (S.cx) sincronizar(true); });
  }

  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    const habia = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(r => { S.sw = r; }).catch(() => { });
    navigator.serviceWorker.addEventListener('controllerchange', () => { // versión nueva lista: se estrena sola, sin cortar lo que estés escribiendo
      if (!habia) return;
      if (hojaAbierta()) S.versionNueva = true; else location.reload();
    });
  }
  iniciar();
})();
