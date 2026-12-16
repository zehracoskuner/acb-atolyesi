// Keep this function self-contained. The native WebView loads the same implementation.
export async function renderLiveWritingPng(input, emit, check = () => {}) {
  const serif = 'Georgia, "Times New Roman", serif';
  const sans = 'Arial, system-ui, sans-serif';
  const colors = input.dark
    ? { paper: '#24201f', shade: '#37302c', ink: '#fff4e6', muted: '#d5c5b5', accent: '#efbbb4', rule: '#706058', panel: '#211d1be8' }
    : { paper: '#f6f0e6', shade: '#e6d9ca', ink: '#302723', muted: '#5e5048', accent: '#74454a', rule: '#b3a094', panel: '#fcf8eff0' };
  if (input.contest) colors.accent = input.dark ? '#ebcd98' : '#795629';
  if (input.trophy === 'silver') colors.accent = input.dark ? '#c9d7dc' : '#465963';
  if (input.trophy === 'bronze') colors.accent = input.dark ? '#edc2a5' : '#784b38';
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('Canvas unavailable');
  const size = (width, height) => { canvas.width = width; canvas.height = height; };
  const pause = () => new Promise(resolve => setTimeout(resolve, 0));
  const font = (px, family = sans, weight = 400) => { ctx.font = `${weight} ${px}px ${family}`; };
  const text = (value, x, y, color = colors.ink) => {
    ctx.fillStyle = color;
    ctx.textBaseline = 'top';
    ctx.fillText(value, x, y);
  };
  function wrap(value, width) {
    const lines = [];
    for (const paragraph of value.split(/\r\n|[\r\n]/)) {
      let line = '';
      for (const token of paragraph.match(/\s+|\S+/gu) ?? []) {
        if (ctx.measureText(line + token).width <= width) { line += token; continue; }
        if (line.trim()) lines.push(line.trimEnd());
        line = '';
        if (!token.trim()) continue;
        for (const char of token) {
          if (ctx.measureText(line + char).width > width && line) { lines.push(line); line = ''; }
          line += char;
        }
      }
      lines.push(line.trimEnd());
    }
    return lines;
  }
  function rule(x, y, width, color = colors.rule) {
    ctx.fillStyle = color;
    ctx.fillRect(x, y, width, 2);
  }
  function panel(x, y, width, height) {
    ctx.fillStyle = colors.panel;
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(x, y, width, height, 24);
    else ctx.rect(x, y, width, height);
    ctx.fill();
    ctx.strokeStyle = colors.rule;
    ctx.lineWidth = 1;
    ctx.stroke();
  }
  function ground(art, image) {
    const { width, height } = canvas;
    if (input.type === 'personal' && !image) {
      ctx.fillStyle = colors.paper;
      ctx.fillRect(0, 0, width, height);
      return;
    }
    const gradient = ctx.createLinearGradient(0, 0, width, height);
    gradient.addColorStop(0, colors.paper);
    gradient.addColorStop(1, colors.shade);
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, width, height);
    if (!image) return;
    const scale = Math.max(width / image.naturalWidth, height / image.naturalHeight);
    const w = image.naturalWidth * scale;
    const h = image.naturalHeight * scale;
    ctx.drawImage(image, (width - w) * art.focal[0], (height - h) * art.focal[1], w, h);
    ctx.fillStyle = input.dark ? `rgba(29,24,22,${art.scrim})` : `rgba(250,240,226,${art.scrim})`;
    ctx.fillRect(0, 0, width, height);
  }
  function footer(x, y, width, page) {
    rule(x, y, width);
    font(24, sans, 700);
    text('ACB Atölyesi', x, y + 18, colors.accent);
    font(22);
    const site = 'acbatolyesi.com';
    text(site, x + width - ctx.measureText(site).width, y + 19, colors.muted);
    if (page) text(page, x + (width - ctx.measureText(page).width) / 2, y + 19, colors.muted);
  }
  function radar(axes, x, y, width) {
    const cx = x + width / 2;
    const cy = y + 146;
    const radius = 96;
    const points = (values, color, fill) => {
      ctx.beginPath();
      values.forEach((value, index) => {
        const angle = index * Math.PI / 2 - Math.PI / 2;
        const point = [cx + Math.cos(angle) * radius * value / 5, cy + Math.sin(angle) * radius * value / 5];
        if (index === 0) ctx.moveTo(...point); else ctx.lineTo(...point);
      });
      ctx.closePath();
      if (fill) { ctx.fillStyle = fill; ctx.fill(); }
      ctx.strokeStyle = color;
      ctx.stroke();
    };
    ctx.lineWidth = 1.5;
    for (let level = 1; level <= 5; level++) points([level, level, level, level], colors.rule);
    ctx.lineWidth = 4;
    points(axes.map(axis => axis.score), colors.accent, `${colors.accent}42`);
    font(23, sans, 700);
    axes.forEach((axis, index) => {
      const label = `${axis.short} ${axis.score.toLocaleString('tr-TR', { maximumFractionDigits: 2 })}`;
      const w = ctx.measureText(label).width;
      const positions = [[cx - w / 2, cy - radius - 36], [cx + radius + 10, cy - 12],
        [cx - w / 2, cy + radius + 12], [cx - radius - w - 10, cy - 12]];
      text(label, ...positions[index], colors.muted);
    });
  }
  async function output(page, total) {
    check();
    const blob = await new Promise((resolve, reject) => canvas.toBlob(value => value?.size ? resolve(value) : reject(new Error('PNG encoding failed')), 'image/png'));
    check();
    await emit(blob, page, total, canvas.width, canvas.height);
  }
  async function loadArtwork(art) {
    if (!art) return;
    return new Promise((resolve, reject) => {
      const image = new Image();
      const timeout = setTimeout(() => finish(), 8000);
      function finish(value) {
        clearTimeout(timeout);
        image.onload = image.onerror = null;
        if (value) resolve(value);
        else reject(new Error('Result artwork unavailable'));
      }
      image.crossOrigin = 'anonymous';
      image.onload = () => finish(image.naturalWidth && image.naturalHeight ? image : undefined);
      image.onerror = () => finish();
      image.src = art.source;
    });
  }

  async function keepsake() {
    const story = input.aspect === '9x16';
    const wide = input.aspect === '16x9';
    const { width, height } = input;
    const image = await loadArtwork(input.artwork);
    check();
    size(width, height);
    ground(input.artwork, image);
    const x = wide ? 112 : 86;
    const inner = width - 2 * x;
    const safeTop = story ? 260 : wide ? 112 : 78;
    const safeBottom = height - (story ? 304 : 104);
    const left = x + (wide ? 64 : 56);
    const span = inner - (wide ? 128 : 112);
    const hasRadar = input.radar.length === 4;
    const split = wide || (input.aspect === '1x1' && hasRadar);
    const hasDetail = input.highlights.length || input.excerpt || hasRadar || (wide && input.stats.length);
    const columns = split && hasDetail;
    const gap = wide ? 72 : 32;
    const first = columns ? (wide ? 840 : 324) : span;
    const second = columns ? span - first - gap : span;
    const columnX = columns ? left + first + gap : left;
    const header = [];
    const detail = [];
    function block(entries, value, px, family, weight, color, w, ratio = 1.18, spacing = 8) {
      font(px, family, weight);
      entries.push({ lines: wrap(value, w), px, family, weight, color, leading: Math.ceil(px * ratio), spacing });
    }
    function layout(scale) {
      header.length = detail.length = 0;
      const writing = input.contest ? 'Bir yarışma hatırası' : 'Bir metin yazdım.';
      if (input.heading) block(header, input.heading, (columns && !wide ? 53 : wide ? 80 : 76) * scale, serif, 700, colors.ink, first, 1.13, 15);
      for (const line of input.details) block(header, line, 31 * scale, sans, 400, colors.muted, first);
      block(header, writing, (input.heading ? 40 : 65) * scale, serif, 400, colors.accent, first, 1.13, 14);
      if (!wide && input.stats.length) block(header, input.stats.join('  ·  '), 29 * scale, sans, 700, colors.ink, first, 1.2, 0);
      if (wide && input.stats.length) block(detail, input.stats.join('  ·  '), 29 * scale, sans, 700, colors.ink, second, 1.2, 15);
      for (const line of input.highlights) {
        const isTrophy = input.trophy && line.endsWith(' kupa');
        block(detail, line, (isTrophy ? 48 : 31) * scale, isTrophy ? serif : sans, 700, colors.accent, second, 1.17, isTrophy ? 11 : 6);
      }
      if (input.excerpt) block(detail, `“${input.excerpt.replace(/\s+/gu, ' ')}”`, 34 * scale, serif, 400, colors.ink, second, 1.24, 14);
    }
    const length = entries => entries.reduce((sum, item) => sum + item.leading * item.lines.length + item.spacing, 0);
    const radarHeight = hasRadar ? 294 : 0;
    const availableHeight = safeBottom - safeTop;
    const middleGap = story ? 60 : 34;
    const combined = () => columns ? Math.max(length(header), length(detail) + radarHeight) :
      length(header) + (hasDetail ? middleGap + length(detail) + radarHeight : 0);
    layout(1);
    for (let scale = .94; combined() > availableHeight - 100 && scale >= .5; scale -= .06) layout(scale);
    const innerHeight = wide ? availableHeight : Math.min(availableHeight, Math.max(story ? 680 : 590, combined() + (story ? 176 : 120)));
    const top = safeTop + Math.round((availableHeight - innerHeight) * .39);
    panel(x, top, inner, innerHeight);
    const start = top + Math.max(30, (innerHeight - combined()) / 2);
    function draw(entries, px, y) {
      for (const item of entries) {
        font(item.px, item.family, item.weight);
        for (const line of item.lines) { text(line, px, y, item.color); y += item.leading; }
        y += item.spacing;
      }
      return y;
    }
    rule(left, start - 18, 64, colors.accent);
    const end = draw(header, left, start);
    if (hasDetail) {
      const detailStart = columns ? top + Math.max(32, (innerHeight - length(detail) - radarHeight) / 2) : end + middleGap;
      if (!columns) rule(left, detailStart - 17, span);
      const next = draw(detail, columnX, detailStart);
      if (hasRadar) radar(input.radar, columnX, next, second);
    }
    footer(x, safeBottom + 28, inner);
    await output(1, 1);
  }

  async function personal() {
    const image = await loadArtwork(input.artwork);
    check();
    const width = 1080;
    const x = 76;
    const span = width - x * 2;
    const maxHeight = 1800;
    size(width, maxHeight);
    font(44, serif, 700);
    const title = wrap(input.heading, span);
    font(24);
    const edition = wrap(input.edition, span);
    const start = 104 + title.length * 56 + edition.length * 32;
    const end = maxHeight - 112;
    const pages = [{ rows: [], cursor: start }];
    let page = pages[0];
    function reserve(height) {
      if (page.cursor + height <= end) return;
      page = { rows: [], cursor: start };
      pages.push(page);
    }
    function row(value, height, kind) {
      reserve(height);
      page.rows.push({ value, y: page.cursor, kind });
      page.cursor += height;
    }
    for (const block of input.blocks) {
      check();
      if (block.heading) { reserve(102); row(block.heading, 57, 'heading'); }
      font(34, serif);
      for (const paragraph of block.paragraphs) {
        for (const line of wrap(paragraph, span)) row(line, 45, 'text');
        page.cursor += 14;
        if (page.rows.length % 8 === 0) await pause();
      }
      if (block.radar?.length === 4) row(block.radar, 294, 'radar');
      page.cursor += 24;
    }
    for (const [index, current] of pages.entries()) {
      check();
      size(width, Math.min(maxHeight, Math.max(460, current.cursor + 94)));
      ground(input.artwork, image);
      if (image) panel(34, 20, width - 68, canvas.height - 40);
      font(44, serif, 700);
      title.forEach((line, i) => text(line, x, 48 + i * 56));
      font(24);
      edition.forEach((line, i) => text(line, x, 52 + title.length * 56 + i * 32, colors.muted));
      rule(x, start - 24, span);
      for (const row of current.rows) {
        if (row.kind === 'radar') { radar(row.value, x, row.y, span); continue; }
        if (row.kind === 'heading') { font(32, sans, 700); text(row.value, x, row.y, colors.accent); }
        else { font(34, serif); text(row.value, x, row.y); }
      }
      footer(x, canvas.height - 66, span, `${index + 1} / ${pages.length}`);
      await output(index + 1, pages.length);
      await pause();
    }
  }
  try {
    // System fonts are available offline. Loading no external font keeps preview and PNG identical.
    await pause();
    if (input.type === 'keepsake') await keepsake(); else await personal();
  } finally {
    size(1, 1);
  }
}
