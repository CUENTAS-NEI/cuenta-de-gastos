/* Mis Cuentas — gráficos SVG propios (sin librerías). */
(function (g) {
  'use strict';
  const NS = 'http://www.w3.org/2000/svg';

  function escala(max, n) {
    if (!(max > 0)) max = 1;
    const paso0 = max / n, mag = Math.pow(10, Math.floor(Math.log10(paso0)));
    const paso = [1, 2, 2.5, 5, 10].map(x => x * mag).find(x => x >= paso0);
    const hi = Math.ceil(max / paso - 1e-9) * paso;
    const ticks = []; for (let v = 0; v <= hi + paso / 2; v += paso) ticks.push(Math.round(v * 100) / 100);
    return { hi, ticks };
  }
  const NF = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 2, useGrouping: 'always' });
  const NF0 = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 0, useGrouping: 'always' });
  const corto = v => v >= 10000 ? NF.format(Math.round(v / 100) / 10) + ' mil' : NF.format(v);
  const el = (tag, at) => { const e = document.createElementNS(NS, tag); for (const k in at) e.setAttribute(k, at[k]); return e; };

  function tooltip(cont) {
    let t = cont.querySelector('.tt');
    if (!t) { t = document.createElement('div'); t.className = 'tt'; t.hidden = true; cont.appendChild(t); }
    return {
      show(html, x, y) {
        t.innerHTML = html; t.hidden = false;
        const w = t.offsetWidth, cw = cont.clientWidth;
        t.style.left = Math.max(0, Math.min(cw - w, x - w / 2)) + 'px';
        t.style.top = Math.max(0, y - t.offsetHeight - 10) + 'px';
      },
      hide() { t.hidden = true; }
    };
  }

  /** columnas por mes.
      datos = [{ ym, et, ...valores }]; opts = { series: [{k, color}], sel: ym|null, alto, aria, html(d), alTocar(d), valores, linea, todas }
      valores: la cifra encima de cada columna, sin eje (para pocas columnas y una sola serie).
      linea: un valor de referencia, dibujado de lado a lado. todas: escribe la etiqueta de cada columna.
      Con ratón enseña el detalle al pasar; al tocar un mes llama a alTocar. */
  function columnas(cont, datos, opts) {
    cont.innerHTML = '';
    if (!datos.length) return;
    const W = Math.max(260, cont.clientWidth), H = opts.alto || 210, m = opts.valores ? { t: 26, r: 0, b: 26, l: 0 } : { t: 10, r: 4, b: 26, l: 46 };
    const iw = W - m.l - m.r, ih = H - m.t - m.b, S = opts.series;
    const sc = escala(Math.max(opts.linea || 0, ...datos.flatMap(d => S.map(s => d[s.k]))), 4), Y = v => m.t + ih - v / sc.hi * ih;
    const svg = el('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': opts.aria });
    if (opts.valores) { sc.hi = Math.max(1, ...datos.map(d => d[S[0].k])); svg.appendChild(el('line', { x1: 0, x2: W, y1: Y(0), y2: Y(0), class: 'eje' })); }
    else sc.ticks.forEach(t => {
      svg.appendChild(el('line', { x1: m.l, x2: W - m.r, y1: Y(t), y2: Y(t), class: t === 0 ? 'eje' : 'rejilla' }));
      const tx = el('text', { x: m.l - 8, y: Y(t) + 4, 'text-anchor': 'end', class: 'tick' }); tx.textContent = corto(t); svg.appendChild(tx);
    });
    const banda = iw / datos.length, bw = Math.max(3, Math.min(opts.valores ? 24 : 22, (banda - 10 - 2 * (S.length - 1)) / S.length));
    const grupo = bw * S.length + 2 * (S.length - 1);
    const paso = opts.todas ? 1 : Math.max(1, Math.ceil(datos.length / Math.max(1, Math.floor(iw / 36)))); // no amontonar etiquetas
    const zonas = [];
    datos.forEach((d, i) => {
      const cx = m.l + banda * i + banda / 2, sel = opts.sel && d.ym === opts.sel;
      const gr = el('g', { class: 'mes' + (sel ? ' sel' : opts.sel ? ' otro' : '') });
      S.forEach((s, j) => {
        const v = d[s.k]; if (!(v > 0)) return;
        const x = cx - grupo / 2 + j * (bw + 2), h = Math.max(1.5, Y(0) - Y(v)), y = Y(0) - h, r = Math.min(4, bw / 2, h);
        gr.appendChild(el('path', { d: `M${x},${Y(0)}V${y + r}a${r},${r} 0 0 1 ${r},${-r}h${bw - 2 * r}a${r},${r} 0 0 1 ${r},${r}V${Y(0)}Z`, fill: `var(${s.color})` }));
      });
      if (opts.valores) {
        const v = d[S[0].k], tx = el('text', { x: cx, y: Y(v) - 8, 'text-anchor': 'middle', class: 'cifra' }); tx.textContent = NF0.format(v); gr.appendChild(tx);
      }
      if (sel || (datos.length - 1 - i) % paso === 0) {
        const tx = el('text', { x: cx, y: H - 8, 'text-anchor': 'middle', class: 'tick' }); tx.textContent = d.et; gr.appendChild(tx);
      }
      svg.appendChild(gr);
      const z = el('rect', { x: cx - banda / 2, y: 0, width: banda, height: H, class: 'zona', 'data-i': i });
      zonas.push(z);
    });
    if (opts.linea) svg.appendChild(el('line', { x1: m.l, x2: W - m.r, y1: Y(opts.linea), y2: Y(opts.linea), class: 'referencia' }));
    zonas.forEach(z => svg.appendChild(z));
    cont.appendChild(svg);
    const tt = tooltip(cont);
    const quitar = () => { tt.hide(); zonas.forEach(z => z.classList.remove('on')); };
    svg.addEventListener('pointermove', e => {
      const z = e.target.closest('.zona'); if (!z || e.pointerType !== 'mouse') return;
      quitar(); z.classList.add('on');
      const i = +z.dataset.i, d = datos[i];
      tt.show(opts.html(d), m.l + banda * i + banda / 2, Y(Math.max(opts.linea || 0, ...S.map(s => d[s.k]))));
    });
    svg.addEventListener('pointerleave', quitar);
    if (opts.alTocar) {
      svg.classList.add('tocable');
      svg.addEventListener('click', e => { const z = e.target.closest('.zona'); if (z) opts.alTocar(datos[+z.dataset.i]); });
    }
  }

  g.Charts = { columnas };
})(window);
