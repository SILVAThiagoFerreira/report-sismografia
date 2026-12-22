// Port de src/charts.py em Canvas 2D. A proporção do raster web acompanha
// charts.figure_width/figure_height do contrato compartilhado; a largura web
// permanece configurável em charts.web_figure_width para preservar a escala
// tipográfica e a nitidez do card no PDF.
(() => {
  // Paleta do relatório (mesmos valores de config.json > branding.palette).
  const COLORS = {
    dark: "#3D4148",
    red: "#B5121B",
    green: "#67C70A",
    gray: "#8A8F96",
    guide: "#C4C7CB",
  };

  const DPI = 220;
  const DEFAULT_FIGURE_WIDTH_IN = 9.0;
const DEFAULT_FIGURE_HEIGHT_IN = 5.5;
  const DEFAULT_WEB_FIGURE_WIDTH_IN = 6.5;

  const canvasDimensions = (config = {}) => {
    const chartCfg = config.charts || {};
    const figureWidthIn = Number(chartCfg.figure_width ?? DEFAULT_FIGURE_WIDTH_IN);
    const figureHeightIn = Number(chartCfg.figure_height ?? DEFAULT_FIGURE_HEIGHT_IN);
    const webFigureWidthIn = Number(chartCfg.web_figure_width ?? DEFAULT_WEB_FIGURE_WIDTH_IN);
    const dpi = Number(chartCfg.figure_dpi ?? DPI);
    if (![figureWidthIn, figureHeightIn, webFigureWidthIn, dpi].every(Number.isFinite) ||
        [figureWidthIn, figureHeightIn, webFigureWidthIn, dpi].some((value) => value <= 0)) {
      throw new Error("Configuração inválida: dimensões do gráfico devem ser positivas.");
    }
    // web_figure_aspect (largura/altura) casa o raster com o slot do PDF sem alterar
    // figure_width/figure_height, usados pelo Python.
    const aspect = Number(chartCfg.web_figure_aspect ?? figureWidthIn / figureHeightIn);
    if (!Number.isFinite(aspect) || aspect <= 0) {
      throw new Error("Configuração inválida: web_figure_aspect deve ser positivo.");
    }
    return {
      width: Math.round(webFigureWidthIn * dpi),
      height: Math.round((webFigureWidthIn * dpi) / aspect),
    };
  };

  const DEFAULT_CANVAS = canvasDimensions({
    charts: {
      figure_width: DEFAULT_FIGURE_WIDTH_IN,
      figure_height: DEFAULT_FIGURE_HEIGHT_IN,
      web_figure_width: DEFAULT_WEB_FIGURE_WIDTH_IN,
      figure_dpi: DPI,
    },
  });

  // Margens dos "axes" em px do canvas. No PDF, 1pt = ~5,45px: nada abaixo de 44px (~8pt).
  const AX_MARGIN = { left: 184, right: 40, top: 24, bottom: 284 };
  const TICK_PX = 44;
  const AXIS_LABEL_PX = 46;
  const POINT_LABEL_PX = 46;
  const LEGEND_PX = 44;
  const NOTE_PX = 44;
  // A partir de 4 pontos, setas e nomes se cruzam: os gráficos usam o número do ponto
  // (o mesmo exibido nos blocos de Pontos Monitorados).
  const NUMBERING_MIN_POINTS = 4;
  // Nomes longos também não cabem ao lado dos marcadores.
  const NUMBERING_NAME_CHARS = 26;
  const usesNumbering = (records) =>
    records.length >= NUMBERING_MIN_POINTS ||
    records.some((r) => safeName(r.point_name || "Ponto").length > NUMBERING_NAME_CHARS);
  // Largura máxima do nome de um ponto, em fração da área do gráfico.
  const LABEL_MAX_WIDTH_RATIO = 0.42;
  const HAIRLINE = "#E4E5E7";

  const plotArea = (w, h) => ({
    x: AX_MARGIN.left,
    y: AX_MARGIN.top,
    w: w - AX_MARGIN.left - AX_MARGIN.right,
    h: h - AX_MARGIN.top - AX_MARGIN.bottom,
  });

  // ------- helpers gerais -------

  const safeName = (name) => {
    let s = String(name).replace("COMUNIDADE DE ", "Com. ");
    // Python str.title() capitaliza cada palavra; imitamos com regex de word-boundary Unicode.
    s = s
      .toLocaleLowerCase("pt-BR")
      .replace(/([\p{L}\p{N}]+)/gu, (w, _m, at) =>
        at > 0 && /^(de|da|do|das|dos|e)$/.test(w) ? w : w[0].toLocaleUpperCase("pt-BR") + w.slice(1));
    return s;
  };

  // Pixel-space: origem no topo-esquerda, y cresce pra baixo (Canvas 2D).
  // Vamos manter uma classe leve de axes com transformação data→pixel.
  class Axes {
    constructor(ctx, box, xLim, yLim) {
      this.ctx = ctx;
      // box = { x, y, w, h } em pixels do canvas
      this.box = box;
      this.xLim = xLim; // [xMin, xMax]
      this.yLim = yLim; // [yMin, yMax]
    }
    xToPx(x) {
      const [x0, x1] = this.xLim;
      return this.box.x + ((x - x0) / (x1 - x0)) * this.box.w;
    }
    yToPx(y) {
      const [y0, y1] = this.yLim;
      // No matplotlib, y cresce para cima; convertemos.
      return this.box.y + this.box.h - ((y - y0) / (y1 - y0)) * this.box.h;
    }
  }

  const fillText = (ctx, text, x, y, opts = {}) => {
    ctx.save();
    ctx.fillStyle = opts.color || COLORS.dark;
    const size = opts.size || 12;
    const weight = opts.bold ? "600" : "400";
    ctx.font = `${weight} ${size}px "IBM Plex Sans", "Segoe UI", Arial, sans-serif`;
    ctx.textAlign = opts.align || "left";
    ctx.textBaseline = opts.baseline || "alphabetic";
    if (opts.rotate) {
      ctx.translate(x, y);
      ctx.rotate(opts.rotate);
      ctx.fillText(text, 0, 0);
    } else {
      ctx.fillText(text, x, y);
    }
    ctx.restore();
  };

  const measureText = (ctx, text, size, bold = false) => {
    ctx.save();
    const weight = bold ? "600" : "400";
    ctx.font = `${weight} ${size}px "IBM Plex Sans", "Segoe UI", Arial, sans-serif`;
    const m = ctx.measureText(text);
    const w = m.width;
    const h = (m.actualBoundingBoxAscent || size * 0.8) + (m.actualBoundingBoxDescent || size * 0.2);
    ctx.restore();
    return { w, h };
  };

  const drawGrid = (ax, opts = {}) => {
    const { ctx, box, xLim, yLim } = ax;
    const xTicks = opts.xTicks || niceTicks(xLim[0], xLim[1], opts.xTickTarget || 8);
    const yTicks = opts.yTicks || niceTicks(yLim[0], yLim[1], 8);

    // Sem moldura: fios horizontais muito claros e linha de base fina.
    const hLine = (py, color, width) => {
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.beginPath();
      ctx.moveTo(box.x, py);
      ctx.lineTo(box.x + box.w, py);
      ctx.stroke();
      ctx.restore();
    };
    for (const y of yTicks) hLine(ax.yToPx(y), HAIRLINE, 2);
    if (!opts.noBaseline) hLine(box.y + box.h, COLORS.gray, 2.5);

    for (const x of (opts.hideXLabels ? [] : xTicks)) {
      fillText(ctx, formatTickNumber(x), ax.xToPx(x), box.y + box.h + 56, {
        size: TICK_PX,
        align: "center",
      });
    }
    for (const y of yTicks) {
      fillText(ctx, formatTickNumber(y), box.x - 18, ax.yToPx(y) + TICK_PX * 0.35, {
        size: TICK_PX,
        align: "right",
      });
    }
  };

  // Sem grade menor no estilo do relatório.
  const drawMinorGrid = () => {};

  const niceTicks = (min, max, target = 8) => {
    if (min === max) return [min];
    const span = max - min;
    const rough = span / target;
    const mag = Math.pow(10, Math.floor(Math.log10(rough)));
    const norm = rough / mag;
    let step;
    if (norm < 1.5) step = 1 * mag;
    else if (norm < 3) step = 2 * mag;
    else if (norm < 7) step = 5 * mag;
    else step = 10 * mag;
    const start = Math.ceil(min / step) * step;
    const ticks = [];
    for (let t = start; t <= max + step * 0.0001; t += step) {
      ticks.push(Number(t.toFixed(10)));
    }
    return ticks;
  };

  const formatTickNumber = (n) => {
    if (Math.abs(n) >= 1000) return String(Math.round(n));
    if (Number.isInteger(n)) return String(n);
    // Locale pt-BR: separador decimal por vírgula.
    return n
      .toFixed(Math.max(0, 2 - Math.floor(Math.log10(Math.max(Math.abs(n), 1e-9)))))
      .replace(/0+$/, "")
      .replace(/\.$/, "")
      .replace(".", ",");
  };

  const drawAxisLabels = (ctx, box, xLabel, yLabel) => {
    fillText(ctx, xLabel, box.x + box.w / 2, box.y + box.h + 120, {
      size: AXIS_LABEL_PX,
      align: "center",
    });
    fillText(ctx, yLabel, 48, box.y + box.h / 2, {
      size: AXIS_LABEL_PX,
      align: "center",
      rotate: -Math.PI / 2,
    });
  };

  const drawScatter = (ax, xs, ys, marker, color, size = 32) => {
    const { ctx } = ax;
    ctx.save();
    ctx.fillStyle = color;
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    const r = Math.sqrt(size) * 2.3;
    for (let i = 0; i < xs.length; i++) {
      const px = ax.xToPx(xs[i]);
      const py = ax.yToPx(ys[i]);
      ctx.beginPath();
      if (marker === "s") {
        ctx.rect(px - r, py - r, 2 * r, 2 * r);
      } else if (marker === "D") {
        ctx.moveTo(px, py - r);
        ctx.lineTo(px + r, py);
        ctx.lineTo(px, py + r);
        ctx.lineTo(px - r, py);
        ctx.closePath();
      } else if (marker === "^") {
        ctx.moveTo(px, py - r);
        ctx.lineTo(px + r, py + r);
        ctx.lineTo(px - r, py + r);
        ctx.closePath();
      } else {
        ctx.arc(px, py, r, 0, Math.PI * 2);
      }
      ctx.fill();
    }
    ctx.restore();
  };

  const drawLimitLine = (ax, y, label) => {
    const { ctx, box } = ax;
    const py = ax.yToPx(y);
    ctx.save();
    ctx.strokeStyle = COLORS.dark;
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(box.x, py);
    ctx.lineTo(box.x + box.w, py);
    ctx.stroke();
    ctx.restore();
    if (label) {
      fillText(ctx, label, box.x + box.w - 4, py - 16, { size: NOTE_PX, align: "right" });
    }
  };

  const drawCurve = (ax, pts, color, lineWidth = 6) => {
    const { ctx } = ax;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = lineWidth;
    ctx.lineJoin = "round";
    ctx.beginPath();
    for (let i = 0; i < pts.length; i++) {
      const [x, y] = pts[i];
      const px = ax.xToPx(x);
      const py = ax.yToPx(y);
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();
    ctx.restore();
  };

  const drawGuideLine = (ax, x0, y0, x1, y1) => {
    const { ctx } = ax;
    ctx.save();
    ctx.strokeStyle = COLORS.guide;
    ctx.lineWidth = 2.2;
    ctx.setLineDash([10, 10]);
    ctx.globalAlpha = 1;
    ctx.beginPath();
    ctx.moveTo(ax.xToPx(x0), ax.yToPx(y0));
    ctx.lineTo(ax.xToPx(x1), ax.yToPx(y1));
    ctx.stroke();
    ctx.restore();
  };

  // ------- anotações de pontos: posição livre com seta até o ponto -------

  // Raio visual dos marcadores (ver drawScatter) e áreas que o texto não pode cobrir.
  const MARKER_RADIUS_PX = 18;
  const MARKER_CLEARANCE_PX = 24;
  const LINE_CLEARANCE_PX = 9;
  // Comprimento mínimo da seta, medido a partir da borda do marcador.
  const ARROW_MIN_LENGTH_PX = 38;
  // Cabeça da seta: comprimento e meia-largura.
  const ARROW_HEAD_PX = 22;
  const ARROW_HEAD_HALF_PX = 10;
  // Custo de rótulo sem seta: só vence se nenhuma posição com seta couber.
  const NO_ARROW_COST = 400;
  // Passo da busca de posições livres dentro da área do gráfico.
  const GRID_STEP_PX = 12;
  // Quantos candidatos mais baratos recebem a verificação completa de linha-guia.
  const REFINE_TOP_K = 600;
  const SAMPLE_STEP_PX = 3;
  const LEADER_WIDTH_PX = 3.5;
  const LEADER_COST_PER_PX = 2;
  const RING_DISTANCE_PX = 64;
  // Oito posições encostadas ao ponto, nesta ordem de preferência.
  const RING_DIRECTIONS = [
    [0, -1], [1, 0], [-1, 0], [0, 1], [1, -1], [-1, -1], [1, 1], [-1, 1],
  ];

  const rectOverlap = (a, b) => {
    const x0 = Math.max(a.x0, b.x0);
    const y0 = Math.max(a.y0, b.y0);
    const x1 = Math.min(a.x1, b.x1);
    const y1 = Math.min(a.y1, b.y1);
    if (x1 <= x0 || y1 <= y0) return 0;
    return (x1 - x0) * (y1 - y0);
  };

  const pointInRect = (p, r) => p.x >= r.x0 && p.x <= r.x1 && p.y >= r.y0 && p.y <= r.y1;

  const outsideDistance = (r, box) =>
    Math.max(0, box.x - r.x0) +
    Math.max(0, r.x1 - (box.x + box.w)) +
    Math.max(0, box.y - r.y0) +
    Math.max(0, r.y1 - (box.y + box.h));

  // Ticks em múltiplos exatos do passo configurado (ex.: 0, 0,2, 0,4 ...).
  const stepTicks = (min, max, step) => {
    const ticks = [];
    const first = Math.ceil(min / step - 1e-9);
    for (let k = first; k * step <= max + step * 1e-6; k++) {
      ticks.push(Number((k * step).toFixed(10)));
    }
    return ticks;
  };

  const measureLabel = (ctx, lines, fontsize) => {
    ctx.save();
    ctx.font = `400 ${fontsize}px "IBM Plex Sans", "Segoe UI", Arial, sans-serif`;
    const textW = Math.max(...lines.map((line) => ctx.measureText(line).width));
    ctx.restore();
    const lineH = fontsize * 1.2;
    return { w: textW + 6, h: lines.length * lineH + 4, lineH };
  };

  // Marcadores e linhas de referência (px do canvas) que nenhum rótulo deve cobrir.
  const buildObstacles = (ax, spec = {}) => {
    const markers = (spec.points || []).map((p) => {
      const cx = ax.xToPx(p.x);
      const cy = ax.yToPx(p.y);
      return {
        cx,
        cy,
        x0: cx - MARKER_CLEARANCE_PX,
        y0: cy - MARKER_CLEARANCE_PX,
        x1: cx + MARKER_CLEARANCE_PX,
        y1: cy + MARKER_CLEARANCE_PX,
      };
    });
    const lines = [];
    lines.push(...(spec.rects || []));
    for (const y of spec.hLines || []) {
      const py = ax.yToPx(y);
      lines.push({ x0: ax.box.x, y0: py - LINE_CLEARANCE_PX, x1: ax.box.x + ax.box.w, y1: py + LINE_CLEARANCE_PX });
    }
    for (const curve of spec.polylines || []) {
      for (let i = 1; i < curve.length; i++) {
        const x0 = ax.xToPx(curve[i - 1][0]);
        const y0 = ax.yToPx(curve[i - 1][1]);
        const x1 = ax.xToPx(curve[i][0]);
        const y1 = ax.yToPx(curve[i][1]);
        const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 6));
        for (let s = 0; s <= steps; s++) {
          const t = s / steps;
          const px = x0 + (x1 - x0) * t;
          const py = y0 + (y1 - y0) * t;
          lines.push({
            x0: px - LINE_CLEARANCE_PX,
            y0: py - LINE_CLEARANCE_PX,
            x1: px + LINE_CLEARANCE_PX,
            y1: py + LINE_CLEARANCE_PX,
          });
        }
      }
    }
    return { markers, lines };
  };

  // Caixa do rótulo quando encostado no ponto: o lado voltado para o ponto toca a âncora.
  const ringRect = (anchorX, anchorY, w, h, ux, uy) => {
    const ax0 = anchorX + ux * RING_DISTANCE_PX;
    const ay0 = anchorY + uy * RING_DISTANCE_PX;
    const x0 = ux > 0.5 ? ax0 : ux < -0.5 ? ax0 - w : ax0 - w / 2;
    const y0 = uy < -0.5 ? ay0 - h : uy > 0.5 ? ay0 : ay0 - h / 2;
    return { x0, y0, x1: x0 + w, y1: y0 + h };
  };

  // Seta do ponto até o lado mais próximo do rótulo; null quando o rótulo está perto demais para uma seta.
  const leaderFor = (cx, cy, rect) => {
    const nx = Math.min(Math.max(cx, rect.x0), rect.x1);
    const ny = Math.min(Math.max(cy, rect.y0), rect.y1);
    const dist = Math.hypot(nx - cx, ny - cy);
    if (dist - MARKER_RADIUS_PX < ARROW_MIN_LENGTH_PX) return null;
    const ux = (nx - cx) / dist;
    const uy = (ny - cy) / dist;
    return {
      from: { x: cx + ux * MARKER_RADIUS_PX, y: cy + uy * MARKER_RADIUS_PX },
      to: { x: nx, y: ny },
      length: dist - MARKER_RADIUS_PX,
    };
  };

  const segmentsCross = (a, b, c, d) => {
    const side = (p, q, r) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
    return side(c, d, a) * side(c, d, b) < 0 && side(a, b, c) * side(a, b, d) < 0;
  };

  const segmentHitsRect = (from, to, rect) => {
    const steps = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / SAMPLE_STEP_PX));
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      if (pointInRect({ x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t }, rect)) return true;
    }
    return false;
  };

  // Custo de base: sobreposição com rótulos, marcadores e linhas, saída do gráfico e comprimento das setas.
  const baseCost = (rect, leaders, placed, obstacles, box) => {
    let cost = 0;
    for (const other of placed) cost += 50 * rectOverlap(rect, other.rect);
    for (const m of obstacles.markers) cost += 30 * rectOverlap(rect, m);
    for (const l of obstacles.lines) cost += 20 * rectOverlap(rect, l);
    cost += 200 * outsideDistance(rect, box);
    // O rótulo também não pode cair sobre setas já desenhadas.
    for (const other of placed) {
      for (const drawnLeader of other.leaders) {
        if (drawnLeader && segmentHitsRect(drawnLeader.from, drawnLeader.to, rect)) cost += 2000;
      }
    }
    for (const leader of leaders) {
      if (leader) cost += LEADER_COST_PER_PX * leader.length;
      else cost += NO_ARROW_COST;
    }
    return cost;
  };

  // Custo de uma seta: atravessar marcadores, linhas, rótulos ou outra seta é ruim.
  const leaderCost = (leader, own, placed, obstacles) => {
    if (!leader) return 0;
    let cost = 0;
    const len = Math.hypot(leader.to.x - leader.from.x, leader.to.y - leader.from.y);
    const steps = Math.max(1, Math.ceil(len / SAMPLE_STEP_PX));
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const p = {
        x: leader.from.x + (leader.to.x - leader.from.x) * t,
        y: leader.from.y + (leader.to.y - leader.from.y) * t,
      };
      if (Math.hypot(p.x - own.cx, p.y - own.cy) < MARKER_CLEARANCE_PX) continue;
      for (const m of obstacles.markers) {
        if (Math.abs(m.cx - own.cx) < 0.5 && Math.abs(m.cy - own.cy) < 0.5) continue;
        if (pointInRect(p, m)) cost += 40;
      }
      for (const l of obstacles.lines) if (pointInRect(p, l)) cost += 15;
      for (const other of placed) if (pointInRect(p, other.rect)) cost += 400;
    }
    for (const other of placed) {
      for (const ol of other.leaders) {
        if (ol && segmentsCross(leader.from, leader.to, ol.from, ol.to)) cost += 300;
      }
    }
    return cost;
  };

  // Seta da cauda (rótulo) até a ponta (borda do marcador), com cabeça preenchida.
  const drawArrow = (ctx, tail, tip) => {
    const dx = tip.x - tail.x;
    const dy = tip.y - tail.y;
    const len = Math.hypot(dx, dy);
    const ux = dx / len;
    const uy = dy / len;
    const baseX = tip.x - ux * ARROW_HEAD_PX;
    const baseY = tip.y - uy * ARROW_HEAD_PX;
    ctx.save();
    ctx.strokeStyle = COLORS.dark;
    ctx.fillStyle = COLORS.dark;
    ctx.lineWidth = LEADER_WIDTH_PX;
    ctx.beginPath();
    ctx.moveTo(tail.x, tail.y);
    ctx.lineTo(baseX, baseY);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(tip.x, tip.y);
    ctx.lineTo(baseX - uy * ARROW_HEAD_HALF_PX, baseY + ux * ARROW_HEAD_HALF_PX);
    ctx.lineTo(baseX + uy * ARROW_HEAD_HALF_PX, baseY - ux * ARROW_HEAD_HALF_PX);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  };

  // Quebra o nome em linhas que cabem em maxWidth; palavra maior que a largura é partida.
  const wrapLabel = (ctx, text, size, maxWidth) => {
    const fits = (s) => measureText(ctx, s, size).w <= maxWidth;
    const lines = [];
    let line = "";
    for (let word of String(text).split(/\s+/).filter(Boolean)) {
      if (line && fits(`${line} ${word}`)) {
        line = `${line} ${word}`;
        continue;
      }
      if (line) lines.push(line);
      while (word.length > 1 && !fits(word)) {
        let n = word.length - 1;
        while (n > 1 && !fits(word.slice(0, n))) n--;
        lines.push(word.slice(0, n));
        word = word.slice(n);
      }
      line = word;
    }
    if (line) lines.push(line);
    return lines.join("\n");
  };

  // Números dos pontos encostados ao marcador, sem setas; pontos coincidentes dividem o rótulo.
  const annotateNumbers = (ax, items, spec = {}) => {
    const { ctx, box } = ax;
    const obstacles = buildObstacles(ax, spec);
    const groups = [];
    for (const item of items) {
      const cx = ax.xToPx(item.x);
      const cy = ax.yToPx(item.y);
      const group = groups.find((g) => Math.hypot(g.cx - cx, g.cy - cy) < MARKER_CLEARANCE_PX);
      if (group) group.numbers.push(item.number);
      else groups.push({ cx, cy, numbers: [item.number] });
    }
    const placed = [];
    for (const { cx, cy, numbers } of groups) {
      const text = numbers.sort((a, b) => a - b).join(", ");
      const w = measureText(ctx, text, POINT_LABEL_PX, true).w + 8;
      const h = POINT_LABEL_PX;
      let best = null;
      for (const radius of [48, 80, 116, 156]) {
        for (let k = 0; k < 16; k++) {
          const angle = -Math.PI / 2 + (k * Math.PI) / 8;
          const px = cx + Math.cos(angle) * (radius + (w - h) / 2 * Math.abs(Math.cos(angle)));
          const py = cy + Math.sin(angle) * radius;
          const rect = { x0: px - w / 2, y0: py - h / 2, x1: px + w / 2, y1: py + h / 2 };
          let cost = radius * 4 + k + 200 * outsideDistance(rect, box);
          for (const other of placed) cost += 80 * rectOverlap(rect, other);
          for (const m of obstacles.markers) cost += 30 * rectOverlap(rect, m);
          for (const l of obstacles.lines) cost += 20 * rectOverlap(rect, l);
          if (!best || cost < best.cost) best = { rect, cost, radius, px, py };
        }
      }
      placed.push(best.rect);
      if (best.radius > 48) {
        const len = Math.hypot(best.px - cx, best.py - cy);
        ctx.save();
        ctx.strokeStyle = COLORS.gray;
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo(cx + ((best.px - cx) / len) * MARKER_RADIUS_PX, cy + ((best.py - cy) / len) * MARKER_RADIUS_PX);
        ctx.lineTo(best.px - ((best.px - cx) / len) * 28, best.py - ((best.py - cy) / len) * 28);
        ctx.stroke();
        ctx.restore();
      }
      fillText(ctx, text, best.px, best.py + POINT_LABEL_PX * 0.35, {
        size: POINT_LABEL_PX, color: COLORS.dark, align: "center", bold: true,
      });
    }
  };

  // Cada item tem um rótulo e uma seta para cada alvo (item.targets); sem alvos, o próprio ponto.
  const annotatePoints = (ax, items, fontsize, spec = {}) => {
    const { ctx, box } = ax;
    const obstacles = buildObstacles(ax, spec);
    const placed = [];
    for (const item of items) {
      const { x, y, text } = item;
      if (x == null || y == null || !text) continue;
      const lines = String(text).split("\n")
        .flatMap((part) => wrapLabel(ctx, part, fontsize, box.w * LABEL_MAX_WIDTH_RATIO).split("\n"));
      const { w, h, lineH } = measureLabel(ctx, lines, fontsize);
      const cx = ax.xToPx(x);
      const cy = ax.yToPx(y);
      const targets = (item.targets || [{ x, y }]).map((t) => ({ cx: ax.xToPx(t.x), cy: ax.yToPx(t.y) }));

      // Candidatos: as oito posições encostadas (preferidas) e a grade livre da área do gráfico.
      const candidates = [];
      RING_DIRECTIONS.forEach(([dx, dy], rank) => {
        const norm = Math.hypot(dx, dy);
        const ring = ringRect(cx, cy, w, h, dx / norm, dy / norm);
        // Mantém o rótulo dentro da área do gráfico.
        const x0 = Math.min(Math.max(ring.x0, box.x), box.x + box.w - w);
        const y0 = Math.min(Math.max(ring.y0, box.y), box.y + box.h - h);
        const rect = { x0, y0, x1: x0 + w, y1: y0 + h };
        candidates.push({ rect, rankPenalty: rank * 0.5 });
      });
      for (let gy = box.y; gy <= box.y + box.h - h + 1e-6; gy += GRID_STEP_PX) {
        for (let gx = box.x; gx <= box.x + box.w - w + 1e-6; gx += GRID_STEP_PX) {
          candidates.push({ rect: { x0: gx, y0: gy, x1: gx + w, y1: gy + h }, rankPenalty: 0 });
        }
      }
      for (const c of candidates) {
        c.leaders = targets.map((t) => leaderFor(t.cx, t.cy, c.rect));
        c.base = baseCost(c.rect, c.leaders, placed, obstacles, box) + c.rankPenalty;
      }
      candidates.sort((a, b) => a.base - b.base);

      let best = null;
      for (const c of candidates.slice(0, REFINE_TOP_K)) {
        let total = c.base;
        targets.forEach((t, i) => {
          total += leaderCost(c.leaders[i], t, placed, obstacles);
          // Setas do mesmo rótulo também não podem se cruzar.
          for (let j = 0; j < i; j++) {
            const a = c.leaders[i];
            const b = c.leaders[j];
            if (a && b && segmentsCross(a.from, a.to, b.from, b.to)) total += 300;
          }
        });
        if (best === null || total < best.total) best = { ...c, total };
        if (total === 0) break;
      }
      placed.push({ rect: best.rect, leaders: best.leaders });

      for (const leader of best.leaders) {
        if (leader) drawArrow(ctx, leader.to, leader.from);
      }

      const labelCx = (best.rect.x0 + best.rect.x1) / 2;
      let ty = best.rect.y0 + fontsize * 0.95 + 2;
      for (const line of lines) {
        fillText(ctx, line, labelCx, ty, { size: fontsize, color: COLORS.dark, align: "center" });
        ty += lineH;
      }
    }
  };

  const roundRect = (ctx, x, y, w, h, r) => {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  };

  // Legenda horizontal centralizada; quebra em duas linhas quando não cabe.
  const drawLegend = (ctx, entries, centerX, y, maxWidth) => {
    const size = LEGEND_PX;
    const gap = 46;
    const iconW = 46;
    const pad = 14;
    ctx.save();
    ctx.font = `400 ${size}px "IBM Plex Sans", "Segoe UI", Arial, sans-serif`;
    const widths = entries.map((e) => iconW + pad + ctx.measureText(e.label).width);
    const rowWidth = (list) => list.reduce((acc, i) => acc + widths[i], 0) + gap * (list.length - 1);
    const all = entries.map((_, i) => i);
    const half = Math.ceil(all.length / 2);
    const rows = rowWidth(all) <= maxWidth ? [all] : [all.slice(0, half), all.slice(half)];
    rows.forEach((row, rowIndex) => {
      const baseline = y + rowIndex * (size + 18);
      let x = centerX - rowWidth(row) / 2;
      for (const idx of row) {
        const { label, color, marker, isLine } = entries[idx];
        const cy = baseline - size * 0.34;
        const cx = x + iconW / 2;
        const r = 13;
        ctx.fillStyle = color;
        ctx.strokeStyle = color;
        ctx.beginPath();
        if (isLine) {
          ctx.lineWidth = 6;
          ctx.moveTo(x, cy);
          ctx.lineTo(x + iconW, cy);
          ctx.stroke();
        } else {
          if (marker === "s") {
            ctx.rect(cx - r * 0.9, cy - r * 0.9, r * 1.8, r * 1.8);
          } else if (marker === "D") {
            ctx.moveTo(cx, cy - r);
            ctx.lineTo(cx + r, cy);
            ctx.lineTo(cx, cy + r);
            ctx.lineTo(cx - r, cy);
            ctx.closePath();
          } else if (marker === "^") {
            ctx.moveTo(cx, cy - r);
            ctx.lineTo(cx + r, cy + r);
            ctx.lineTo(cx - r, cy + r);
            ctx.closePath();
          } else {
            ctx.arc(cx, cy, r, 0, Math.PI * 2);
          }
          ctx.fill();
        }
        fillText(ctx, label, x + iconW + pad, baseline, { size });
        x += widths[idx] + gap;
      }
    });
    ctx.restore();
  };

  // ------- chart 1: pressão sonora -------

  const makePressureChart = (records, config) => {
    const chartCfg = config.charts || {};
    const limits = config.limits || {};
    const limit = Number(limits.sound_pressure_db ?? 134);
    const { width: canvasW, height: canvasH } = canvasDimensions(config);

    const canvas = createCanvas(canvasW, canvasH);
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvasW, canvasH);

    const filtered = records.filter(
      (r) => r.gps_distance_m != null && r.pspl_db != null
    );
    const xs = filtered.map((r) => r.gps_distance_m);
    const ys = filtered.map((r) => r.pspl_db);
    const maxX = xs.length ? Math.max(...xs) : 1000;
    const xMax = Math.max(maxX * 1.25, 2000);
    const yMax = Number(chartCfg.pressure_y_max ?? 160);
    const xMin = Number(chartCfg.pressure_x_min ?? 0);
    const yMin = Number(chartCfg.pressure_y_min ?? 0);

    const box = plotArea(canvasW, canvasH);
    const ax = new Axes(ctx, box, [xMin, xMax], [yMin, yMax]);
    drawGrid(ax, { xTickTarget: 5 });
    drawAxisLabels(ctx, box, "Distância (m)", "Pressão Acústica (dB)");
    const limitLabel = `${limit} dB`;
    drawLimitLine(ax, limit, limitLabel);
    drawScatter(ax, xs, ys, "o", COLORS.red, 40);

    // Anotações
    const sorted = [...filtered].sort(
      (a, b) => (a.gps_distance_m ?? 0) - (b.gps_distance_m ?? 0)
    );
    const items = sorted.map((r) => ({
      x: r.gps_distance_m,
      y: r.pspl_db,
      text: `${safeName(r.point_name || "Ponto")}\n${r.pspl_db.toFixed(1).replace(".", ",")}`,
    }));
    const limitY = ax.yToPx(limit);
    const pressureSpec = {
      rects: [{
        x0: box.x + box.w - measureText(ctx, limitLabel, NOTE_PX).w - 12,
        y0: limitY - 16 - NOTE_PX,
        x1: box.x + box.w,
        y1: limitY,
      }],
      points: filtered.map((r) => ({ x: r.gps_distance_m, y: r.pspl_db })),
      hLines: [limit],
    };
    if (usesNumbering(records)) {
      annotateNumbers(ax, filtered.map((r) => ({
        x: r.gps_distance_m, y: r.pspl_db, number: records.indexOf(r) + 1,
      })), pressureSpec);
    } else {
      annotatePoints(ax, items, POINT_LABEL_PX, pressureSpec);
    }

    drawLegend(
      ctx,
      [
        { label: `Limite de ${limit} dB`, color: COLORS.dark, isLine: true },
        { label: "Pressão sonora (dB)", color: COLORS.red, marker: "o" },
      ],
      box.x + box.w / 2,
      box.y + box.h + 188,
      box.w
    );

    return canvas;
  };

  // ------- chart 2: vibração NBR 9653 -------

  const curvePointsForXmax = (curve, xmax) => {
    const pts = [...curve]
      .map(([x, y]) => [Number(x), Number(y)])
      .sort((a, b) => a[0] - b[0]);
    const selected = pts.filter(([x]) => x <= xmax);
    if (
      selected.length === 0 ||
      selected[selected.length - 1][0] < xmax
    ) {
      selected.push([xmax, window.SismoCompliance.interpolateLimit(xmax, curve)]);
    }
    return selected;
  };

  const makeVibrationChart = (records, config) => {
    const chartCfg = config.charts || {};
    const limits = config.limits || {};
    const curve = limits.nbr9653_curve || [
      [0, 15], [4, 15], [15, 20], [40, 50], [1000, 50],
    ];
    const yTickStep = Number(chartCfg.vibration_y_tick_step ?? 0.2);
    const useBrokenY = chartCfg.vibration_use_broken_y !== false;
    const focusYMax = Number(chartCfg.vibration_y_focus_max ?? 1.0);

    const axesDefs = [
      { label: "Transversal", ppvKey: "tran_ppv_mm_s", freqKey: "tran_freq_hz", marker: "s", color: COLORS.red },
      { label: "Longitudinal", ppvKey: "long_ppv_mm_s", freqKey: "long_freq_hz", marker: "D", color: COLORS.dark },
      { label: "Vertical", ppvKey: "vert_ppv_mm_s", freqKey: "vert_freq_hz", marker: "^", color: COLORS.gray },
    ];

    const freqs = [];
    const ppvs = [];
    for (const r of records) {
      for (const a of axesDefs) {
        if (r[a.freqKey] != null && r[a.ppvKey] != null) {
          freqs.push(r[a.freqKey]);
          ppvs.push(r[a.ppvKey]);
        }
      }
    }
    const maxFreq = freqs.length ? Math.max(...freqs) : 60;
    const maxPpv = ppvs.length ? Math.max(...ppvs) : 1;
    const xMax = Math.max(
      Number(chartCfg.vibration_x_max_minimum ?? 60),
      maxFreq * 1.35
    );
    const yMax = Math.max(
      Number(chartCfg.vibration_y_max_minimum ?? 60),
      maxPpv * 1.35
    );

    const curvePts = curvePointsForXmax(curve, xMax);
    const curveYs = curvePts.map((p) => p[1]);
    const curveYMin = curveYs.length ? Math.min(...curveYs) : 15;
    const curveYMax = curveYs.length ? Math.max(...curveYs) : 50;
    const shouldBreakY = useBrokenY && maxPpv < curveYMin * 0.25;
    const { width: canvasW, height: canvasH } = canvasDimensions(config);

    const canvas = createCanvas(canvasW, canvasH);
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvasW, canvasH);
    const xMin = Number(chartCfg.vibration_x_min ?? 0);
    const yMinFocus = Number(chartCfg.vibration_y_min ?? 0);

    const { x: outerLeft, y: outerTop, w: outerW, h: outerH } = plotArea(canvasW, canvasH);

    let axTop = null;
    let axBottom;
    if (shouldBreakY) {
      const gap = 64; // separa os números dos dois painéis
      const topRatio = 0.32; // o painel da curva ABNT ocupa menos altura; o PPV recebe a maior parte
      const topH = outerH * topRatio - gap / 2;
      const bottomH = outerH * (1 - topRatio) - gap / 2;
      const yFocusMax = Math.max(focusYMax, maxPpv * 1.35, yTickStep * 5);
      axTop = new Axes(
        ctx,
        { x: outerLeft, y: outerTop, w: outerW, h: topH },
        [xMin, xMax],
        [Math.max(0, curveYMin - 2), curveYMax + 13]
      );
      axBottom = new Axes(
        ctx,
        { x: outerLeft, y: outerTop + topH + gap, w: outerW, h: bottomH },
        [xMin, xMax],
        [yMinFocus, yFocusMax]
      );
    } else {
      axBottom = new Axes(
        ctx,
        { x: outerLeft, y: outerTop, w: outerW, h: outerH },
        [xMin, xMax],
        [yMinFocus, yMax]
      );
    }

    // Grid + curva NBR no top.
    if (axTop) {
      drawGrid(axTop, { yTicks: niceTicks(axTop.yLim[0], axTop.yLim[1], 2), hideXLabels: true, noBaseline: true });
      fillText(ctx, "Limite ABNT NBR 9653", axTop.box.x + axTop.box.w - 4, axTop.yToPx(curveYMax) - 16, { size: NOTE_PX, align: "right" });
      drawCurve(axTop, curvePts, COLORS.dark, 6);
      // Guias vermelhas dos pontos internos da curva no top.
      for (const [x, y] of curvePts.slice(1, -1)) {
        if (x <= xMax && y >= axTop.yLim[0] && y <= axTop.yLim[1]) {
          // linha vertical do eixo até o ponto
          drawGuideLine(axTop, x, axTop.yLim[0], x, y);
          // linha horizontal do eixo Y até o ponto
          drawGuideLine(axTop, xMin, y, x, y);
        }
      }
      // Marca da quebra: dois traços diagonais na borda inferior do axTop.
      const d = 12;
      const y = axTop.box.y + axTop.box.h;
      ctx.save();
      ctx.strokeStyle = COLORS.dark;
      ctx.lineWidth = 3;
      for (const cx of [axTop.box.x, axTop.box.x + axTop.box.w]) {
        ctx.beginPath();
        ctx.moveTo(cx - d, y - d);
        ctx.lineTo(cx + d, y + d);
        ctx.stroke();
      }
      ctx.restore();
    }

    // Grid + pontos de scatter no axBottom.
    drawGrid(axBottom, shouldBreakY && yTickStep > 0 ? { yTicks: stepTicks(axBottom.yLim[0], axBottom.yLim[1], yTickStep) } : {});
    if (yTickStep > 0) {
      drawMinorGrid(axBottom, yTickStep);
    }

    // Guias vermelhas da curva NBR também no axBottom.
    if (axTop) {
      for (const [x, y] of curvePts.slice(1, -1)) {
        if (x <= xMax && y >= axTop.yLim[0] && y <= axTop.yLim[1]) {
          // vertical do axBottom pega toda a altura visível.
          drawGuideLine(axBottom, x, axBottom.yLim[0], x, axBottom.yLim[1]);
        }
      }
      // A marca de quebra também no axBottom (topo).
      const d = 12;
      const y = axBottom.box.y;
      ctx.save();
      ctx.strokeStyle = COLORS.dark;
      ctx.lineWidth = 3;
      for (const cx of [axBottom.box.x, axBottom.box.x + axBottom.box.w]) {
        ctx.beginPath();
        ctx.moveTo(cx - d, y - d);
        ctx.lineTo(cx + d, y + d);
        ctx.stroke();
      }
      ctx.restore();
    } else {
      // Sem quebra: desenha a curva NBR direto no axBottom.
      drawCurve(axBottom, curvePts, COLORS.dark, 6);
      for (const [x, y] of curvePts.slice(1, -1)) {
        if (x <= xMax && y <= axBottom.yLim[1]) {
          drawGuideLine(axBottom, x, axBottom.yLim[0], x, y);
          drawGuideLine(axBottom, xMin, y, x, y);
        }
      }
    }

    for (const a of axesDefs) {
      const xs = [];
      const ys = [];
      for (const r of records) {
        if (r[a.freqKey] != null && r[a.ppvKey] != null) {
          xs.push(r[a.freqKey]);
          ys.push(r[a.ppvKey]);
        }
      }
      drawScatter(axBottom, xs, ys, a.marker, a.color, 40);
    }

    // Anotações (só o maior eixo por ponto, no axBottom).
    const sortedRecords = [...records].sort((a, b) => {
      const fa = a.evaluation?.ppv_max_freq_hz;
      const fb = b.evaluation?.ppv_max_freq_hz;
      const ka = [fa == null ? 0 : 1, fa ?? 0];
      const kb = [fb == null ? 0 : 1, fb ?? 0];
      if (ka[0] !== kb[0]) return ka[0] - kb[0];
      return ka[1] - kb[1];
    });
    const items = [];
    for (const r of sortedRecords) {
      const ev = r.evaluation || {};
      const targets = axesDefs
        .filter((a) => r[a.freqKey] != null && r[a.ppvKey] != null)
        .map((a) => ({ x: r[a.freqKey], y: r[a.ppvKey] }));
      let f = ev.ppv_max_freq_hz;
      let p = ev.ppv_max_mm_s;
      // Sem frequência no eixo do maior PPV: rotula o maior ponto que foi plotado.
      if (f == null || p == null) {
        const top = [...targets].sort((a, b) => b.y - a.y)[0];
        if (!top) continue;
        ({ x: f, y: p } = top);
      }
      items.push({ x: f, y: p, text: safeName(r.point_name || "Ponto"), targets, number: records.indexOf(r) + 1 });
    }
    const seriesPoints = [];
    for (const a of axesDefs) {
      for (const r of records) {
        if (r[a.freqKey] != null && r[a.ppvKey] != null) {
          seriesPoints.push({ x: r[a.freqKey], y: r[a.ppvKey] });
        }
      }
    }
    const vibrationSpec = {
      points: seriesPoints,
      polylines: shouldBreakY ? [] : [curvePts],
    };
    if (usesNumbering(records)) annotateNumbers(axBottom, items, vibrationSpec);
    // Posiciona primeiro os pontos mais altos, que têm mais área livre: menos setas cruzadas.
    else annotatePoints(axBottom, [...items].sort((a, b) => b.y - a.y), POINT_LABEL_PX, vibrationSpec);

    // Labels dos eixos (só no axBottom).
    drawAxisLabels(ctx, axBottom.box, "Frequência (Hz)", "PPV (mm/s)");

    // Legenda combinada.
    const legendEntries = [
      { label: "Limite ABNT", color: COLORS.dark, isLine: true },
      ...axesDefs.map((a) => ({ label: `${a.label} (mm/s)`, color: a.color, marker: a.marker })),
    ];
    drawLegend(
      ctx,
      legendEntries,
      outerLeft + outerW / 2,
      axBottom.box.y + axBottom.box.h + 188,
      outerW
    );

    return canvas;
  };

  const createCanvas = (w, h) => {
    // No browser usamos OffscreenCanvas se disponível, senão canvas normal.
    if (typeof OffscreenCanvas !== "undefined") {
      try { return new OffscreenCanvas(w, h); } catch (_) { /* fallthrough */ }
    }
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    return c;
  };

  const canvasToBlob = (canvas) => new Promise((resolve) => {
    if (typeof canvas.convertToBlob === "function") {
      canvas.convertToBlob({ type: "image/png" }).then(resolve);
    } else {
      canvas.toBlob(resolve, "image/png");
    }
  });

  const canvasToPngBytes = async (canvas) => {
    const blob = await canvasToBlob(canvas);
    return new Uint8Array(await blob.arrayBuffer());
  };

  const canvasToDataURL = (canvas) => {
    if (canvas.toDataURL) return canvas.toDataURL("image/png");
    return null; // OffscreenCanvas não tem toDataURL — use bytes.
  };

  window.SismoCharts = {
    makePressureChart,
    makeVibrationChart,
    canvasToPngBytes,
    canvasToDataURL,
    CANVAS_W: DEFAULT_CANVAS.width,
    CANVAS_H: DEFAULT_CANVAS.height,
    canvasDimensions,
    usesNumbering,
  };
})();
