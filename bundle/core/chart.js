// 简单图表：柱状 / 折线。数据由 LLM 或用户给（labels + values），我们原生画。
// 同一份几何给 DOM / SVG / Canvas / pptx 用。
export function chartModel(block, w, h) {
  const pad = { l: 34, r: 12, t: block.title ? 28 : 12, b: 24 };
  const cw = Math.max(10, w - pad.l - pad.r);
  const ch = Math.max(10, h - pad.t - pad.b);
  const values = (block.values || []).map((v) => Number(v) || 0);
  const max = Math.max(...values, 1);
  const min = Math.min(0, ...values);
  const span = max - min || 1;
  const n = values.length || 1;
  const slot = cw / n;
  const yOf = (v) => pad.t + ch * (1 - (v - min) / span);
  const bars = values.map((v, i) => ({
    x: pad.l + slot * i + slot * 0.22,
    y: yOf(v),
    w: Math.max(2, slot * 0.56),
    h: Math.max(1, pad.t + ch - yOf(v)),
    label: (block.labels || [])[i] || '',
    value: v,
  }));
  const points = values.map((v, i) => ({ x: pad.l + slot * (i + 0.5), y: yOf(v), value: v, label: (block.labels || [])[i] || '' }));
  return { pad, cw, ch, slot, min, max, span, bars, points, yOf };
}

const esc = (s) =>
  String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const clipLabel = (s, n = 6) => {
  const chars = [...String(s || '')];
  return chars.length > n ? chars.slice(0, n).join('') + '…' : chars.join('');
};

/** 在 0..w / 0..h 的局部坐标系里画（用于 SVG 嵌套） */
export function chartInnerSVG(block, theme, w, h) {
  const m = chartModel(block, w, h);
  const color = theme[block.color] || theme.accent || '#ff9e6c';
  const muted = theme.muted || '#9aa4b2';
  const grid = theme.line || '#2a3547';
  const fontSize = Math.max(9, Math.min(12, Math.round(h / 18)));
  let s = '';

  if (block.title) {
    s += `<text x="${m.pad.l}" y="${m.pad.t - 10}" font-family="'Microsoft YaHei', sans-serif" font-size="${fontSize + 2}" font-weight="600" fill="${muted}">${esc(block.title)}</text>`;
  }

  for (let i = 0; i <= 3; i += 1) {
    const y = m.pad.t + (m.ch * i) / 3;
    s += `<line x1="${m.pad.l}" y1="${y}" x2="${m.pad.l + m.cw}" y2="${y}" stroke="${grid}" stroke-opacity="0.35" stroke-width="1"/>`;
    const v = m.max - (m.span * i) / 3;
    if (!(block.title && i === 0)) {
      s += `<text x="${m.pad.l - 6}" y="${y + 3}" text-anchor="end" font-family="'Microsoft YaHei', sans-serif" font-size="${fontSize - 1}" fill="${muted}">${Math.round(v)}</text>`;
    }
  }

  if (block.chartType === 'line') {
    const pts = m.points.map((p) => `${p.x},${p.y}`).join(' ');
    s += `<polyline points="${pts}" fill="none" stroke="${color}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>`;
    for (const p of m.points) s += `<circle cx="${p.x}" cy="${p.y}" r="3" fill="${color}"/>`;
  } else {
    for (const b of m.bars) {
      s += `<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="2" fill="${color}" fill-opacity="0.9"/>`;
    }
  }

  if (block.chartType === 'line') {
    for (const p of m.points) {
      s += `<text x="${p.x}" y="${p.y - 6}" text-anchor="middle" font-family="'Microsoft YaHei', sans-serif" font-size="${fontSize - 1}" fill="${muted}">${p.value}</text>`;
    }
  } else {
    for (const b of m.bars) {
      s += `<text x="${b.x + b.w / 2}" y="${b.y - 4}" text-anchor="middle" font-family="'Microsoft YaHei', sans-serif" font-size="${fontSize - 1}" fill="${muted}">${b.value}</text>`;
    }
  }

  for (const p of m.points) {
    s += `<text x="${p.x}" y="${h - 8}" text-anchor="middle" font-family="'Microsoft YaHei', sans-serif" font-size="${fontSize}" fill="${muted}">${esc(clipLabel(p.label))}</text>`;
  }
  return s;
}

/** Canvas 直接画（坐标是整页像素，r 是块矩形） */
export function drawChartCanvas(ctx, block, theme, r) {
  const m = chartModel(block, r.width, r.height);
  const color = theme[block.color] || theme.accent || '#ff9e6c';
  const muted = theme.muted || '#9aa4b2';
  const grid = theme.line || '#2a3547';
  const fontSize = Math.max(9, Math.min(12, Math.round(r.height / 18)));

  ctx.save();
  ctx.translate(r.left, r.top);
  if (block.title) {
    ctx.fillStyle = muted;
    ctx.font = `600 ${fontSize + 2}px 'Microsoft YaHei', sans-serif`;
    ctx.textBaseline = 'top';
    ctx.fillText(block.title, m.pad.l, Math.max(0, m.pad.t - 20));
  }
  ctx.strokeStyle = grid;
  ctx.globalAlpha = 0.35;
  ctx.fillStyle = muted;
  ctx.font = `${fontSize - 1}px 'Microsoft YaHei', sans-serif`;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  for (let i = 0; i <= 3; i += 1) {
    const y = m.pad.t + (m.ch * i) / 3;
    ctx.beginPath();
    ctx.moveTo(m.pad.l, y);
    ctx.lineTo(m.pad.l + m.cw, y);
    ctx.stroke();
    ctx.fillText(String(Math.round(m.max - (m.span * i) / 3)), m.pad.l - 6, y);
  }
  ctx.globalAlpha = 1;

  if (block.chartType === 'line') {
    ctx.strokeStyle = color;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    m.points.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    ctx.stroke();
    ctx.fillStyle = color;
    for (const p of m.points) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, 3, 0, Math.PI * 2);
      ctx.fill();
    }
  } else {
    ctx.fillStyle = color;
    for (const b of m.bars) ctx.fillRect(b.x, b.y, b.w, b.h);
  }

  ctx.fillStyle = muted;
  ctx.font = `${fontSize - 1}px 'Microsoft YaHei', sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'bottom';
  if (block.chartType === 'line') {
    for (const p of m.points) ctx.fillText(String(p.value), p.x, p.y - 5);
  } else {
    for (const b of m.bars) ctx.fillText(String(b.value), b.x + b.w / 2, b.y - 3);
  }

  ctx.fillStyle = muted;
  ctx.font = `${fontSize}px 'Microsoft YaHei', sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  for (const p of m.points) ctx.fillText(clipLabel(p.label), p.x, r.height - 16);
  ctx.restore();
}
