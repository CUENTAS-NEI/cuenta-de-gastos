/* Cuenta de gastos — PDF de un informe (usa pdf-lib, incluida en /vendor).
   Diseño: cabecera centrada con los datos en tarjetas, tablas centradas en la página,
   bandas de sección con el color de cada tipo, filas cebreadas y pie centrado. */
(function (g) {
  'use strict';

  // colores de la app (css/app.css)
  const HEX = h => [parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255];
  const INK = HEX('#15202b'), INK2 = HEX('#4c5a68'), INK3 = HEX('#75828f');
  const RULE = HEX('#d6dce2'), RULE2 = HEX('#e7ebef'), ZEBRA = HEX('#f6f8fa'), TARJETA = HEX('#f1f4f7');
  const TONO = {
    gasto: { fondo: HEX('#fce4d6'), acento: HEX('#eb6834'), texto: HEX('#ad4518'), suave: HEX('#fef4ee') },
    ingreso: { fondo: HEX('#e2efda'), acento: HEX('#2a78d6'), texto: HEX('#1c5cab'), suave: HEX('#f1f7ee') },
    neutro: { fondo: HEX('#e7ebef'), acento: HEX('#15202b'), texto: HEX('#15202b'), suave: HEX('#f3f5f7') }
  };

  async function crearPdf(doc, textoCelda, PDFLib) {
    const { PDFDocument, StandardFonts, rgb } = PDFLib;
    const pdf = await PDFDocument.create();
    pdf.setTitle(doc.titulo + (doc.meta[1] ? ' — ' + plano(doc.meta[1][1]) : ''));
    pdf.setCreator('Cuenta de gastos');
    const fR = await pdf.embedFont(StandardFonts.Helvetica);
    const fB = await pdf.embedFont(StandardFonts.HelveticaBold);
    const fI = await pdf.embedFont(StandardFonts.HelveticaOblique);
    const juego = new Set(fR.getCharacterSet());
    const limpio = s => Array.from(String(s)).map(ch => juego.has(ch.codePointAt(0)) ? ch : (ch === '−' ? '-' : '?')).join('');
    const C = a => rgb(a[0], a[1], a[2]);
    function plano(v) { return v && typeof v === 'object' ? textoCelda(v) : String(v == null ? '' : v); }

    const land = doc.orient === 'l';
    const W = land ? 841.89 : 595.28, H = land ? 595.28 : 841.89, M = land ? 32 : 48;
    const ancho = W - 2 * M, ABAJO = M + 26;
    const paginas = [];
    let pg, y;
    const nueva = () => { pg = pdf.addPage([W, H]); paginas.push(pg); y = H - M; };
    const texto = (s, x, yy, f, sz, col) => pg.drawText(limpio(s), { x, y: yy, size: sz, font: f, color: C(col || INK) });
    const anchoT = (s, f, sz) => f.widthOfTextAtSize(limpio(s), sz);
    const centrado = (s, yy, f, sz, col, cx) => texto(s, (cx === undefined ? W / 2 : cx) - anchoT(s, f, sz) / 2, yy, f, sz, col);
    // texto con letras separadas, centrado en cx
    function espaciadoCentrado(s, yy, f, sz, sp, col, cx) {
      s = limpio(s);
      const w = anchoT(s, f, sz) + sp * (s.length - 1);
      pg.drawText(s, { x: (cx === undefined ? W / 2 : cx) - w / 2, y: yy, size: sz, font: f, color: C(col), characterSpacing: sp });
    }
    const rect = (x, yTop, w, h, col) => pg.drawRectangle({ x, y: yTop - h, width: w, height: h, color: C(col) });
    const linea = (x1, x2, yy, grosor, col) => pg.drawLine({ start: { x: x1, y: yy }, end: { x: x2, y: yy }, thickness: grosor, color: C(col) });
    function redondeado(x, yTop, w, h, r, col) {
      const p = `M ${r} 0 H ${w - r} Q ${w} 0 ${w} ${r} V ${h - r} Q ${w} ${h} ${w - r} ${h} H ${r} Q 0 ${h} 0 ${h - r} V ${r} Q 0 0 ${r} 0 Z`;
      pg.drawSvgPath(p, { x, y: yTop, color: C(col), borderWidth: 0 });
    }

    function partir(s, f, sz, max) {
      const palabras = limpio(s).split(/\s+/).filter(Boolean);
      const lineas = []; let act = '';
      for (let w of palabras) {
        while (anchoT(w, f, sz) > max && w.length > 1) { // palabra más larga que la columna
          let k = w.length; while (k > 1 && anchoT(w.slice(0, k), f, sz) > max) k--;
          if (act) { lineas.push(act); act = ''; }
          lineas.push(w.slice(0, k)); w = w.slice(k);
        }
        const prueba = act ? act + ' ' + w : w;
        if (anchoT(prueba, f, sz) <= max) act = prueba; else { if (act) lineas.push(act); act = w; }
      }
      if (act) lineas.push(act);
      return lineas.length ? lineas.slice(0, 4) : [''];
    }

    /* ---------- cabecera ---------- */
    nueva();
    // marca
    espaciadoCentrado('CUENTA DE GASTOS', y - 8, fB, 7.5, 2, TONO.gasto.acento);
    y -= 20;
    // título
    const tit = doc.titulo;
    let szT = 20; while (anchoT(tit, fB, szT) > ancho && szT > 12) szT -= 1;
    centrado(tit, y - szT + 4, fB, szT, INK);
    y -= szT + 6;
    // filete corto de acento bajo el título
    pg.drawRectangle({ x: W / 2 - 18, y: y - 2, width: 36, height: 2, color: C(TONO.gasto.acento) });
    y -= 18;

    // datos (nombre, periodo, saldos…) en tarjetas centradas
    const tarjetas = doc.meta.map(([k, v]) => {
      const et = limpio(k).toUpperCase(), val = plano(v) || '—';
      const w = Math.max(anchoT(et, fB, 6.8) + 0.6 * et.length, anchoT(val, fB, 10.5)) + 28;
      return { et, val, w: Math.min(Math.max(w, 86), ancho) };
    });
    const GAP = 8, HT = 38;
    const filasT = []; let filaAct = [], anchoAct = 0;
    for (const t of tarjetas) {
      if (filaAct.length && anchoAct + GAP + t.w > ancho) { filasT.push(filaAct); filaAct = []; anchoAct = 0; }
      anchoAct += (filaAct.length ? GAP : 0) + t.w; filaAct.push(t);
    }
    if (filaAct.length) filasT.push(filaAct);
    for (const fila of filasT) {
      const total = fila.reduce((s, t) => s + t.w, 0) + GAP * (fila.length - 1);
      let x = (W - total) / 2;
      for (const t of fila) {
        redondeado(x, y, t.w, HT, 6, TARJETA);
        espaciadoCentrado(t.et, y - 14, fB, 6.8, 0.6, INK3, x + t.w / 2);
        centrado(t.val, y - 29, fB, 10.5, INK, x + t.w / 2);
        x += t.w + GAP;
      }
      y -= HT + GAP;
    }
    y -= 14;

    /* ---------- secciones ---------- */
    for (const sec of doc.secciones) {
      const nc = sec.cols.length;
      const tono = TONO[sec.tono] || TONO.neutro;
      const sz = nc > 8 ? 7.4 : 9.2;
      const lh = sz + 2.8;
      const PAD = nc > 8 ? 4 : 7;
      const FILA_PAD = 5;           // aire arriba y abajo de cada fila
      const pesos = sec.cols.reduce((s, c) => s + c.w, 0);
      // los resúmenes (pocas columnas) van en una tabla estrecha; las listas, a todo el ancho
      const anchoTabla = nc <= 3 && (sec.sinCabecera || sec.cols.some(c => c.h === '%')) ? Math.min(ancho, 380) : ancho;
      const X0 = (W - anchoTabla) / 2, X1 = X0 + anchoTabla;
      const xs = []; let acc = X0;
      sec.cols.forEach(c => { xs.push(acc); acc += anchoTabla * c.w / pesos; });
      const wCol = j => anchoTabla * sec.cols[j].w / pesos;
      const HB = 22;

      const banda = cont => {
        if (!sec.titulo) return;
        rect(X0, y, anchoTabla, HB, tono.fondo);
        rect(X0, y, 3.5, HB, tono.acento);
        texto(sec.titulo + (cont ? '  (continuación)' : ''), X0 + 3.5 + PAD + 2, y - HB / 2 - 3.4, fB, 9.8, tono.texto);
        y -= HB;
      };
      const cabecera = () => {
        if (sec.sinCabecera) { y -= 2; return; }
        const h = lh + 2 * FILA_PAD - 2;
        sec.cols.forEach((c, j) => {
          const t = (c.h || '').toUpperCase();
          const fs = sz - 1.4;
          const x = c.num ? xs[j] + wCol(j) - PAD - anchoT(t, fB, fs) : xs[j] + PAD;
          texto(t, x, y - h / 2 - fs * 0.35, fB, fs, INK2);
        });
        y -= h;
        linea(X0, X1, y, 0.8, INK2);
      };

      const altoFila = f => {
        const tot = f.k === 'total';
        let n = 1;
        f.c.forEach((c, j) => { if (!(sec.cols[j] || {}).num && c && typeof c !== 'object') n = Math.max(n, partir(c, tot ? fB : fR, sz, wCol(j) - 2 * PAD).length); });
        return n * lh + 2 * FILA_PAD;
      };

      const primera = sec.filas.length ? altoFila(sec.filas[0]) : 0;
      if (y - ((sec.titulo ? HB : 0) + (sec.sinCabecera ? 0 : lh + 2 * FILA_PAD) + primera) < ABAJO) nueva();
      if (sec.junta) { // tabla corta: mejor entera en la página siguiente que partida
        const todo = (sec.titulo ? HB : 0) + (sec.sinCabecera ? 0 : lh + 2 * FILA_PAD) + sec.filas.reduce((s, f) => s + altoFila(f), 0) + 4;
        if (y - todo < ABAJO && todo < H - M - ABAJO) nueva();
      }
      banda(false); cabecera();

      let impar = false, primeraTotal = true;
      for (const f of sec.filas) {
        const h = altoFila(f);
        if (y - h < ABAJO) { nueva(); banda(true); cabecera(); impar = false; }
        const tot = f.k === 'total';
        if (tot) {
          rect(X0, y, anchoTabla, h, tono.suave);
          if (primeraTotal) linea(X0, X1, y, 1, INK);
          primeraTotal = false;
        } else {
          if (impar) rect(X0, y, anchoTabla, h, ZEBRA);
          impar = !impar;
        }
        const fnt = tot ? fB : fR;
        const yTxt = k => y - FILA_PAD - lh * (k + 1) + 3;
        f.c.forEach((c, j) => {
          const col = sec.cols[j] || {};
          if (c && typeof c === 'object') {
            const t = textoCelda(c, sec);
            const neg = (c.f === 'eur' && c.n < -0.004) || (c.f === 'dif' && c.mal && Math.abs(c.n) >= 0.005);
            texto(t, xs[j] + wCol(j) - PAD - anchoT(t, fnt, sz), yTxt(0), fnt, sz, neg ? TONO.gasto.texto : (t === '–' ? INK3 : INK));
          } else if (c !== null && c !== undefined && c !== '') {
            partir(c, fnt, sz, wCol(j) - 2 * PAD).forEach((l, k) => {
              const x = col.num ? xs[j] + wCol(j) - PAD - anchoT(l, fnt, sz) : xs[j] + PAD;
              texto(l, x, yTxt(k), fnt, sz, tot ? INK : INK);
            });
          }
        });
        y -= h;
        if (tot && f === sec.filas[sec.filas.length - 1]) {
          // doble filete contable bajo el total final
          linea(X0, X1, y, 0.6, INK); linea(X0, X1, y - 2, 0.6, INK);
          y -= 2;
        }
      }
      if (sec.filas.length && sec.filas[sec.filas.length - 1].k !== 'total') linea(X0, X1, y, 0.6, RULE);
      y -= 22;
    }

    /* ---------- notas ---------- */
    for (const n of doc.notas || []) {
      for (const l of partir(n, fI, 8.5, Math.min(ancho, 440))) {
        if (y - 12 < ABAJO) nueva();
        centrado(l, y - 10, fI, 8.5, INK2); y -= 12;
      }
    }

    /* ---------- pie centrado en todas las páginas ---------- */
    const gen = 'Generado el ' + new Date().toLocaleString('es-ES', { dateStyle: 'short', timeStyle: 'short' });
    paginas.forEach((p, i) => {
      pg = p;
      linea(W / 2 - 120, W / 2 + 120, M + 12, 0.4, RULE);
      centrado(`Cuenta de gastos  ·  ${gen}  ·  Página ${i + 1} de ${paginas.length}`, M, fR, 7.5, INK3);
    });
    return pdf.save();
  }

  g.PDFW = { crearPdf };
})(typeof window !== 'undefined' ? window : globalThis);
