/* Mis Cuentas — lógica pura: filtros, agregados e informes.
   Sin acceso al DOM, para poder probarla aparte. Todo el cálculo se hace en céntimos.
   Los saldos ya no se calculan: los anota el usuario al cerrar cada mes
   (saldos = { 'YYYY-MM': céntimos al terminar ese mes }). El saldo al empezar un mes
   es el que se anotó al terminar el anterior. */
(function (g) {
  'use strict';

  const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto',
    'septiembre', 'octubre', 'noviembre', 'diciembre'];
  const MES_C = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  const cap = s => s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
  const pad2 = n => String(n).padStart(2, '0');

  const cents = n => Math.round(Number(n) * 100) || 0;
  const signed = m => (m.tipo === 'ingreso' ? 1 : -1) * cents(m.importe);

  const NF = new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR', useGrouping: 'always' }); // 'always': 1.234,56 y no 1234,56
  /** importe en euros -> "1.234,56 €" (espacios normales, apto para PDF) */
  function eur(n) {
    let x = Math.round(Number(n) * 100) / 100;
    if (!x || Math.abs(x) < 0.005) x = 0;
    return NF.format(x).replace(/[  ]/g, ' ');
  }
  const eurC = c => eur(c / 100);

  function fmtFecha(m) {
    const [y, mo, d] = m.fecha.split('-');
    if (m.origen === 'migración') return `${MES_C[+mo - 1]} ${y}`; // las pestañas antiguas no tenían día
    return `${d}/${mo}/${y}`;
  }

  function etiquetaPeriodo(anio, mes) {
    if (anio === 'all' && mes === 'all') return 'Todos los años';
    if (anio === 'all') return `${cap(MESES[mes - 1])} (todos los años)`;
    if (mes === 'all') return `Año ${anio}`;
    return `${cap(MESES[mes - 1])} ${anio}`;
  }
  function slugPeriodo(anio, mes) {
    if (anio === 'all' && mes === 'all') return 'todos';
    if (anio === 'all') return `${MESES[mes - 1]}-todos`;
    return mes === 'all' ? String(anio) : `${anio}-${pad2(mes)}`;
  }

  /* ---------- filtros ---------- */
  // F = { anio: 'all'|2026, mes: 'all'|1..12, tipo: 'all'|'gasto'|'ingreso', cats: ['gasto|Ropa', ...] }
  const FILTRO_VACIO = { anio: 'all', mes: 'all', tipo: 'all', cats: [] };
  const claveCat = (tipo, nombre) => tipo + '|' + nombre;

  function pasa(m, F, sinMes) {
    if (F.anio !== 'all' && +m.fecha.slice(0, 4) !== F.anio) return false;
    if (!sinMes && F.mes !== 'all' && +m.fecha.slice(5, 7) !== F.mes) return false;
    if (F.tipo !== 'all' && m.tipo !== F.tipo) return false;
    if (F.cats.length && F.cats.indexOf(claveCat(m.tipo, m.categoria)) < 0) return false;
    return true;
  }
  const filtrar = (movs, F, sinMes) => movs.filter(m => pasa(m, F, sinMes));
  const hayFiltroDeContenido = F => F.tipo !== 'all' || F.cats.length > 0;

  function ordenar(movs) {
    // por fecha y, dentro del mismo día, en el orden en que se anotaron
    return movs.map((m, i) => [m, i]).sort((a, b) => a[0].fecha < b[0].fecha ? -1 : a[0].fecha > b[0].fecha ? 1 : a[1] - b[1]).map(x => x[0]);
  }

  /* ---------- saldos anotados a mano ---------- */
  const ymDe = (y, m) => `${y}-${pad2(m)}`;
  function ymAnterior(ym) { let [y, m] = ym.split('-').map(Number); m--; if (!m) { m = 12; y--; } return ymDe(y, m); }
  const val = (saldos, ym) => (saldos && Number.isFinite(saldos[ym])) ? saldos[ym] : null;
  /** saldo anotado al terminar el mes (céntimos) o null */
  const saldoFin = (saldos, ym) => val(saldos, ym);
  /** saldo al empezar el mes = el anotado al terminar el anterior */
  const saldoIni = (saldos, ym) => val(saldos, ymAnterior(ym));
  /** sugerencia para el cierre: saldo al empezar + ingresos − gastos anotados en el mes (toda la cuenta) */
  function saldoSugerido(movs, saldos, ym) {
    const ini = saldoIni(saldos, ym);
    if (ini === null) return null;
    return movs.reduce((c, m) => m.fecha.slice(0, 7) === ym ? c + signed(m) : c, ini);
  }

  function totales(lista) {
    let ing = 0, gas = 0;
    for (const m of lista) { if (m.tipo === 'ingreso') ing += cents(m.importe); else gas += cents(m.importe); }
    return { ing, gas, res: ing - gas, n: lista.length };
  }

  /* ---------- agregados ---------- */
  function catsDe(cats, tipo) {
    return cats.filter(c => c.tipo === tipo).sort((a, b) => a.orden - b.orden).map(c => c.nombre);
  }
  /** suma por categoría: [{nombre, c}] en el orden de la pestaña Categorías (+ las desconocidas al final) */
  function porCategoria(lista, cats, tipo, incluirCeros) {
    const mapa = new Map(catsDe(cats, tipo).map(n => [n, 0]));
    for (const m of lista) if (m.tipo === tipo) mapa.set(m.categoria, (mapa.get(m.categoria) || 0) + cents(m.importe));
    return [...mapa].map(([nombre, c]) => ({ nombre, c })).filter(x => incluirCeros || x.c !== 0);
  }

  /** meses 'YYYY-MM' con datos de la cuenta en el año del filtro (del primero al último, sin huecos) */
  function mesesRango(movs, anio) {
    const ms = movs.filter(m => anio === 'all' || +m.fecha.slice(0, 4) === anio).map(m => m.fecha.slice(0, 7)).sort();
    if (!ms.length) return [];
    const out = [];
    let [y, mo] = ms[0].split('-').map(Number);
    const fin = ms[ms.length - 1];
    for (;;) { const k = ymDe(y, mo); out.push(k); if (k >= fin) break; mo++; if (mo > 12) { mo = 1; y++; } }
    return out;
  }
  function etiquetaMes(ym, conAnio) {
    const [y, m] = ym.split('-').map(Number);
    return conAnio ? `${cap(MES_C[m - 1])} ${String(y).slice(2)}` : cap(MESES[m - 1]);
  }

  /** evolución mensual: ingresos/gastos según filtros (salvo el mes) y los saldos anotados */
  function serieMensual(movs, F, saldos) {
    return mesesRango(movs, F.anio).map(ym => {
      const [y, m] = ym.split('-').map(Number);
      const t = totales(movs.filter(x => x.fecha.slice(0, 7) === ym && pasa(x, F, true)));
      return { ym, y, m, ing: t.ing, gas: t.gas, res: t.res, ini: saldoIni(saldos, ym), fin: saldoFin(saldos, ym) };
    });
  }

  /* ---------- conceptos: agrupar lo que es lo mismo aunque se escriba distinto ---------- */
  const sinAcentos = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  const RE_MES = new RegExp('\\s*\\b(?:de\\s+|del\\s+)?(?:' + MESES.join('|') + ')\\b', 'gi');
  /** «Vivienda diciembre» -> «Vivienda» (si solo queda el mes, se deja como está) */
  const sinMes = s => { const t = String(s || '').replace(RE_MES, '').replace(/\s+/g, ' ').trim(); return t || String(s || '').trim(); };
  /** clave de un concepto: sin acentos, sin mes, sin cifras ni signos */
  function raiz(concepto) { const t = sinAcentos(sinMes(concepto)); return (t.match(/[a-z]+/g) || [t]).join(' '); }
  const contiene = (larga, corta) => { const s = new Set(larga.split(' ')); return corta.split(' ').every(w => s.has(w)); };
  const dias = (a, b) => Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 864e5);

  function grupos(movs, tipo) {
    const g = new Map();
    for (const m of ordenar(movs)) {
      if (m.tipo !== tipo || !m.concepto || !String(m.concepto).trim()) continue;
      const r = raiz(m.concepto);
      if (!g.has(r)) g.set(r, []);
      g.get(r).push(m);
    }
    return g;
  }
  /** lo que propone un grupo de movimientos iguales: el último concepto y categoría, y el importe si siempre es el mismo */
  function propuesta(ms) {
    const u = ms[ms.length - 1], p = ms[ms.length - 2];
    return { concepto: sinMes(u.concepto), categoria: u.categoria, tipo: u.tipo, importe: p && cents(p.importe) === cents(u.importe) ? u.importe : null, ultimo: u };
  }

  /** gastos o ingresos de una vez al mes, de importe parecido, que estuvieron en los dos meses anteriores y en este aún no */
  function faltan(movs, ym) {
    const a1 = ymAnterior(ym), a2 = ymAnterior(a1), out = [];
    for (const tipo of ['ingreso', 'gasto']) {
      const g = grupos(movs, tipo), claves = [...g.keys()];
      // cuenta también las variantes: «Última nómina» vale como «Nómina»
      const enMes = (r, mes) => claves.filter(k => contiene(k, r)).reduce((n, k) => n + g.get(k).filter(m => m.fecha.slice(0, 7) === mes).length, 0);
      for (const [r, ms] of g) {
        const x1 = ms.filter(m => m.fecha.slice(0, 7) === a1), x2 = ms.filter(m => m.fecha.slice(0, 7) === a2);
        if (x1.length !== 1 || x2.length !== 1 || enMes(r, ym)) continue;
        if (Math.abs(x1[0].importe - x2[0].importe) > 0.2 * Math.max(x1[0].importe, x2[0].importe)) continue; // un gasto suelto que coincide, no uno fijo
        out.push(Object.assign({ clave: tipo + '|' + r }, propuesta(ms.filter(m => m.fecha.slice(0, 7) <= ym))));
      }
    }
    return out;
  }

  /** pares sospechosos: mismo día, tipo, categoría, concepto e importe */
  function iguales(movs, ym) {
    const vistos = new Map(), out = [];
    for (const m of movs) {
      if (m.fecha.slice(0, 7) !== ym || m.origen === 'migración') continue;
      const k = [m.fecha, m.tipo, m.categoria, raiz(m.concepto), cents(m.importe)].join('|');
      if (vistos.has(k)) out.push({ clave: k, a: vistos.get(k), b: m }); else vistos.set(k, m);
    }
    return out;
  }

  /** atajos para anotar: lo que usas estos días y lo que toca este mes. Con texto, lo que coincide de toda la historia. */
  function habituales(movs, tipo, hoy, texto) {
    const g = grupos(movs, tipo), q = texto ? sinAcentos(texto) : '';
    const lista = [...g].map(([r, ms]) => {
      const edad = Math.max(0, dias(ms[ms.length - 1].fecha, hoy));
      const peso = ms.reduce((s, m) => s + Math.pow(0.5, Math.max(0, dias(m.fecha, hoy)) / 10), 0);
      return Object.assign({ clave: tipo + '|' + r, r, edad, peso, n: ms.length }, propuesta(ms));
    });
    if (q) {
      const casa = x => { const t = sinAcentos(x.ultimo.concepto); return t.startsWith(q) || t.split(/[^a-z0-9]+/).some(w => w.startsWith(q)); };
      return lista.filter(casa).sort((a, b) => b.peso - a.peso || b.n - a.n || a.edad - b.edad).slice(0, 6);
    }
    const toca = faltan(movs, hoy.slice(0, 7)).filter(x => x.tipo === tipo).sort((x, y) => (x.importe === null) - (y.importe === null)).slice(0, 4);
    const ya = new Set(toca.map(x => x.clave));
    const resto = lista.filter(x => !ya.has(x.clave)).sort((a, b) => b.peso - a.peso);
    const repetidos = resto.filter(x => x.n > 1 && x.edad <= 21), sueltos = resto.filter(x => x.n === 1 && x.edad <= 3);
    return toca.concat(repetidos, sueltos.slice(0, Math.max(0, 5 - toca.length - repetidos.length))).slice(0, 8);
  }

  /** suma por concepto (agrupando variantes), de mayor a menor */
  function porConcepto(lista) {
    const g = new Map();
    for (const m of ordenar(lista)) {
      const t = m.concepto || m.categoria, r = raiz(t);
      const x = g.get(r) || { nombre: '', c: 0, n: 0 };
      x.nombre = sinMes(t); x.c += cents(m.importe); x.n++;
      g.set(r, x);
    }
    return [...g.values()].sort((a, b) => b.c - a.c);
  }

  /* ---------- presupuesto anual ----------
     partidas = { 'gasto|Vivienda': céntimos al año, ... }. A cada mes le toca la doceava parte.
     Si el año es el primero con datos y no empieza en enero, solo cuentan los meses desde el primero anotado. */
  function seguirPresupuesto(movs, partidas, anio, mes, tipo, solo) {
    const primero = movs.reduce((a, m) => m.fecha < a ? m.fecha : a, '9999');
    const desde = +primero.slice(0, 4) === anio ? +primero.slice(5, 7) : 1;
    const mesesPeriodo = 13 - desde, meses = Math.max(0, mes - desde + 1);
    const parte = (anual, n) => Math.round((anual || 0) * Math.max(0, n) / 12);
    const real = {}; // categoría -> 12 meses
    for (const m of movs) {
      if (m.tipo !== tipo || +m.fecha.slice(0, 4) !== anio || (solo && m.categoria !== solo)) continue;
      (real[m.categoria] = real[m.categoria] || new Array(12).fill(0))[+m.fecha.slice(5, 7) - 1] += cents(m.importe);
    }
    const previstas = Object.keys(partidas).filter(k => k.startsWith(tipo + '|')).map(k => k.slice(tipo.length + 1));
    const suma = (v, n) => v.slice(0, n).reduce((a, b) => a + b, 0), nada = new Array(12).fill(0);
    const resumen = (anual, v) => {
      const r = suma(v, mes), toca = parte(anual, meses);
      return { anual, techo: parte(anual, mesesPeriodo), toca, real: r, dif: r - toca, realMes: mes ? v[mes - 1] : 0, tocaMes: toca - parte(anual, meses - 1) };
    };
    const filas = [...new Set(previstas.concat(Object.keys(real)))].map(n => {
      const k = claveCat(tipo, n), hay = Object.prototype.hasOwnProperty.call(partidas, k);
      return Object.assign({ nombre: n }, resumen(hay ? partidas[k] : null, real[n] || nada));
    });
    // los totales son la suma de las categorías, para que cuadren al céntimo
    const anual = previstas.reduce((s, n) => s + partidas[claveCat(tipo, n)], 0), tocaTodo = n => previstas.reduce((s, x) => s + parte(partidas[claveCat(tipo, x)], n), 0);
    const total = resumen(anual, nada.map((_, i) => Object.values(real).reduce((s, v) => s + v[i], 0)));
    Object.assign(total, { techo: tocaTodo(mesesPeriodo), toca: tocaTodo(meses), tocaMes: tocaTodo(meses) - tocaTodo(meses - 1) }); total.dif = total.real - total.toca;
    const todo = nada.map((_, i) => Object.values(real).reduce((s, v) => s + v[i], 0));
    const porMes = todo.map((r, i) => { const n = i + 1 - desde + 1; return { m: i + 1, dentro: n > 0, real: r, toca: tocaTodo(n) - tocaTodo(n - 1), acReal: suma(todo, i + 1), acToca: tocaTodo(n) }; });
    return { desde, meses, mesesPeriodo, filas, total, porMes };
  }

  function aniosConDatos(movs) {
    return [...new Set(movs.map(m => +m.fecha.slice(0, 4)))].sort((a, b) => a - b);
  }

  /** completa el periodo que necesita cada informe cuando el filtro dice "todos" */
  function periodoEfectivo(F, movs, necesita) {
    let anio = F.anio, mes = F.mes;
    if (necesita === 'anio' || necesita === 'mes') {
      if (anio === 'all') { const a = aniosConDatos(movs); anio = a.length ? a[a.length - 1] : new Date().getFullYear(); }
      if (necesita === 'anio') mes = 'all';
    }
    if (necesita === 'mes' && mes === 'all') {
      const ms = movs.filter(m => +m.fecha.slice(0, 4) === anio).map(m => +m.fecha.slice(5, 7));
      mes = ms.length ? Math.max(...ms) : new Date().getMonth() + 1;
    }
    return { anio, mes };
  }

  /* ---------- informes ----------
     Modelo común que pintan la vista previa, el PDF y el Excel:
     doc = { id, titulo, meta: [[etiqueta, celda]], secciones: [sec], notas: [], orient: 'p'|'l', hoja, archivo }
     sec = { titulo, tono: 'gasto'|'ingreso'|'neutro', cols: [{h, w, num}], sinCabecera, zeroDash, filas: [{c: [celda], k: 'total'}] }
     celda = texto | {n: euros, f: 'eur'|'pct'} | null                                                    */
  const E = c => ({ n: c / 100, f: 'eur' });
  const EoNull = c => c === null ? null : E(c);
  const EoTexto = c => c === null ? 'Sin anotar' : E(c);
  const P = x => ({ n: x, f: 'pct' });

  const INFORMES = [
    { id: 'secretario', nombre: 'Para el Secretario', desc: 'Total de gastos e ingresos por categoría, como la parte derecha de cada pestaña.', necesita: 'periodo' },
    { id: 'mensual', nombre: 'Mensual completo', desc: 'Saldos que anotas, resumen por categoría y todos los movimientos.', necesita: 'mes' },
    { id: 'anual', nombre: 'Anual', desc: 'Total del año por categoría, con porcentajes.', necesita: 'anio' },
    { id: 'meses', nombre: 'Por meses', desc: 'Ingresos, gastos y resultado de cada mes, con los saldos que hayas anotado.', necesita: 'anio' },
    { id: 'catmeses', nombre: 'Categorías por meses', desc: 'Cada categoría mes a mes, como la pestaña Resumen anual.', necesita: 'anio' },
    { id: 'detalle', nombre: 'Movimientos', desc: 'La lista de movimientos que ves con los filtros actuales.', necesita: 'periodo' }
  ];

  function periodoDeInforme(id, F, movs) {
    const inf = INFORMES.find(i => i.id === id);
    return periodoEfectivo(F, movs, inf.necesita);
  }

  function seccionResumen(titulo, tono, filas, total, conPct) {
    const cols = conPct ? [{ h: 'Categoría', w: 3 }, { h: 'Importe', w: 1.3, num: true }, { h: '%', w: 0.8, num: true }]
      : [{ h: 'Categoría', w: 3 }, { h: 'Importe', w: 1.3, num: true }];
    return {
      titulo, tono, cols, sinCabecera: !conPct,
      filas: filas.map(r => ({ c: conPct ? [r.nombre, E(r.c), P(total ? r.c / total : 0)] : [r.nombre, E(r.c)] }))
        .concat([{ c: conPct ? ['TOTAL:', E(total), P(total ? 1 : 0)] : ['TOTAL:', E(total)], k: 'total' }])
    };
  }

  function docSecretario(ctx) {
    const { cfg, cats, movs, F, saldos } = ctx;
    const lista = filtrar(movs, { anio: F.anio, mes: F.mes, tipo: 'all', cats: [] });
    const g = porCategoria(lista, cats, 'gasto', true), i = porCategoria(lista, cats, 'ingreso', true);
    const sum = a => a.reduce((s, x) => s + x.c, 0);
    const meta = [['Nombre', cfg.nombre || ''], ['Periodo', etiquetaPeriodo(F.anio, F.mes)]];
    // informe de un mes: añade los saldos que estén anotados (si no hay, no sale la línea)
    if (F.anio !== 'all' && F.mes !== 'all') {
      const ym = ymDe(F.anio, F.mes);
      const ini = saldoIni(saldos, ym), fin = saldoFin(saldos, ym);
      if (ini !== null) meta.push(['Saldo inicio de mes', E(ini)]);
      if (fin !== null) meta.push(['Saldo fin de mes', E(fin)]);
    }
    return {
      id: 'secretario', titulo: 'PARA EL SECRETARIO', meta,
      secciones: [seccionResumen('GASTOS', 'gasto', g, sum(g)), seccionResumen('INGRESOS', 'ingreso', i, sum(i))],
      notas: [], orient: 'p', hoja: 'Secretario', archivo: `Secretario_${slugPeriodo(F.anio, F.mes)}`, vacio: !lista.length
    };
  }

  function seccionesResumen(lista, cats, F, conPct) {
    const out = [];
    const incluirCeros = !F.cats.length;
    for (const [tipo, titulo, tono] of [['gasto', 'GASTOS', 'gasto'], ['ingreso', 'INGRESOS', 'ingreso']]) {
      if (F.tipo !== 'all' && F.tipo !== tipo) continue;
      let filas = porCategoria(lista, cats, tipo, incluirCeros);
      if (F.cats.length) filas = filas.filter(r => F.cats.indexOf(claveCat(tipo, r.nombre)) >= 0);
      out.push(seccionResumen(titulo, tono, filas, filas.reduce((s, x) => s + x.c, 0), conPct));
    }
    return out;
  }
  function seccionResultado(t) {
    return { titulo: 'RESULTADO', tono: 'neutro', cols: [{ h: '', w: 3 }, { h: 'Importe', w: 1.3, num: true }], sinCabecera: true,
      filas: [{ c: ['Ingresos', E(t.ing)] }, { c: ['Gastos', E(t.gas)] }, { c: ['Ingresos − gastos', E(t.res)], k: 'total' }] };
  }
  function notaFiltros(F) {
    if (!hayFiltroDeContenido(F)) return [];
    const partes = [];
    if (F.tipo !== 'all') partes.push(F.tipo === 'gasto' ? 'solo gastos' : 'solo ingresos');
    if (F.cats.length) partes.push('categorías: ' + F.cats.map(k => k.split('|')[1]).join(', '));
    return ['Filtrado (' + partes.join('; ') + ').'];
  }

  function docMensual(ctx) {
    const { cfg, cats, movs, saldos } = ctx;
    const per = periodoEfectivo(ctx.F, movs, 'mes');
    const F = Object.assign({}, ctx.F, per);
    const ym = ymDe(F.anio, F.mes);
    const lista = ordenar(filtrar(movs, F));
    const secs = seccionesResumen(lista, cats, F, false);
    secs.push(seccionResultado(totales(lista)));
    for (const [tipo, titulo, tono, h] of [['gasto', 'DETALLE DE GASTOS', 'gasto', 'Coste'], ['ingreso', 'DETALLE DE INGRESOS', 'ingreso', 'Ingreso']]) {
      if (F.tipo !== 'all' && F.tipo !== tipo) continue;
      const del = lista.filter(m => m.tipo === tipo);
      secs.push({ titulo, tono, cols: [{ h: 'Categoría', w: 1.6 }, { h: 'Concepto', w: 3.2 }, { h, w: 1.1, num: true }],
        filas: del.map(m => ({ c: [m.categoria, m.concepto, E(cents(m.importe))] }))
          .concat([{ c: ['TOTAL:', '', E(del.reduce((a, m) => a + cents(m.importe), 0))], k: 'total' }]) });
    }
    return {
      id: 'mensual', titulo: 'Informe mensual',
      meta: [['Nombre', cfg.nombre || ''], ['Año', String(F.anio)], ['Mes', cap(MESES[F.mes - 1])],
        ['Saldo inicio mes', EoTexto(saldoIni(saldos, ym))], ['Saldo fin de mes', EoTexto(saldoFin(saldos, ym))]],
      secciones: secs, notas: notaFiltros(F), orient: 'p', hoja: 'Mensual',
      archivo: `Informe_mensual_${slugPeriodo(F.anio, F.mes)}`, vacio: !lista.length
    };
  }

  function docAnual(ctx) {
    const { cfg, cats, movs, saldos } = ctx;
    const F = Object.assign({}, ctx.F, periodoEfectivo(ctx.F, movs, 'anio'));
    const lista = filtrar(movs, F);
    const secs = seccionesResumen(lista, cats, F, true);
    secs.push(seccionResultado(totales(lista)));
    const meta = [['Nombre', cfg.nombre || ''], ['Año', String(F.anio)]];
    const ini = saldoFin(saldos, ymDe(F.anio - 1, 12)), fin = saldoFin(saldos, ymDe(F.anio, 12));
    if (ini !== null) meta.push(['Saldo inicio año', E(ini)]);
    if (fin !== null) meta.push(['Saldo fin de año', E(fin)]);
    return {
      id: 'anual', titulo: 'Informe anual', meta,
      secciones: secs, notas: notaFiltros(F), orient: 'p', hoja: 'Anual', archivo: `Informe_anual_${F.anio}`, vacio: !lista.length
    };
  }

  function docMeses(ctx) {
    const { cfg, movs, saldos } = ctx;
    const F = Object.assign({}, ctx.F, periodoEfectivo(ctx.F, movs, 'anio'));
    const serie = serieMensual(movs, F, saldos);
    const t = serie.reduce((a, x) => ({ ing: a.ing + x.ing, gas: a.gas + x.gas }), { ing: 0, gas: 0 });
    const conSaldos = serie.some(x => x.ini !== null || x.fin !== null);
    const cols = [{ h: 'Mes', w: 1.4 }]
      .concat(conSaldos ? [{ h: 'Saldo inicial', w: 1.2, num: true }] : [],
        [{ h: 'Ingresos', w: 1.2, num: true }, { h: 'Gastos', w: 1.2, num: true }, { h: 'Resultado', w: 1.2, num: true }],
        conSaldos ? [{ h: 'Saldo final', w: 1.2, num: true }] : []);
    const fila = (et, ini, ing, gas, res, fin) => [et].concat(conSaldos ? [ini] : [], [ing, gas, res], conSaldos ? [fin] : []);
    return {
      id: 'meses', titulo: 'Informe por meses',
      meta: [['Nombre', cfg.nombre || ''], ['Año', String(F.anio)]],
      secciones: [{
        titulo: 'EVOLUCIÓN MENSUAL', tono: 'neutro', cols,
        filas: serie.map(x => ({ c: fila(etiquetaMes(x.ym, false), EoNull(x.ini), E(x.ing), E(x.gas), E(x.res), EoNull(x.fin)) }))
          .concat([{ c: fila('TOTAL', null, E(t.ing), E(t.gas), E(t.ing - t.gas), null), k: 'total' }])
      }],
      notas: notaFiltros(F), orient: 'p', hoja: 'Por meses', archivo: `Informe_por_meses_${F.anio}`, vacio: !serie.length
    };
  }

  function docCatMeses(ctx) {
    const { cfg, cats, movs } = ctx;
    const F = Object.assign({}, ctx.F, periodoEfectivo(ctx.F, movs, 'anio'));
    const meses = mesesRango(movs, F.anio);
    const lista = filtrar(movs, F);
    const cols = [{ h: 'Categoría', w: 2.6 }].concat(meses.map(ym => ({ h: etiquetaMes(ym, true), w: 1, num: true })), [{ h: 'Total', w: 1.2, num: true }]);
    const secs = [];
    const totMes = {};
    for (const [tipo, titulo, tono] of [['gasto', 'GASTOS', 'gasto'], ['ingreso', 'INGRESOS', 'ingreso']]) {
      if (F.tipo !== 'all' && F.tipo !== tipo) continue;
      let nombres = porCategoria(lista, cats, tipo, !F.cats.length).map(r => r.nombre);
      if (F.cats.length) nombres = nombres.filter(n => F.cats.indexOf(claveCat(tipo, n)) >= 0);
      const celda = (n, ym) => lista.filter(m => m.tipo === tipo && m.categoria === n && m.fecha.slice(0, 7) === ym).reduce((a, m) => a + cents(m.importe), 0);
      const filas = nombres.map(n => { const v = meses.map(ym => celda(n, ym)); return { c: [n].concat(v.map(E), [E(v.reduce((a, b) => a + b, 0))]) }; });
      const tm = meses.map(ym => lista.filter(m => m.tipo === tipo && m.fecha.slice(0, 7) === ym).reduce((a, m) => a + cents(m.importe), 0));
      totMes[tipo] = tm;
      filas.push({ c: ['TOTAL'].concat(tm.map(E), [E(tm.reduce((a, b) => a + b, 0))]), k: 'total' });
      secs.push({ titulo, tono, cols, zeroDash: true, filas });
    }
    if (totMes.gasto && totMes.ingreso) {
      const d = meses.map((_, i) => totMes.ingreso[i] - totMes.gasto[i]);
      secs.push({ titulo: 'RESULTADO DEL MES (INGRESOS − GASTOS)', tono: 'neutro', cols, sinCabecera: true, zeroDash: true,
        filas: [{ c: ['RESULTADO'].concat(d.map(E), [E(d.reduce((a, b) => a + b, 0))]), k: 'total' }] });
    }
    return {
      id: 'catmeses', titulo: 'Categorías por meses',
      meta: [['Nombre', cfg.nombre || ''], ['Año', String(F.anio)]],
      secciones: secs, notas: notaFiltros(F), orient: meses.length > 4 ? 'l' : 'p', hoja: 'Categorías por meses',
      archivo: `Categorias_por_meses_${F.anio}`, vacio: !meses.length
    };
  }

  function docDetalle(ctx) {
    const { cfg, movs, F } = ctx;
    const lista = ordenar(filtrar(movs, F));
    const t = totales(lista);
    return {
      id: 'detalle', titulo: 'Movimientos',
      meta: [['Nombre', cfg.nombre || ''], ['Periodo', etiquetaPeriodo(F.anio, F.mes)]],
      secciones: [{
        titulo: '', tono: 'neutro',
        cols: [{ h: 'Fecha', w: 1.1 }, { h: 'Categoría', w: 1.7 }, { h: 'Concepto', w: 3 }, { h: 'Ingreso', w: 1.1, num: true }, { h: 'Gasto', w: 1.1, num: true }],
        filas: lista.map(m => ({ c: [fmtFecha(m), m.categoria, m.concepto, m.tipo === 'ingreso' ? E(cents(m.importe)) : null, m.tipo === 'gasto' ? E(cents(m.importe)) : null] }))
          .concat([{ c: ['TOTAL', '', '', E(t.ing), E(t.gas)], k: 'total' }, { c: ['Ingresos − gastos', '', '', E(t.res), null], k: 'total' }])
      }],
      notas: notaFiltros(F), orient: 'p', hoja: 'Movimientos', archivo: `Movimientos_${slugPeriodo(F.anio, F.mes)}`, vacio: !lista.length
    };
  }

  /* Gastos ordinarios: los gastos de la categoría «Ordinarios» (o la que se llame parecido), uno a uno.
     Pensado para compartir con el director: no lleva saldos ni ingresos. */
  function catsOrdinarias(cats) {
    return catsDe(cats, 'gasto').filter(n => { const t = sinAcentos(n); return t.indexOf('ordinari') >= 0 && t.indexOf('extra') < 0; });
  }
  function docOrdinarios(ctx) {
    const { cfg, cats, movs, F } = ctx;
    const nombres = catsOrdinarias(cats);
    const lista = ordenar(filtrar(movs, { anio: F.anio, mes: F.mes, tipo: 'gasto', cats: [] })).filter(m => nombres.indexOf(m.categoria) >= 0);
    const total = lista.reduce((a, m) => a + cents(m.importe), 0);
    return {
      id: 'ordinarios', titulo: 'GASTOS ORDINARIOS',
      meta: [['Nombre', cfg.nombre || ''], ['Periodo', etiquetaPeriodo(F.anio, F.mes)]],
      secciones: [{
        titulo: 'GASTOS ORDINARIOS', tono: 'gasto',
        cols: [{ h: 'Fecha', w: 1.1 }, { h: 'Concepto', w: 4 }, { h: 'Importe', w: 1.3, num: true }],
        filas: lista.map(m => ({ c: [fmtFecha(m), m.concepto || m.categoria, E(cents(m.importe))] }))
          .concat([{ c: ['TOTAL:', '', E(total)], k: 'total' }])
      }],
      notas: nombres.length ? [] : ['No hay ninguna categoría de gasto llamada «Ordinarios» en la pestaña Categorías.'],
      orient: 'p', hoja: 'Gastos ordinarios', archivo: `Gastos_ordinarios_${slugPeriodo(F.anio, F.mes)}`,
      vacio: !lista.length, sinCategoria: !nombres.length
    };
  }

  /* Presupuesto: lo previsto, la parte que toca hasta un mes, lo real y la diferencia.
     ctx.pres = { '2027': partidas }, ctx.hasta = mes (por defecto, el último que ya ha llegado), ctx.hoy = 'AAAA-MM-DD' */
  function docPresupuesto(ctx) {
    const { cfg, cats, movs, F, hoy } = ctx, anio = F.anio, partidas = (ctx.pres || {})[anio] || {};
    const ya = +hoy.slice(0, 4), tope = anio < ya ? 12 : anio === ya ? +hoy.slice(5, 7) : 0;
    const hasta = Math.min(tope, ctx.hasta || tope), base = { id: 'presupuesto', titulo: `Presupuesto ${anio}`, orient: 'p', hoja: 'Presupuesto', notas: [], secciones: [] };
    if (!Object.keys(partidas).length) return Object.assign(base, { meta: [], archivo: `Presupuesto_${anio}`, vacio: true });
    const D = (c, tipo) => ({ n: c / 100, f: 'dif', mal: tipo === 'gasto' ? c > 0 : c < 0 }); // por encima en gastos o por debajo en ingresos
    const orden = tipo => { const l = catsDe(cats, tipo); return (a, b) => (l.indexOf(a.nombre) + 1 || 99) - (l.indexOf(b.nombre) + 1 || 99); };
    let desde = 1, sinPrever = false;
    for (const [tipo, titulo] of [['gasto', 'GASTOS'], ['ingreso', 'INGRESOS']]) {
      const r = seguirPresupuesto(movs, partidas, anio, hasta, tipo), filas = r.filas.filter(f => f.anual !== null || f.real).sort(orden(tipo)), t = r.total;
      desde = r.desde;
      if (!filas.length) continue;
      if (!hasta) {
        base.secciones.push({ titulo, tono: tipo, cols: [{ h: 'Categoría', w: 3 }, { h: 'Para el año', w: 1.4, num: true }, { h: 'Al mes', w: 1.3, num: true }],
          filas: filas.map(f => ({ c: [f.nombre, E(f.anual), E(Math.round(f.anual / 12))] })).concat([{ c: ['TOTAL', E(t.anual), E(Math.round(t.anual / 12))], k: 'total' }]) });
        continue;
      }
      if (filas.some(f => f.anual === null)) sinPrever = true;
      base.secciones.push({ titulo, tono: tipo,
        cols: [{ h: 'Categoría', w: 2.5 }, { h: desde > 1 ? 'Previsto' : 'Previsto año', w: 1.35, num: true }, { h: 'Toca', w: 1.25, num: true }, { h: 'Real', w: 1.25, num: true }, { h: 'Diferencia', w: 1.3, num: true }, { h: '% usado', w: 0.95, num: true }],
        filas: filas.map(f => ({ c: [f.nombre, f.anual === null ? null : E(f.techo), f.anual === null ? null : E(f.toca), E(f.real), D(f.dif, tipo), f.techo ? P(f.real / f.techo) : null] }))
          .concat([{ c: ['TOTAL', E(t.techo), E(t.toca), E(t.real), D(t.dif, tipo), t.techo ? P(t.real / t.techo) : null], k: 'total' }]) });
    }
    if (hasta) for (const [tipo, titulo] of [['gasto', 'GASTOS, MES A MES'], ['ingreso', 'INGRESOS, MES A MES']]) {
      const r = seguirPresupuesto(movs, partidas, anio, hasta, tipo);
      if (!r.total.anual) continue;
      const ms = r.porMes.filter(x => x.dentro && x.m <= hasta);
      base.secciones.push({ titulo, tono: tipo, junta: true, cols: [{ h: 'Mes', w: 2 }, { h: 'Toca', w: 1.3, num: true }, { h: 'Real', w: 1.3, num: true }, { h: 'Diferencia', w: 1.3, num: true }, { h: 'Acumulado', w: 1.3, num: true }],
        filas: ms.map(x => ({ c: [cap(MESES[x.m - 1]), E(x.toca), E(x.real), D(x.real - x.toca, tipo), D(x.acReal - x.acToca, tipo)] }))
          .concat([{ c: ['TOTAL', E(r.total.toca), E(r.total.real), D(r.total.dif, tipo), null], k: 'total' }]) });
    }
    if (hasta) base.notas.push('A cada mes le toca la doceava parte de lo previsto para el año. La diferencia es lo real menos lo que toca.');
    if (hasta && desde > 1) base.notas.push(`Solo hay movimientos desde ${MESES[desde - 1]}: lo previsto es la parte del año de ${MESES[desde - 1]} a diciembre.`);
    if (sinPrever) base.notas.push('Las categorías sin cifra prevista no estaban en el presupuesto.');
    if (hasta && anio === ya && hasta === tope) base.notas.push(`${cap(MESES[hasta - 1])} aún no ha terminado: datos hasta el día ${+hoy.slice(8)}.`);
    return Object.assign(base, {
      meta: [['Nombre', cfg.nombre || ''], ['Año', String(anio)], ['Periodo', !hasta ? 'Todo el año' : hasta === desde ? cap(MESES[hasta - 1]) : `${cap(MESES[desde - 1])} a ${MESES[hasta - 1]}`]],
      archivo: `Presupuesto_${anio}${hasta && hasta < 12 ? '_hasta_' + MESES[hasta - 1] : ''}`, vacio: !base.secciones.length
    });
  }

  const CONSTRUCTORES = { secretario: docSecretario, ordinarios: docOrdinarios, mensual: docMensual, anual: docAnual, meses: docMeses, catmeses: docCatMeses, detalle: docDetalle, presupuesto: docPresupuesto };
  const construirInforme = (id, ctx) => CONSTRUCTORES[id](ctx);

  /** texto de una celda tal y como se ve en PDF y en pantalla */
  function textoCelda(c, sec) {
    if (c === null || c === undefined) return '';
    if (typeof c !== 'object') return String(c);
    if (c.f === 'pct') return (Math.round(c.n * 1000) / 10).toLocaleString('es-ES', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + ' %';
    if (sec && sec.zeroDash && Math.abs(c.n) < 0.005) return '–';
    return (c.f === 'dif' && c.n >= 0.005 ? '+' : '') + eur(c.n);
  }

  g.Core = {
    MESES, MES_C, cap, pad2, cents, eur, eurC, fmtFecha, etiquetaPeriodo, slugPeriodo,
    FILTRO_VACIO, claveCat, pasa, filtrar, hayFiltroDeContenido, ordenar,
    ymDe, ymAnterior, saldoIni, saldoFin, saldoSugerido,
    totales, catsDe, porCategoria, mesesRango, etiquetaMes,
    serieMensual, sinAcentos, raiz, faltan, iguales, habituales, porConcepto, seguirPresupuesto, aniosConDatos, periodoEfectivo, periodoDeInforme, INFORMES, construirInforme, catsOrdinarias, textoCelda
  };
})(typeof window !== 'undefined' ? window : globalThis);
