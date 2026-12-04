(function (global) {
  'use strict';

  function getThemeColors() {
    const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
    return {
      text: isDark ? '#e2e8f0' : '#334155',
      muted: isDark ? '#94a3b8' : '#64748b',
      grid: isDark ? 'rgba(148,163,184,0.14)' : 'rgba(148,163,184,0.25)',
      surface: isDark ? '#111827' : '#ffffff'
    };
  }

  function prepCanvas(canvas) {
    if (!canvas) return null;
    const rect = canvas.parentElement.getBoundingClientRect();
    const width = Math.max(240, Math.floor(rect.width));
    const height = Math.max(180, Math.floor(rect.height));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    return { ctx, width, height };
  }

  function compactAmount(n) {
    const abs = Math.abs(n);
    if (abs >= 1000000) return (n / 1000000).toFixed(1) + 'M';
    if (abs >= 1000) return Math.round(n / 1000) + 'k';
    return String(Math.round(n));
  }

  function drawEmptyChart(ctx, width, height, message) {
    const c = getThemeColors();
    ctx.fillStyle = c.muted;
    ctx.font = '500 13px Inter, Segoe UI, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(message || 'Sin datos suficientes para graficar', width / 2, height / 2);
  }

  function drawGroupedBarChart(canvas, labels, seriesList) {
    const prep = prepCanvas(canvas);
    if (!prep) return;
    const { ctx, width, height } = prep;
    const c = getThemeColors();

    const allVals = seriesList.flatMap((s) => s.values);
    const maxVal = Math.max(0, ...allVals);
    if (!labels.length || maxVal <= 0) {
      drawEmptyChart(ctx, width, height, 'Cargá ingresos o egresos para ver la comparación');
      return;
    }

    const pad = { top: 18, right: 14, bottom: 32, left: 48 };
    const cw = width - pad.left - pad.right;
    const ch = height - pad.top - pad.bottom;

    ctx.font = '500 11px Inter, Segoe UI, sans-serif';
    const steps = 4;
    for (let i = 0; i <= steps; i++) {
      const y = pad.top + (ch * i) / steps;
      const val = maxVal * (1 - i / steps);
      ctx.strokeStyle = c.grid;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(pad.left, y);
      ctx.lineTo(width - pad.right, y);
      ctx.stroke();

      ctx.fillStyle = c.muted;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText('$' + compactAmount(val), pad.left - 6, y);
    }

    const groupW = cw / labels.length;
    const barCount = seriesList.length;
    const innerW = Math.min(groupW * 0.72, barCount * 28);
    const barW = Math.max(6, (innerW - (barCount - 1) * 4) / barCount);

    labels.forEach((lbl, idx) => {
      const gx = pad.left + idx * groupW + (groupW - innerW) / 2;
      seriesList.forEach((ser, sIdx) => {
        const val = Math.max(0, ser.values[idx] || 0);
        const bh = (val / maxVal) * ch;
        const bx = gx + sIdx * (barW + 4);
        const by = pad.top + ch - bh;
        ctx.fillStyle = ser.color;
        ctx.beginPath();
        if (ctx.roundRect) {
          ctx.roundRect(bx, by, barW, bh, [4, 4, 0, 0]);
        } else {
          ctx.rect(bx, by, barW, bh);
        }
        ctx.fill();
      });

      ctx.fillStyle = c.text;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.font = '600 11px Inter, Segoe UI, sans-serif';
      const shortLbl = lbl.length > 10 ? lbl.slice(0, 9) + '…' : lbl;
      ctx.fillText(shortLbl, pad.left + idx * groupW + groupW / 2, pad.top + ch + 9);
    });
  }

  function drawDonutChart(canvas, slices, centerTitle) {
    const prep = prepCanvas(canvas);
    if (!prep) return;
    const { ctx, width, height } = prep;
    const c = getThemeColors();

    const positiveSlices = slices.filter((s) => s.value > 0);
    const total = positiveSlices.reduce((sum, s) => sum + s.value, 0);
    if (!total) {
      drawEmptyChart(ctx, width, height, 'Sin movimientos en el período');
      return;
    }

    const cx = width / 2;
    const cy = height / 2;
    const radius = Math.min(width, height) * 0.41;
    const innerR = radius * 0.6;

    let angle = -Math.PI / 2;
    positiveSlices.forEach((slice) => {
      const span = (slice.value / total) * Math.PI * 2;
      ctx.beginPath();
      ctx.arc(cx, cy, radius, angle, angle + span);
      ctx.arc(cx, cy, innerR, angle + span, angle, true);
      ctx.closePath();
      ctx.fillStyle = slice.color;
      ctx.fill();
      ctx.strokeStyle = c.surface;
      ctx.lineWidth = 2;
      ctx.stroke();
      angle += span;
    });

    ctx.fillStyle = c.text;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '700 13px Inter, Segoe UI, sans-serif';
    ctx.fillText(centerTitle || 'Total', cx, cy - 8);
    ctx.font = '600 12px Inter, Segoe UI, sans-serif';
    ctx.fillStyle = c.muted;
    ctx.fillText('$' + compactAmount(total), cx, cy + 10);
  }

  function drawLineChart(canvas, labels, values, lineColor) {
    const prep = prepCanvas(canvas);
    if (!prep) return;
    const { ctx, width, height } = prep;
    const c = getThemeColors();

    if (!labels.length || values.every((v) => v === 0)) {
      drawEmptyChart(ctx, width, height, 'Sin historial mensual aún');
      return;
    }

    const pad = { top: 20, right: 34, bottom: 32, left: 50 };
    const cw = width - pad.left - pad.right;
    const ch = height - pad.top - pad.bottom;

    let minV = Math.min(0, ...values);
    let maxV = Math.max(0, ...values);
    if (minV === maxV) maxV = minV + 100;
    const range = maxV - minV;

    ctx.font = '500 11px Inter, Segoe UI, sans-serif';
    for (let i = 0; i <= 4; i++) {
      const y = pad.top + (ch * i) / 4;
      const val = maxV - (range * i) / 4;
      ctx.strokeStyle = c.grid;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(pad.left, y);
      ctx.lineTo(width - pad.right, y);
      ctx.stroke();

      ctx.fillStyle = c.muted;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText('$' + compactAmount(val), pad.left - 6, y);
    }

    if (minV < 0 && maxV > 0) {
      const zeroY = pad.top + ((maxV - 0) / range) * ch;
      ctx.strokeStyle = c.muted;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(pad.left, zeroY);
      ctx.lineTo(width - pad.right, zeroY);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    const points = values.map((v, i) => ({
      x: labels.length === 1 ? pad.left + cw / 2 : pad.left + (i / (labels.length - 1)) * cw,
      y: pad.top + ((maxV - v) / range) * ch,
      v
    }));

    ctx.strokeStyle = lineColor || '#2563eb';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    points.forEach((pt, idx) => {
      if (idx === 0) ctx.moveTo(pt.x, pt.y);
      else ctx.lineTo(pt.x, pt.y);
    });
    ctx.stroke();

    points.forEach((pt, idx) => {
      ctx.fillStyle = pt.v < 0 ? '#dc2626' : (lineColor || '#2563eb');
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, 4.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = c.surface;
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.fillStyle = c.text;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.font = '600 11px Inter, Segoe UI, sans-serif';
      ctx.fillText(labels[idx], pt.x, pad.top + ch + 9);
    });
  }

  function renderLegend(container, items) {
    if (!container) return;
    container.innerHTML = items
      .map(
        (it) =>
          `<span class="legend-item"><span class="legend-swatch" style="background:${it.color}"></span>${it.label}</span>`
      )
      .join('');
  }

  global.ExpenseCharts = {
    drawGroupedBarChart,
    drawDonutChart,
    drawLineChart,
    renderLegend
  };
})(window);
