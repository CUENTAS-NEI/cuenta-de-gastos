/* Mis Cuentas — apartado «Análisis»: estudiar los datos.
   Arriba se elige qué se mira (gastos o ingresos, cuántos meses, qué categorías) y todo lo de abajo lo respeta.
   Cualquier cifra se puede tocar para ver los movimientos que hay detrás. */
(function (g) {
  'use strict';
  const { Core, Charts } = g;
  const $ = s => document.querySelector(s);
  const $$ = s => [...document.querySelectorAll(s)];

  /** d = { S, esc, icono, euros, menos, nombreMes, nombreMesLargo, hoyIso, ultimoMes, abrirHoja, cerrarHojas, abrirMov, aviso, guardarPresupuesto } */
  function crear(d) {
    const { S, esc, icono, euros, menos, nombreMes, nombreMesLargo } = d;
    const A = { tema: 'datos', tipo: 'gasto', rango: 'todo', fuera: { gasto: [], ingreso: [] }, mes: null, contra: null, orden: 'c' };
    const DS = ['L', 'M', 'X', 'J', 'V', 'S', 'D'];
    const PEQUENO = 1000; // céntimos: por debajo, gasto pequeño

    const suma = l => l.reduce((s, m) => s + Core.cents(m.importe), 0);
    const ymDe = m => m.fecha.slice(0, 7);
    const pct = (a, b) => { const x = b ? a / b * 100 : 0; return (x > 0 && x < 1 ? '<1' : Math.round(x)) + ' %'; };
    const todosLosMeses = () => Core.mesesRango(S.data.movs, 'all').filter(k => k <= d.ultimoMes());
    const mesesA = () => { const t = todosLosMeses(); return A.rango === 'todo' ? t : t.slice(-A.rango); };
    const cuenta = m => m.tipo === A.tipo && A.fuera[A.tipo].indexOf(m.categoria) < 0;
    /** movimientos que se están estudiando */
    function base() { const en = new Set(mesesA()); return S.data.movs.filter(m => cuenta(m) && en.has(ymDe(m))); }
    const verbo = () => A.tipo === 'gasto' ? 'Gastado' : 'Ingresado';
    const abrev = (ym, conAnio) => Core.cap(Core.MES_C[+ym.slice(5) - 1]) + (conAnio ? ' ' + ym.slice(2, 4) : '');

    // el presupuesto es otro tema de este apartado, con su propio año
    const Pres = g.Presupuesto.crear(Object.assign({}, d, { pintar: () => pintar(), verMovimientos: (t, sub, l) => abrirLista(t, sub, l) }));

    function pintar() {
      const pres = A.tema === 'presupuesto';
      $(`#anTema input[value="${A.tema}"]`).checked = true;
      $('#anTapaDatos').hidden = $('#anDatos').hidden = pres; $('#prTapa').hidden = $('#prVista').hidden = !pres;
      if (pres) { Pres.pintar(); return; }
      const total = todosLosMeses(), meses = mesesA(), lista = base();
      if (meses.indexOf(A.mes) < 0) A.mes = meses[meses.length - 1] || d.ultimoMes();
      if (total.indexOf(A.contra) < 0 || A.contra === A.mes) A.contra = Core.ymAnterior(A.mes);
      pintarMandos(total, meses, lista);
      $('#anVacio').hidden = lista.length > 0; $('#anCuerpo').hidden = !lista.length;
      if (!lista.length) return;
      pintarDestaca(lista, meses);
      pintarEvolucion(lista, meses);
      pintarCompara(total);
      pintarTabla(lista, meses);
      pintarConceptos(lista);
      pintarFijos();
      pintarDias();
    }

    /* ---------- qué se mira ---------- */
    function pintarMandos(total, meses, lista) {
      // solo los plazos que tienen sentido con los meses que hay
      const ops = [3, 6, 12].filter(n => n < total.length).map(n => [String(n), n + ' meses']).concat([['todo', 'Todo']]);
      if (A.rango !== 'todo' && !ops.some(o => o[0] === String(A.rango))) A.rango = 'todo';
      $('#anRango').innerHTML = ops.map(([v, t]) => `<label><input type="radio" name="anrango" value="${v}"${v === String(A.rango) ? ' checked' : ''}><span>${t}</span></label>`).join('');
      $('#anRango').hidden = ops.length < 2;
      $(`#anTipo input[value="${A.tipo}"]`).checked = true;
      const f = A.fuera[A.tipo], n = Core.catsDe(S.data.cats, A.tipo).length;
      $('#anCats').innerHTML = `<span>${!f.length ? 'Todas las categorías' : f.length <= 2 ? 'Sin ' + esc(f.join(' ni ')) : `${n - f.length} de ${n} categorías`}</span>${icono('abajo')}`;
      const a = meses[0], b = meses[meses.length - 1];
      $('#anEt').textContent = !b ? verbo() : `${verbo()} ${a === b ? 'en ' + nombreMes(b) : `de ${nombreMes(a)}${a.slice(0, 4) !== b.slice(0, 4) ? ' de ' + a.slice(0, 4) : ''} a ${nombreMes(b)}`}`;
      $('#anNum').textContent = Core.eurC(suma(lista));
    }
    function pintarHojaCats() {
      const f = A.fuera[A.tipo], tot = {}, en = new Set(mesesA());
      S.data.movs.forEach(m => { if (m.tipo === A.tipo && en.has(ymDe(m))) tot[m.categoria] = (tot[m.categoria] || 0) + Core.cents(m.importe); });
      $('#anListaCats').innerHTML = Core.catsDe(S.data.cats, A.tipo).sort((a, b) => (tot[b] || 0) - (tot[a] || 0))
        .map(n => `<label><input type="checkbox" value="${esc(n)}"${f.indexOf(n) < 0 ? ' checked' : ''}><span>${esc(n)}</span></label>`).join('');
      $('#anCatsTotal').textContent = `${verbo()}: ${Core.eurC(suma(base()))}`;
    }

    /* ---------- lo que destaca ---------- */
    function pintarDestaca(lista, meses) {
      const total = suma(lista), cats = Core.porCategoria(lista, S.data.cats, A.tipo, false).sort((a, b) => b.c - a.c), out = [];
      if (cats.length > 1) out.push([pct(cats[0].c, total), `${A.tipo === 'gasto' ? 'se lo lleva' : 'viene de'} <b>${esc(cats[0].nombre)}</b>`]);
      const mayor = lista.reduce((a, m) => Core.cents(m.importe) > Core.cents(a.importe) ? m : a, lista[0]);
      if (lista.length > 1) out.push([pct(Core.cents(mayor.importe), total), `es un solo ${A.tipo}: <b>${esc(mayor.concepto || mayor.categoria)}</b>, de ${nombreMes(ymDe(mayor))}`]);
      const peq = lista.filter(m => Core.cents(m.importe) < PEQUENO);
      if (A.tipo === 'gasto' && peq.length > 2) out.push([pct(suma(peq), total), `son gastos de menos de 10 €: <b>${peq.length}</b>, que suman ${Core.eurC(suma(peq))}`]);
      if (A.tipo === 'gasto' && !A.fuera.gasto.length) {
        const en = new Set(meses), ing = suma(S.data.movs.filter(m => m.tipo === 'ingreso' && en.has(ymDe(m))));
        if (ing) out.push([pct(total, ing), 'de lo que ha entrado ha salido en gastos']);
      }
      $('#anDestaca').innerHTML = out.map(([n, t]) => `<li><b class="num">${esc(n)}</b><span>${t}</span></li>`).join('');
    }

    /* ---------- evolución ---------- */
    function pintarEvolucion(lista, meses) {
      const varios = meses.length && meses[0].slice(0, 4) !== meses[meses.length - 1].slice(0, 4);
      const dat = meses.map(ym => ({ ym, et: abrev(ym, varios && meses.length <= 8), v: suma(lista.filter(m => ymDe(m) === ym)) / 100 }));
      Charts.columnas($('#anEvo'), dat, {
        series: [{ k: 'v', color: '--c-' + A.tipo }], sel: A.mes, alto: 200, valores: dat.length <= 8, aria: `${verbo()} cada mes. Toca un mes para estudiarlo.`,
        html: x => `<b>${nombreMesLargo(x.ym)}</b><span>${Core.eur(x.v)}</span>`,
        alTocar: x => { A.mes = x.ym; pintar(); }
      });
      $('#anEvoNota').textContent = meses.length > 1 ? `Toca un mes para compararlo y verlo día a día. Ahora: ${nombreMes(A.mes)}.` : '';
    }

    /* ---------- comparar dos meses ---------- */
    function pintarCompara(total) {
      $('#anCompara').hidden = total.length < 2;
      if (total.length < 2) return;
      if (total.indexOf(A.contra) < 0) A.contra = total.filter(k => k !== A.mes).pop();
      const ops = sel => [...total].reverse().map(k => `<option value="${k}"${k === sel ? ' selected' : ''}>${total.length <= 12 ? Core.cap(nombreMes(k)) : nombreMesLargo(k)}</option>`).join('');
      $('#anMesA').innerHTML = ops(A.mes); $('#anMesB').innerHTML = ops(A.contra);
      const en = ym => { const o = {}; S.data.movs.forEach(m => { if (cuenta(m) && ymDe(m) === ym) o[m.categoria] = (o[m.categoria] || 0) + Core.cents(m.importe); }); return o; };
      const a = en(A.mes), b = en(A.contra), sa = Object.values(a).reduce((x, y) => x + y, 0), sb = Object.values(b).reduce((x, y) => x + y, 0), dif = sa - sb;
      const filas = [...new Set(Object.keys(a).concat(Object.keys(b)))].map(n => ({ n, a: a[n] || 0, b: b[n] || 0, d: (a[n] || 0) - (b[n] || 0) })).sort((x, y) => Math.abs(y.d) - Math.abs(x.d));
      const max = Math.max(1, ...filas.map(f => Math.abs(f.d))), enCurso = A.mes === d.hoyIso().slice(0, 7) || A.contra === d.hoyIso().slice(0, 7);
      const masde = filas.filter(f => f.d * dif > 0)[0];
      $('#anDif').innerHTML = (dif ? `<b class="num">${Core.eurC(Math.abs(dif))} ${dif > 0 ? 'más' : 'menos'}</b> en ${nombreMes(A.mes)} que en ${nombreMes(A.contra)}` + (masde ? `. Lo que más pesa en el cambio es ${esc(masde.n)}.` : '.') : `Lo mismo en ${nombreMes(A.mes)} que en ${nombreMes(A.contra)}.`) +
        (enCurso ? ` ${Core.cap(nombreMes(d.hoyIso().slice(0, 7)))} aún no ha terminado.` : '');
      $('#anFilas').innerHTML = filas.map(f => `<li><span class="dif-n">${esc(f.n)}<small>${euros(f.b)} <span aria-hidden="true">›</span><span class="sr">a</span> ${euros(f.a)}</small></span>` +
        `<span class="dif-b" aria-hidden="true"><i class="${f.d > 0 ? 'mas' : 'menos'}" style="width:${(Math.abs(f.d) / max * 50).toFixed(2)}%;${f.d > 0 ? `background:var(--c-${A.tipo})` : ''}"></i></span>` +
        `<span class="num">${f.d > 0 ? '+' : ''}${menos(Core.eurC(f.d))}</span></li>`).join('');
    }

    /* ---------- categorías y meses ---------- */
    function pintarTabla(lista, meses) {
      const varios = meses[0].slice(0, 4) !== meses[meses.length - 1].slice(0, 4), n0 = c => Math.round(c / 100).toLocaleString('es-ES', { useGrouping: 'always' });
      const filas = Core.porCategoria(lista, S.data.cats, A.tipo, false).sort((x, y) => y.c - x.c).map(f => {
        const v = meses.map(ym => suma(lista.filter(m => m.categoria === f.nombre && ymDe(m) === ym)));
        return { n: f.nombre, v, t: f.c, max: Math.max(...v) };
      });
      const tot = meses.map((_, i) => filas.reduce((s, f) => s + f.v[i], 0));
      $('#anTabla').innerHTML = `<thead><tr><th scope="col"><span class="sr">Categoría</span></th>${meses.map(ym => `<th scope="col"${ym === A.mes ? ' class="sel"' : ''}>${abrev(ym, varios)}</th>`).join('')}<th scope="col">Total</th></tr></thead><tbody>` +
        filas.map((f, i) => `<tr><th scope="row">${esc(f.n)}</th>${f.v.map((c, j) => `<td>${c ? `<button type="button" data-i="${i}" data-ym="${meses[j]}" style="--a:${(0.1 + 0.5 * c / f.max).toFixed(2)}">${n0(c)}</button>` : '<span aria-label="Nada">–</span>'}</td>`).join('')}<td class="tot">${n0(f.t)}</td></tr>`).join('') +
        `</tbody><tfoot><tr><th scope="row">Total</th>${tot.map(c => `<td>${n0(c)}</td>`).join('')}<td class="tot">${n0(tot.reduce((a, b) => a + b, 0))}</td></tr></tfoot>`;
      $('#anTabla').className = 'calor ' + A.tipo;
      A.filas = filas.map(f => f.n);
      const caja = $('#anTablaCaja'); caja.scrollLeft = caja.scrollWidth; // lo último, a la vista
    }

    /* ---------- conceptos ---------- */
    function pintarConceptos(lista) {
      const todos = Core.porConcepto(lista);
      A.conceptos = todos.sort(A.orden === 'n' ? (a, b) => b.n - a.n || b.c - a.c : (a, b) => b.c - a.c).slice(0, 10);
      $('#anConceptos').innerHTML = A.conceptos.map((x, i) => `<li><button type="button" class="fila-t" data-i="${i}"><span>${esc(x.nombre)}</span><small>${x.n === 1 ? '1 vez' : x.n + ' veces'}</small><span class="num">${Core.eurC(x.c)}</span></button></li>`).join('');
    }

    /* ---------- lo que se repite cada mes ---------- */
    function pintarFijos() {
      const u = d.ultimoMes(), [y, m] = u.split('-').map(Number), sig = Core.ymDe(m === 12 ? y + 1 : y, m === 12 ? 1 : m + 1), ya = new Set();
      const fijos = Core.faltan(S.data.movs, sig).concat(Core.faltan(S.data.movs, u)).filter(x => { if (x.tipo !== A.tipo || !cuenta({ tipo: x.tipo, categoria: x.categoria }) || ya.has(x.clave)) return false; ya.add(x.clave); return true; })
        .sort((a, b) => b.ultimo.importe - a.ultimo.importe);
      $('#anFijosCaja').hidden = !fijos.length;
      $('#anFijos').innerHTML = fijos.map(x => `<li><span>${esc(x.concepto)}</span><small>${x.importe ? `${euros(Core.cents(x.importe) * 12)} al año` : 'Varía cada mes'}</small><span class="num">${Core.eur(x.ultimo.importe)}</span></li>`).join('');
    }

    /* ---------- día a día ---------- */
    function pintarDias() {
      const ym = A.mes, [y, mo] = ym.split('-').map(Number), n = new Date(y, mo, 0).getDate(), hueco = (new Date(y, mo - 1, 1).getDay() + 6) % 7, hoy = d.hoyIso();
      const total = todosLosMeses();
      $('#anDMes').textContent = nombreMesLargo(ym);
      $('#anDAnt').disabled = total.indexOf(ym) <= 0; $('#anDSig').disabled = total.indexOf(ym) >= total.length - 1;
      const del = S.data.movs.filter(m => ymDe(m) === ym), sinDia = del.filter(m => m.origen === 'migración'), con = del.filter(m => m.origen !== 'migración');
      const por = {}; con.filter(cuenta).forEach(m => { const k = +m.fecha.slice(8); por[k] = (por[k] || 0) + Core.cents(m.importe); });
      const tono = c => !c ? 0 : c < 1000 ? .14 : c < 5000 ? .28 : c < 20000 ? .45 : .65;
      let html = DS.map(x => `<span class="ds" aria-hidden="true">${x}</span>`).join('') + (hueco ? `<span style="grid-column:span ${hueco}"></span>` : '');
      for (let i = 1; i <= n; i++) {
        const iso = `${ym}-${Core.pad2(i)}`, c = por[i];
        html += c ? `<button type="button" data-dia="${iso}" style="--a:${tono(c)}" aria-label="Día ${i}: ${Core.eurC(c)}"><small>${i}</small><b>${c < 100 ? '<1' : Math.round(c / 100).toLocaleString('es-ES', { useGrouping: 'always' })}</b></button>`
          : `<span class="dia${iso > hoy ? ' fut' : ''}"><small>${i}</small></span>`;
      }
      $('#anDias').innerHTML = html; $('#anDias').className = 'dias ' + A.tipo;
      // días sin anotar nada: desde el primero anotado con día, y hasta hoy
      const primero = con.length ? Math.min(...con.map(m => +m.fecha.slice(8))) : 0, anotados = new Set(con.map(m => +m.fecha.slice(8)));
      const desde = sinDia.length ? primero : 1, hasta = ym === hoy.slice(0, 7) ? +hoy.slice(8) : n;
      let vacios = 0; if (con.length) for (let i = desde; i <= hasta; i++) if (!anotados.has(i)) vacios++;
      $('#anDNota').textContent = !con.length ? `Los movimientos de ${nombreMes(ym)} vienen de la hoja antigua, sin día.`
        : A.tipo === 'ingreso' ? '' : `${vacios ? `${vacios === 1 ? '1 día' : vacios + ' días'} sin nada anotado${desde > 1 ? ` desde el ${desde}` : ''}.` : 'Todos los días tienen algo anotado.'}${sinDia.length ? ` ${sinDia.length} movimientos de la hoja antigua no tienen día.` : ''}`;
    }

    /* ---------- los movimientos que hay detrás de una cifra ---------- */
    function abrirLista(titulo, sub, lista) {
      $('#tLista').textContent = titulo;
      $('#hlNum').textContent = Core.eurC(suma(lista));
      $('#hlSub').textContent = `${lista.length === 1 ? '1 movimiento' : lista.length + ' movimientos'}, ${sub}`;
      $('#hlLista').innerHTML = Core.ordenar(lista).reverse().map(m => `<li><button type="button" class="mov" data-id="${esc(m.id)}"><span class="mov-txt"><span class="mov-con">${esc(m.concepto || m.categoria)}</span><span class="mov-sub">${esc(m.categoria)}, ${m.origen === 'migración' ? nombreMes(ymDe(m)) : `${+m.fecha.slice(8)} de ${nombreMes(ymDe(m))}`}</span></span><span class="mov-imp num">${esc(Core.eur(m.importe))}</span></button></li>`).join('');
      d.abrirHoja('#hojaLista'); $('#hojaLista .hoja-cuerpo').scrollTop = 0;
    }

    function enlazar() {
      Pres.enlazar();
      $('#anTema').addEventListener('change', e => { A.tema = e.target.value; pintar(); });
      $('#anRango').addEventListener('change', e => { A.rango = e.target.value === 'todo' ? 'todo' : +e.target.value; pintar(); });
      $('#anTipo').addEventListener('change', e => { A.tipo = e.target.value; pintar(); });
      $('#anCats').addEventListener('click', () => { pintarHojaCats(); d.abrirHoja('#hojaAnCats'); });
      $('#anListaCats').addEventListener('change', () => {
        A.fuera[A.tipo] = $$('#anListaCats input').filter(i => !i.checked).map(i => i.value);
        $('#anCatsTotal').textContent = `${verbo()}: ${Core.eurC(suma(base()))}`; pintar();
      });
      $('#anCatsTodas').addEventListener('click', () => { A.fuera[A.tipo] = []; pintarHojaCats(); pintar(); });
      $('#anMesA').addEventListener('change', e => {
        const v = e.target.value; if (v === A.contra) A.contra = A.mes;
        A.mes = v; if (mesesA().indexOf(v) < 0) A.rango = 'todo';
        pintar();
      });
      $('#anMesB').addEventListener('change', e => { const v = e.target.value; if (v === A.mes) { A.mes = A.contra; if (mesesA().indexOf(A.mes) < 0) A.rango = 'todo'; } A.contra = v; pintar(); });
      $('#anTabla').addEventListener('click', e => {
        const b = e.target.closest('button'); if (!b) return;
        const n = A.filas[+b.dataset.i]; abrirLista(n, `${nombreMes(b.dataset.ym)} de ${b.dataset.ym.slice(0, 4)}`, base().filter(m => m.categoria === n && ymDe(m) === b.dataset.ym));
      });
      $('#anOrden').addEventListener('change', e => { A.orden = e.target.value; pintarConceptos(base()); });
      $('#anConceptos').addEventListener('click', e => {
        const b = e.target.closest('button'); if (!b) return;
        const x = A.conceptos[+b.dataset.i], r = Core.raiz(x.nombre); abrirLista(x.nombre, $('#anEt').textContent.replace(/^\S+ /, ''), base().filter(m => Core.raiz(m.concepto || m.categoria) === r));
      });
      const mover = n => { const t = todosLosMeses(); A.mes = t[t.indexOf(A.mes) + n] || A.mes; if (mesesA().indexOf(A.mes) < 0) A.rango = 'todo'; const y = window.scrollY; pintar(); window.scrollTo(0, y); };
      $('#anDAnt').addEventListener('click', () => mover(-1)); $('#anDSig').addEventListener('click', () => mover(1));
      $('#anDias').addEventListener('click', e => {
        const b = e.target.closest('[data-dia]'); if (!b) return;
        const iso = b.dataset.dia; abrirLista(`${+iso.slice(8)} de ${nombreMes(iso.slice(0, 7))}`, A.tipo === 'gasto' ? 'gastos' : 'ingresos', S.data.movs.filter(m => cuenta(m) && m.fecha === iso && m.origen !== 'migración'));
      });
      $('#hlLista').addEventListener('click', e => { const b = e.target.closest('.mov'); if (b) d.abrirMov(S.data.movs.find(m => m.id === b.dataset.id)); });
    }
    return { pintar, enlazar };
  }

  g.Analisis = { crear };
})(window);
