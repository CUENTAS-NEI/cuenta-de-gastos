/* Mis Cuentas — presupuesto anual, dentro de «Análisis».
   Se pone una cifra al año por categoría. A cada mes le toca la doceava parte, y lo que se lleva
   gastado (o ingresado) se compara con lo que toca hasta el mes elegido. */
(function (g) {
  'use strict';
  const { Core, Charts } = g;
  const $ = s => document.querySelector(s);
  const $$ = s => [...document.querySelectorAll(s)];

  /** texto -> céntimos; null si está vacío; NaN si no se entiende. «1.200» son mil doscientos. */
  function leerEuros(s) {
    s = String(s).replace(/[\s€]/g, '');
    if (!s) return null;
    if (s.indexOf(',') >= 0 || /^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '').replace(',', '.');
    return /^\d+(\.\d{1,2})?$/.test(s) ? Math.round(Number(s) * 100) : NaN;
  }

  /** d = { S, esc, icono, euros, nombreMes, hoyIso, ultimoMes, abrirHoja, cerrarHojas, aviso, verMovimientos, guardarPresupuesto, informePresupuesto } */
  function crear(d) {
    const { S, esc, icono, euros, nombreMes } = d;
    const P = { anio: null, mes: null, tipo: 'gasto', solo: false, cat: null, borrador: null };
    const hoyA = () => +d.hoyIso().slice(0, 4), hoyM = () => +d.hoyIso().slice(5, 7);
    const del = a => S.pres[a] || null;
    const mesN = m => Core.MESES[m - 1];
    const primerAnio = () => { const a = Core.aniosConDatos(S.data.movs); return a.length ? Math.min(a[0], hoyA()) : hoyA(); };
    const palabra = () => P.tipo === 'gasto' ? 'Gastado' : 'Ingresado';

    function anioInicial() {
      const a = hoyA();
      if (del(a)) return a;
      if (del(a + 1)) return a + 1;
      return hoyM() >= 11 ? a + 1 : a; // a final de año se prepara el siguiente
    }
    /** último mes que se puede mirar de un año: 12 si ya pasó, el actual si está en curso, 0 si no ha empezado */
    const tope = a => a < hoyA() ? 12 : a === hoyA() ? hoyM() : 0;

    function pintar() {
      if (!P.anio) P.anio = anioInicial();
      const max = tope(P.anio);
      if (!P.mes || P.mes > max) P.mes = max;
      const pres = del(P.anio), hay = pres && Object.keys(pres).length;
      $('#prAnio').textContent = P.anio;
      $('#prAnt').disabled = P.anio <= primerAnio(); $('#prSig').disabled = P.anio > hoyA();
      $('#prVacio').hidden = !!hay; $('#prCuerpo').hidden = !hay; $('#prCifras').hidden = !hay;
      if (!hay) {
        $('#prVacioT').textContent = `Aún no hay presupuesto para ${P.anio}`;
        $('#prCopiar').hidden = !del(P.anio - 1); $('#prCopiar').textContent = `Partir del de ${P.anio - 1}`;
        return;
      }
      $(`#prTipo input[value="${P.tipo}"]`).checked = true;
      $('#prVista').className = P.tipo + '-pr'; $('#hojaPres').className = 'hoja-fondo ' + P.tipo + '-pr';
      const r = Core.seguirPresupuesto(S.data.movs, pres, P.anio, P.mes, P.tipo);
      pintarPortada(r); pintarCategorias(r); pintarMeses(r);
      $('#prGuardado').hidden = S.presHoja; // mientras el script de la hoja no lo admita, vive en el dispositivo
    }

    function pintarPortada(r) {
      const empezado = P.mes > 0, hasta = empezado ? mesN(P.mes) : '';
      $('#prEt').textContent = empezado ? `${palabra()} ${r.desde === P.mes ? 'en ' + hasta : `de ${mesN(r.desde)} a ${hasta}`}` : `${P.tipo === 'gasto' ? 'Gastos previstos' : 'Ingresos previstos'} para ${P.anio}`;
      $('#prNum').textContent = Core.eurC(empezado ? r.total.real : r.total.anual);
      $('#prBarra').hidden = !empezado || !r.total.techo;
      if (!empezado) { $('#prFrase').innerHTML = `Son <b>${Core.eurC(Math.round(r.total.anual / 12))}</b> cada mes. El seguimiento empieza en enero.`; return; }
      if (!r.total.techo) { $('#prFrase').textContent = `No has previsto ${P.tipo === 'gasto' ? 'gastos' : 'ingresos'} para ${P.anio}.`; return; }
      const base = Math.max(r.total.techo, r.total.real); // si se ha pasado del año, la barra entera es lo real
      $('#prBarra').innerHTML = `<i style="width:${(r.total.real / base * 100).toFixed(2)}%;background:var(--c-${P.tipo})"></i><b style="left:${(r.total.toca / base * 100).toFixed(2)}%"></b>`;
      $('#prFrase').innerHTML = `Tocan <b>${Core.eurC(r.total.toca)}</b>${r.total.dif ? `: vas <b>${Core.eurC(Math.abs(r.total.dif))}</b> por ${r.total.dif > 0 ? 'encima' : 'debajo'}` : ': vas justo'}.${r.meses < r.mesesPeriodo ? ` ${r.desde > 1 ? `De ${mesN(r.desde)} a diciembre` : 'Para todo el año'} hay previstos ${Core.eurC(r.total.techo)}.` : ''}${P.anio === hoyA() && P.mes === hoyM() ? ` ${Core.cap(hasta)} aún no ha terminado.` : ''}`;
    }

    function pintarCategorias(r) {
      const empezado = P.mes > 0, max = tope(P.anio);
      $('#prMandos').hidden = !empezado;
      $('#prMes').innerHTML = Array.from({ length: Math.max(0, max - r.desde + 1) }, (_, i) => max - i).map(m => `<option value="${m}"${m === P.mes ? ' selected' : ''}>${Core.cap(mesN(m))}</option>`).join('');
      $('#prSolo').checked = P.solo;
      const con = r.filas.filter(f => f.anual !== null), sin = r.filas.filter(f => f.anual === null && f.real);
      const v = f => P.solo ? { real: f.realMes, toca: f.tocaMes, techo: f.tocaMes } : { real: f.real, toca: f.toca, techo: f.techo };
      const fuera = con.filter(f => v(f).real - v(f).toca >= 50).sort((a, b) => (v(b).real - v(b).toca) - (v(a).real - v(a).toca));
      $('#prResumen').hidden = !empezado;
      $('#prResumen').innerHTML = !fuera.length ? `Ninguna categoría va por encima de lo que toca${P.solo ? ' en ' + mesN(P.mes) : ''}.`
        : `${fuera.length === 1 ? 'Va por encima' : `Van por encima ${fuera.length}`}: ${fuera.slice(0, 3).map(f => `<b>${esc(f.nombre)}</b> (${euros(v(f).real - v(f).toca)})`).join(', ')}${fuera.length > 3 ? ' y ' + (fuera.length - 3) + ' más' : ''}.`;
      $('#prParte').hidden = !empezado || P.solo;
      $('#prParte').innerHTML = `<span class="media-ej" aria-hidden="true"></span>La raya es lo que toca hasta ${mesN(P.mes || 1)}${r.desde > 1 ? '' : r.meses === 1 ? ': la doceava parte del año' : r.meses < 12 ? `: ${r.meses} doceavas partes del año` : ': el año entero'}.`;
      $('#prCats').innerHTML = con.sort((a, b) => b.anual - a.anual).map(f => {
        const x = v(f), dif = x.real - x.toca, base = Math.max(1, x.techo, x.real);
        const barra = !empezado ? '' : `<span class="pr-b" aria-hidden="true"><i class="${dif >= 50 ? 'pasa' : ''}" style="width:${Math.min(100, x.real / base * 100).toFixed(2)}%"></i><b style="left:${Math.min(100, x.toca / base * 100).toFixed(2)}%"></b></span>`;
        const pie = !empezado ? `${Core.eurC(Math.round(f.anual / 12))} al mes` : (Math.abs(dif) < 50 ? 'Justo lo que toca' : `${euros(Math.abs(dif))} por ${dif > 0 ? 'encima' : 'debajo'} de lo que toca`);
        return `<li><button type="button" class="pr-cat" data-cat="${esc(f.nombre)}"><span>${esc(f.nombre)}</span><span class="num">${empezado ? `${euros(x.real)} <small>de ${euros(x.techo)}</small>` : euros(f.anual)}</span>${barra}<small class="${empezado && dif >= 50 ? 'pasa' : ''}">${pie}</small></button></li>`;
      }).join('') || `<li class="vacio">No has previsto ${P.tipo === 'gasto' ? 'gastos' : 'ingresos'} para ${P.anio}.</li>`;
      $('#prSin').hidden = !sin.length;
      $('#prSin').textContent = sin.length ? `Sin presupuesto: ${sin.map(f => `${f.nombre} (${euros(P.solo ? f.realMes : f.real)})`).join(', ')}.` : '';
      $('#prAviso').hidden = r.desde === 1;
      $('#prAviso').textContent = r.desde > 1 ? `En la app solo hay movimientos desde ${mesN(r.desde)}, así que comparo con la parte de esos ${r.mesesPeriodo} meses, no con el año entero.` : '';
    }

    /** columnas por mes con la raya de la doceava parte, y su tabla */
    function grafico(cont, porMes, toca, alto) {
      Charts.columnas(cont, porMes.map(x => ({ ym: Core.ymDe(P.anio, x.m), et: Core.MES_C[x.m - 1].charAt(0).toUpperCase(), largo: Core.cap(mesN(x.m)), v: x.real / 100 })), {
        series: [{ k: 'v', color: '--c-' + P.tipo }], sel: P.mes ? Core.ymDe(P.anio, P.mes) : null, alto, linea: toca / 100, todas: true,
        aria: `${palabra()} cada mes frente a la doceava parte del presupuesto, ${Core.eurC(toca)}`,
        html: x => `<b>${x.largo}</b><span>${Core.eur(x.v)}</span><span>Tocan ${Core.eurC(toca)}</span>`,
        alTocar: x => { const m = +x.ym.slice(5); if (m <= tope(P.anio) && m !== P.mes) { P.mes = m; const c = P.cat && !$('#hojaPres').hidden ? P.cat : null; pintar(); if (c) abrirCategoria(c); } }
      });
    }
    const signo = c => Math.abs(c) < 50 ? '0' : (c > 0 ? '+' : '−') + Math.round(Math.abs(c) / 100).toLocaleString('es-ES', { useGrouping: 'always' });
    const n0 = c => Math.round(c / 100).toLocaleString('es-ES', { useGrouping: 'always' });
    function tabla(porMes) {
      const ya = porMes.filter(x => x.m <= tope(P.anio) && x.dentro);
      return `<thead><tr><th scope="col">Mes</th><th scope="col" class="num">Toca</th><th scope="col" class="num">Real</th><th scope="col" class="num">Diferencia</th><th scope="col" class="num">Acumulado</th></tr></thead><tbody>` +
        ya.map(x => `<tr${x.m === P.mes ? ' class="sel"' : ''}><th scope="row">${Core.cap(mesN(x.m))}</th><td class="num">${n0(x.toca)}</td><td class="num">${n0(x.real)}</td><td class="num${x.real - x.toca >= 50 ? ' pasa' : ''}">${signo(x.real - x.toca)}</td><td class="num${x.acReal - x.acToca >= 50 ? ' pasa' : ''}">${signo(x.acReal - x.acToca)}</td></tr>`).join('') + '</tbody>';
    }
    function pintarMeses(r) {
      $('#prMesesCaja').hidden = !P.mes || !r.total.anual;
      if ($('#prMesesCaja').hidden) return;
      grafico($('#prGraf'), r.porMes, Math.round(r.total.anual / 12), 190);
      $('#prGrafNota').innerHTML = `<span class="raya-ej" aria-hidden="true"></span>La doceava parte del año: ${Core.eurC(Math.round(r.total.anual / 12))}.`;
      $('#prTabla').innerHTML = tabla(r.porMes);
    }

    function abrirCategoria(nombre) {
      const pres = del(P.anio), clave = Core.claveCat(P.tipo, nombre), r = Core.seguirPresupuesto(S.data.movs, { [clave]: pres[clave] }, P.anio, P.mes, P.tipo, nombre), f = r.filas[0];
      P.cat = nombre;
      $('#tPres').textContent = nombre;
      $('#hpNum').textContent = Core.eurC(P.mes ? f.real : f.anual);
      const queda = f.techo - f.real;
      $('#hpSub').innerHTML = P.mes ? `Tocan ${Core.eurC(f.toca)} hasta ${mesN(P.mes)}: vas ${Math.abs(f.dif) < 50 ? 'justo' : `<b>${Core.eurC(Math.abs(f.dif))} por ${f.dif > 0 ? 'encima' : 'debajo'}</b>`}. ${queda >= 0 ? `Quedan ${Core.eurC(queda)}` : `Se ha pasado en ${Core.eurC(-queda)}`} de los ${Core.eurC(f.techo)} previstos${r.desde > 1 ? ` de ${mesN(r.desde)} a diciembre` : ' para el año'}.`
        : `Previstos para ${P.anio}. Son ${Core.eurC(Math.round(f.anual / 12))} al mes.`;
      d.abrirHoja('#hojaPres');
      $('#hpGraf').hidden = $('#hpTabla').hidden = $('#hpVer').hidden = !P.mes;
      if (P.mes) { grafico($('#hpGraf'), r.porMes, Math.round(f.anual / 12), 160); $('#hpTabla').innerHTML = tabla(r.porMes); $('#hpVer').disabled = !f.real; }
    }

    /* ---------- ponerlo o cambiarlo ---------- */
    const txt = c => c === null || c === undefined ? '' : (c / 100).toLocaleString('es-ES', { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2, useGrouping: 'always' });
    function editar(desde) {
      const b = {}; Object.keys(desde || {}).forEach(k => { b[k] = txt(desde[k]); });
      P.borrador = b;
      $('#tEdPres').textContent = `Presupuesto ${P.anio}`;
      $('#edError').textContent = '';
      $(`#edTipo input[value="${P.tipo}"]`).checked = true;
      pintarEdicion(); d.abrirHoja('#hojaEdPres'); $('#hojaEdPres .hoja-cuerpo').scrollTop = 0;
    }
    const tipoEd = () => $('#edTipo input:checked').value;
    function pintarEdicion() {
      const t = tipoEd(), ref = {}, meses = new Set();
      // referencia: el último año con datos anterior al del presupuesto (o el mismo, si es el primero)
      const as = Core.aniosConDatos(S.data.movs), ar = as.filter(a => a < P.anio).pop() || as[0];
      S.data.movs.forEach(m => { if (+m.fecha.slice(0, 4) === ar) { meses.add(m.fecha.slice(0, 7)); if (m.tipo === t) ref[m.categoria] = (ref[m.categoria] || 0) + Core.cents(m.importe); } });
      const ms = [...meses].sort();
      $('#edRef').textContent = ms.length ? `Pon lo previsto para todo el año; lo que dejes vacío no cuenta. Debajo tienes ${t === 'gasto' ? 'lo gastado' : 'lo ingresado'} en ${ar}${ms.length < 12 ? `, ${ms.length === 1 ? 'solo en ' + nombreMes(ms[0]) : `de ${nombreMes(ms[0])} a ${nombreMes(ms[ms.length - 1])}`}` : ''}.` : 'Pon lo previsto para todo el año; lo que dejes vacío no cuenta.';
      $('#edLista').innerHTML = Core.catsDe(S.data.cats, t).map(n => {
        const k = Core.claveCat(t, n);
        return `<label class="ed-fila"><span>${esc(n)}<small>${ref[n] ? `${euros(ref[n])} en ${ar}` : `Nada en ${ar || P.anio}`}</small></span><span class="importe-peq"><input inputmode="decimal" autocomplete="off" data-k="${esc(k)}" value="${esc(P.borrador[k] || '')}" placeholder="0" aria-label="${esc(n)}, al año"><span aria-hidden="true">€</span></span></label>`;
      }).join('');
      sumar();
    }
    function sumar() {
      const t = tipoEd(); let c = 0;
      Object.keys(P.borrador).forEach(k => { if (k.startsWith(t + '|')) { const v = leerEuros(P.borrador[k]); if (v) c += v; } });
      $('#edTotal').innerHTML = `<b class="num">${Core.eurC(c)}</b><small>${Core.eurC(Math.round(c / 12))} al mes</small>`;
    }
    function guardar(e) {
      e.preventDefault();
      const out = {};
      for (const k of Object.keys(P.borrador)) {
        const v = leerEuros(P.borrador[k]);
        if (Number.isNaN(v)) {
          const i = k.indexOf('|'); $(`#edTipo input[value="${k.slice(0, i)}"]`).checked = true; pintarEdicion();
          $('#edError').textContent = `Revisa la cifra de ${k.slice(i + 1)}: escribe algo como 1200 o 1.200,50.`;
          const inp = $$('#edLista input').find(x => x.dataset.k === k); if (inp) inp.focus();
          return;
        }
        if (v !== null) out[k] = v;
      }
      d.guardarPresupuesto(P.anio, out);
      P.tipo = tipoEd(); d.cerrarHojas(); d.pintar(); d.aviso(Object.keys(out).length ? `Presupuesto de ${P.anio} guardado` : `Presupuesto de ${P.anio} quitado`);
    }

    function enlazar() {
      $('#prAnt').addEventListener('click', () => { P.anio--; P.mes = null; pintar(); });
      $('#prSig').addEventListener('click', () => { P.anio++; P.mes = null; pintar(); });
      $('#prTipo').addEventListener('change', e => { P.tipo = e.target.value; pintar(); });
      $('#prMes').addEventListener('change', e => { P.mes = +e.target.value; pintar(); });
      $('#prSolo').addEventListener('change', e => { P.solo = e.target.checked; pintar(); });
      $('#prCats').addEventListener('click', e => { const b = e.target.closest('[data-cat]'); if (b) abrirCategoria(b.dataset.cat); });
      $('#hpVer').addEventListener('click', () => {
        const r = Core.seguirPresupuesto(S.data.movs, {}, P.anio, P.mes, P.tipo, P.cat);
        d.verMovimientos(P.cat, `de ${mesN(r.desde)} a ${mesN(P.mes)} de ${P.anio}`, S.data.movs.filter(m => m.tipo === P.tipo && m.categoria === P.cat && m.fecha >= Core.ymDe(P.anio, r.desde) && m.fecha.slice(0, 7) <= Core.ymDe(P.anio, P.mes)));
      });
      $('#prHacer').addEventListener('click', () => editar(null));
      $('#prCopiar').addEventListener('click', () => editar(del(P.anio - 1)));
      $('#prInforme').addEventListener('click', () => d.informePresupuesto(P.anio, P.mes));
      $('#prCambiar').addEventListener('click', () => editar(del(P.anio)));
      $('#edTipo').addEventListener('change', () => { $('#edError').textContent = ''; pintarEdicion(); });
      $('#edLista').addEventListener('input', e => { P.borrador[e.target.dataset.k] = e.target.value; $('#edError').textContent = ''; sumar(); });
      $('#edLista').addEventListener('keydown', e => { // «siguiente» pasa a la categoría de abajo
        if (e.key !== 'Enter') return;
        e.preventDefault(); const is = $$('#edLista input'), n = is[is.indexOf(e.target) + 1]; if (n) n.focus(); else e.target.blur();
      });
      $('#formPres').addEventListener('submit', guardar);
    }
    return { pintar, enlazar };
  }

  g.Presupuesto = { crear, leerEuros };
})(window);
