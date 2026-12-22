// Onepage A4 em pdf-lib (versão web; layout próprio, evoluído a partir de src/report.py).
// Origem A4: canto inferior esquerdo, y cresce para cima. 1 pt = 1/72".
// Estilo: fundo branco, sem cartões nem molduras; título vermelho em caixa alta,
// blocos separados por fios finos; texto com quebra de linha, sem reticências.
(() => {
  const palette = window.SISMO_CONFIG?.branding?.palette || {};
  const PAGE_W = 595.28;
  const PAGE_H = 841.89;
  const MARGIN = 28;
  const FIRST_PAGE_CARD_SLOTS = 3;
  // Nenhum conteúdo desce abaixo desta linha (o fio do rodapé fica em y=30).
  const CONTENT_BOTTOM = 40;
  // Altura do gráfico se ajusta à sobra da página (o raster é gerado na mesma proporção).
  const MIN_CHART_H = 210;
  const MAX_CHART_H = 370;
  const SECTION_GAP = 20;
  // Mesmo mapeamento de src/compliance.AXIS_FIELDS.
  const AXIS_FIELDS = {
    Tran: "tran_ppv_mm_s",
    Vert: "vert_ppv_mm_s",
    Long: "long_ppv_mm_s",
  };

  const COLORS = {
    red: palette.enaex_red || "#B5121B",
    // Verde escurecido: legível em texto pequeno.
    green: palette.status_conforme_text || "#3F7600",
    dark: palette.enaex_gray || "#3D4148",
    text: palette.text || "#3D4148",
    muted: palette.muted || "#4A4F55",
    axis_gray: palette.axis_gray || "#8A8F96",
    line: palette.gray_200 || "#E3E3E3",
    white: palette.white || "#FFFFFF",
    status_gray: palette.status_ausente_text || "#8A8F96",
    status_verificar: palette.status_verificar_text || "#A4232B",
  };

  const hexToRgb = (hex) => {
    const h = hex.replace("#", "");
    const n = parseInt(h, 16);
    return { r: ((n >> 16) & 255) / 255, g: ((n >> 8) & 255) / 255, b: (n & 255) / 255 };
  };
  const rgbColor = (hex, pdflib) => {
    const { r, g, b } = hexToRgb(hex);
    return pdflib.rgb(r, g, b);
  };

  const fmtNum = (value, digits = 3, comma = true, qualifier = null) => {
    if (value === null || value === undefined) return "N/D";
    let txt = Number(value).toFixed(digits);
    if (comma) txt = txt.replace(".", ",");
    if (qualifier === "<" || qualifier === ">") txt = `${qualifier}${txt}`;
    return txt;
  };
  const fmtRecordNum = (record, field, digits = 3) =>
    fmtNum(record?.[field], digits, true, record?.numeric_qualifiers?.[field]);
  const fmtDateIso = (value) => {
    if (!value) return "N/D";
    const parts = String(value).split("-");
    if (parts.length === 3) return `${parts[2]}/${parts[1]}/${parts[0]}`;
    return String(value);
  };

  // Fontes Standard do pdf-lib (Helvetica) usam WinAnsi. Substituímos glifos
  // comuns que não caem no encoding por equivalentes textuais.
  const WIN_ANSI_FALLBACK = {
    "■": "•", "▪": "•", "◼": "•",
    "≤": "<=", "≥": ">=", "≠": "!=", "→": "->", "←": "<-",
    "✅": "OK", "⚠️": "!", "⚠": "!",
  };
  const sanitizeForWinAnsi = (text) => {
    let out = "";
    for (const ch of String(text)) {
      out += WIN_ANSI_FALLBACK[ch] ?? ch;
    }
    return out;
  };
  const drawText = (page, text, x, y, size, color, bold, fonts, pdflib) => {
    page.drawText(sanitizeForWinAnsi(text), {
      x, y, size,
      font: bold ? fonts.bold : fonts.regular,
      color: rgbColor(color, pdflib),
    });
  };
  const drawHairline = (page, x1, x2, y, thickness, color, pdflib) => {
    page.drawLine({
      start: { x: x1, y },
      end: { x: x2, y },
      color: rgbColor(color, pdflib),
      thickness,
    });
  };

  const fitImage = (page, image, x, y, w, h) => {
    if (!image) return;
    const scale = Math.min(w / image.width, h / image.height);
    const nw = image.width * scale;
    const nh = image.height * scale;
    page.drawImage(image, { x: x + (w - nw) / 2, y: y + (h - nh) / 2, width: nw, height: nh });
  };

  // Rótulo de seção em cinza com fio fino. `baseline` é a linha de base do título.
  const drawSectionHeader = (page, x, baseline, w, title, config, fonts, pdflib) => {
    const ruleWidth = Number(config.report_layout?.section_rule_width ?? 0.85);
    drawText(page, title, x, baseline, 10, COLORS.muted, true, fonts, pdflib);
    drawHairline(page, x, x + w, baseline - 6, ruleWidth, COLORS.line, pdflib);
  };

  // Quebra de linha por palavras; palavra maior que a largura é partida. Nada é descartado.
  const wrapText = (text, size, maxWidth, font) => {
    const fits = (t) => font.widthOfTextAtSize(t, size) <= maxWidth;
    const lines = [];
    let line = "";
    for (let word of sanitizeForWinAnsi(text).split(/\s+/).filter(Boolean)) {
      const candidate = line ? `${line} ${word}` : word;
      if (fits(candidate)) {
        line = candidate;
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
    return lines;
  };

  const campaignLine = (config, summary) => {
    const client = summary.client || config.project?.client_default || "US MINERAÇÃO VALE-VERDE";
    return `CAMPANHA ${fmtDateIso(summary.event_date)} - ${client}`;
  };
  const reportTitle = (config) =>
    String(config.project?.title || "MONITORAMENTO SISMOGRÁFICO").toUpperCase();

  // Título (y=790), subtítulo (y=772), logo à direita e fio em y=761.
  const drawHeader = (page, config, summary, assets, fonts, pdflib) => {
    const margin = Number(config.report_layout?.page_margin ?? MARGIN);
    drawText(page, reportTitle(config), margin, 790, 20, COLORS.red, true, fonts, pdflib);
    drawText(page, campaignLine(config, summary), margin, 772, 10, COLORS.muted, false, fonts, pdflib);
    if (assets.logo) {
      const scale = Math.min(120 / assets.logo.width, 32 / assets.logo.height);
      const w = assets.logo.width * scale;
      const h = assets.logo.height * scale;
      page.drawImage(assets.logo, { x: PAGE_W - margin - w, y: 788 - h / 2, width: w, height: h });
    }
    drawHairline(page, margin, PAGE_W - margin, 761, 0.6, COLORS.line, pdflib);
  };

  const ppvDetail = (records, summary, config) => {
    const max = summary.max_ppv || {};
    const record = records.find(
      (r) => r.point_name === max.point_name && r.evaluation?.ppv_max_mm_s === max.value_mm_s
    );
    const freq = record?.evaluation?.ppv_max_freq_hz;
    const axis = record?.evaluation?.ppv_max_axis;
    const limit = window.SismoCompliance.interpolateLimit(freq, config.limits?.nbr9653_curve);
    if (limit === null || !axis) return null;
    const freqText = fmtRecordNum(record, `${axis.toLowerCase()}_freq_hz`, 1);
    return {
      text: `Limite ${fmtNum(limit, 2)} mm/s a ${freqText} Hz`,
      above: max.value_mm_s > limit,
    };
  };

  const psplDetail = (summary, config) => {
    const value = summary.max_pspl?.value_db;
    const limit = config.limits?.sound_pressure_db;
    if (value === null || value === undefined || limit === null || limit === undefined) return null;
    const margin = Number(limit) - value;
    const above = margin < 0;
    // Valor "<x" implica margem ">y" (e vice-versa); acima do limite o sentido se mantém.
    const q = summary.max_pspl.qualifier;
    const flipped = q === "<" ? ">" : q === ">" ? "<" : null;
    const diff = fmtNum(Math.abs(margin), 1, true, above ? q : flipped);
    const limitText = `${fmtNum(limit, 1)} dB(L)`;
    return {
      text: above ? `${diff} dB acima de ${limitText}` : `Margem ${diff} dB até ${limitText}`,
      above,
    };
  };

  // Faixa de 4 indicadores separados por fios verticais. Retorna o y inferior.
  const drawIndicators = (page, x, top, w, records, summary, config, fonts, pdflib) => {
    const colW = w / 4;
    const items = [
      ["MAIOR PPV", summary.max_ppv, "value_mm_s", 3, "mm/s", ppvDetail(records, summary, config)],
      ["MAIOR PVS", summary.max_pvs, "value_mm_s", 3, "mm/s", null],
      ["MAIOR PSPL", summary.max_pspl, "value_db", 1, "dB(L)", psplDetail(summary, config)],
      ["PONTOS MONITORADOS", null, null, 0, "", null],
    ];
    let bottom = top - 55;
    items.forEach(([label, data, key, digits, unit, detail], i) => {
      const cx = x + i * colW + (i ? 10 : 0);
      const maxW = colW - 14;
      const value = data ? fmtNum(data[key], digits, true, data.qualifier) : String(records.length);
      drawText(page, label, cx, top - 8, 8, COLORS.muted, true, fonts, pdflib);
      const color = detail?.above ? COLORS.status_verificar : COLORS.dark;
      drawText(page, value, cx, top - 31, 20, color, true, fonts, pdflib);
      if (unit && value !== "N/D") {
        const vw = fonts.bold.widthOfTextAtSize(value, 20);
        drawText(page, unit, cx + vw + 3, top - 31, 9, COLORS.muted, false, fonts, pdflib);
      }
      let y = top - 45;
      const name = data ? data.point_name || "N/D" : records.length === 1 ? "ponto com registro" : "pontos com registro";
      for (const line of wrapText(name, 8.5, maxW, fonts.regular)) {
        drawText(page, line, cx, y, 8.5, COLORS.text, false, fonts, pdflib);
        y -= 10.5;
      }
      if (detail) {
        for (const line of wrapText(detail.text, 8, maxW, fonts.regular)) {
          drawText(page, line, cx, y, 8, detail.above ? COLORS.status_verificar : COLORS.muted, detail.above, fonts, pdflib);
          y -= 10;
        }
      }
      bottom = Math.min(bottom, y + 5);
    });
    for (let i = 1; i < 4; i++) {
      page.drawLine({
        start: { x: x + i * colW, y: bottom },
        end: { x: x + i * colW, y: top },
        color: rgbColor(COLORS.line, pdflib),
        thickness: 0.7,
      });
    }
    return bottom;
  };

  // Parágrafos da conclusão; com poucos pontos, um nome por linha.
  const conformityText = (summary) => {
    // Ponto com dado ausente não pode ser declarado conforme junto dos demais.
    if (summary.all_conforme_abnt === true && !(summary.missing_evaluation_points || []).length) {
      return ["Todos os pontos abaixo dos limites da ABNT NBR 9653:2018."];
    }
    const exceedanceNames = (summary.nbr_exceedance_points || []).map((e) => e.point_name || "N/D");
    const missingNames = summary.missing_evaluation_points || [];
    const group = (title, names) =>
      names.length <= 4
        ? [`${title}:`, ...names.map((name) => `•  ${name}`)]
        : [`${title}: ${names.join(", ")}.`];
    const count = (n) => (n === 1 ? "1 ponto" : `${n} pontos`);
    const lines = [];
    if (exceedanceNames.length) {
      lines.push(...group(
        `${count(exceedanceNames.length)} acima dos limites da ABNT NBR 9653:2018 (ver Pontos Monitorados)`,
        exceedanceNames
      ));
    }
    if (missingNames.length) {
      lines.push(...group(`${count(missingNames.length)} com dado ausente para avaliação`, missingNames));
    }
    return lines.length
      ? lines
      : ["Há ponto(s) acima de limite ou com dado ausente para avaliação."];
  };

  const exceededFields = (record) => {
    const fields = new Set();
    for (const item of record.evaluation?.nbr_exceedances || []) {
      if (item.criterion === "pspl") fields.add("pspl_db");
      else if (item.criterion === "ppv_nbr9653") fields.add(AXIS_FIELDS[item.axis]);
    }
    return fields;
  };

  const FIELD_NAMES = {
    pspl_db: "PSPL",
    tran_ppv_mm_s: "PPV Tran",
    vert_ppv_mm_s: "PPV Vert",
    long_ppv_mm_s: "PPV Long",
    "tran_ppv_mm_s:freq_hz": "frequência Tran",
    "vert_ppv_mm_s:freq_hz": "frequência Vert",
    "long_ppv_mm_s:freq_hz": "frequência Long",
  };

  const pointReasonText = (record) => {
    const items = record.evaluation?.nbr_exceedances || [];
    const parts = items.map((item) => window.SismoCompliance.formatExceedance(item));
    const missing = (record.evaluation?.missing_criteria || []).map((key) => FIELD_NAMES[key] || key);
    if (missing.length) parts.push(`Dado ausente: ${missing.join(", ")}`);
    else if (!items.length && record.evaluation?.overall_conforme_abnt == null) {
      parts.push("Dado ausente para avaliação ABNT");
    }
    return parts.join(" · ");
  };

  // Conclusão com quebra de linha. `baseline` é a do título; retorna o y inferior.
  const drawConclusion = (page, x, baseline, w, summary, config, fonts, pdflib) => {
    drawSectionHeader(page, x, baseline, w, config.report_text?.conclusion_title || "Conclusão Técnica", config, fonts, pdflib);
    const color = summary.all_conforme_abnt === false ? COLORS.status_verificar : COLORS.text;
    let y = baseline - 21;
    for (const paragraph of conformityText(summary)) {
      for (const line of wrapText(paragraph, 11, w, fonts.regular)) {
        drawText(page, line, x, y, 11, color, false, fonts, pdflib);
        y -= 14;
      }
    }
    if (config.report?.show_vibration_index !== false) {
      const vibLimit = config.limits?.vibration_status_mm_s ?? 0.8;
      const ok = summary.all_below_configured_vibration_limit;
      const limitText = `${String(vibLimit).replace(".", ",")} mm/s`;
      const vibText = ok == null
        ? "Índices de vibração: N/D."
        : `Índices de vibração: ${ok ? "abaixo" : "acima"} de ${limitText}.`;
      const vibColor = ok == null ? COLORS.status_gray : ok ? COLORS.green : COLORS.status_verificar;
      drawText(page, vibText, x, y - 2, 11, vibColor, true, fonts, pdflib);
      y -= 16;
    }
    return y + 10;
  };

  const drawChart = (page, x, baseline, w, h, title, chartImage, config, fonts, pdflib) => {
    drawSectionHeader(page, x, baseline, w, title, config, fonts, pdflib);
    fitImage(page, chartImage, x, baseline - 8 - h, w, h);
  };

  const pointStatusText = (record) => {
    const ok = record.evaluation?.overall_conforme_abnt;
    if (ok === true) return ["CONFORME ABNT", COLORS.green];
    if (ok === false) return ["VERIFICAR", COLORS.status_verificar];
    return ["DADO AUSENTE", COLORS.status_gray];
  };

  const NAME_SIZE = 11;
  const BODY_SIZE = 9;
  const REASON_SIZE = 8.8;
  const STATUS_SIZE = 9;
  const COLUMN_GAP = 18;
  // [espaço entre blocos, altura da linha], do mais folgado ao mais denso.
  const DENSITIES = [[18, 15], [14, 14], [10, 13]];
  const MAX_CARD_GAP = 28;
  const MAX_ROW_H = 19;

  // Mede o bloco de um ponto antes de desenhar (nome e motivo podem ocupar várias linhas).
  const measurePointCard = (w, record, fonts, rowH, number) => {
    const [statusLabel, statusColor] = pointStatusText(record);
    const statusWidth = fonts.bold.widthOfTextAtSize(statusLabel, STATUS_SIZE);
    const prefix = number ? `${number}. ` : "";
    const name = prefix + String(record.point_name || "PONTO MONITORADO").toUpperCase();
    const nameLines = wrapText(name, NAME_SIZE, w - statusWidth - 16, fonts.bold);
    const reason = pointReasonText(record);
    const reasonLines = reason ? wrapText(reason, REASON_SIZE, w, fonts.regular) : [];
    const headerH = 10 + 13 * (nameLines.length - 1) + 12 * reasonLines.length + 6;
    return { statusLabel, statusColor, statusWidth, nameLines, reasonLines, headerH, height: headerH + 3 * rowH };
  };

  const withUnit = (text, unit) => (text === "N/D" ? text : `${text} ${unit}`);

  // `top` é o topo do bloco; retorna a altura ocupada.
  const drawPointCard = (page, x, top, w, record, fonts, pdflib, rowH, number) => {
    const m = measurePointCard(w, record, fonts, rowH, number);
    // Sem moldura: fio fino sob o nome, tabela com fios horizontais e status em texto à direita.
    drawText(page, m.statusLabel, x + w - m.statusWidth, top - 10, STATUS_SIZE, m.statusColor, true, fonts, pdflib);
    let y = top - 10;
    m.nameLines.forEach((line, i) => {
      if (i) y -= 13;
      drawText(page, line, x, y, NAME_SIZE, COLORS.dark, true, fonts, pdflib);
    });
    const reasonColor = m.statusLabel === "VERIFICAR" ? COLORS.status_verificar : COLORS.muted;
    for (const line of m.reasonLines) {
      y -= 12;
      drawText(page, line, x, y, REASON_SIZE, reasonColor, false, fonts, pdflib);
    }
    const ruleY = top - m.headerH;
    drawHairline(page, x, x + w, ruleY, 0.7, COLORS.line, pdflib);

    const blockW = (w - 2 * COLUMN_GAP) / 3;
    const num = (field, digits) => fmtRecordNum(record, field, digits);
    const axisText = (axis) =>
      `${withUnit(num(`${axis}_ppv_mm_s`, 3), "mm/s")} | ${withUnit(num(`${axis}_freq_hz`, 1), "Hz")}`;
    // Cada célula carrega o campo medido: células que ultrapassam a norma ficam em vermelho.
    const columns = [
      [
        ["Data", fmtDateIso(record.event_date), null],
        ["PSPL", withUnit(num("pspl_db", 1), "dB(L)"), "pspl_db"],
        ["Mic", withUnit(num("mic_freq_hz", 1), "Hz"), null],
      ],
      [
        ["PVS", withUnit(num("pvs_mm_s", 3), "mm/s"), null],
        ["SD", num("scaled_distance", 1), null],
        ["Dist / Carga", `${withUnit(num("gps_distance_m", 1), "m")} | ${withUnit(num("charge_kg", 1), "kg")}`, null],
      ],
      [
        ["Tran", axisText("tran"), "tran_ppv_mm_s"],
        ["Vert", axisText("vert"), "vert_ppv_mm_s"],
        ["Long", axisText("long"), "long_ppv_mm_s"],
      ],
    ];
    const exceeded = exceededFields(record);
    columns.forEach((rows, col) => {
      const bx = x + col * (blockW + COLUMN_GAP);
      rows.forEach(([label, value, field], i) => {
        const yy = ruleY - rowH + 3.5 - i * rowH;
        if (i < 2) drawHairline(page, bx, bx + blockW, yy - 3.5, 0.35, COLORS.line, pdflib);
        const isExceeded = field !== null && exceeded.has(field);
        const font = isExceeded ? fonts.bold : fonts.regular;
        // Valor excepcionalmente longo reduz o corpo em vez de invadir o rótulo.
        const room = blockW - fonts.bold.widthOfTextAtSize(label, BODY_SIZE) - 8;
        const natural = font.widthOfTextAtSize(sanitizeForWinAnsi(value), BODY_SIZE);
        const size = Math.min(BODY_SIZE, BODY_SIZE * room / natural);
        const valueW = natural * size / BODY_SIZE;
        drawText(page, label, bx, yy, BODY_SIZE, COLORS.muted, true, fonts, pdflib);
        drawText(
          page, value, bx + blockW - valueW, yy, size,
          isExceeded ? COLORS.status_verificar : COLORS.text,
          isExceeded, fonts, pdflib
        );
      });
    });
    return m.height;
  };

  // Distribui a sobra vertical entre as linhas e os espaços dos blocos de uma página.
  const spreadBlocks = (count, gap, rowH, spare) => {
    if (!count || spare <= 0) return [gap, rowH];
    const rows = Math.min(MAX_ROW_H, rowH + spare / (count * 3));
    const left = spare - (rows - rowH) * count * 3;
    const gaps = count > 1 ? Math.min(MAX_CARD_GAP, gap + left / (count - 1)) : gap;
    return [gaps, rows];
  };

  const drawFooter = (page, config, fonts, pdflib) => {
    const reportLayout = config.report_layout || {};
    const footerH = Number(reportLayout.footer_height ?? 30);
    const side = Number(reportLayout.footer_side_padding ?? 28);
    // Régua fina escura no topo do rodapé; texto pequeno, cinza, em caixa alta, à direita.
    drawHairline(page, side, PAGE_W - side, footerH, 0.6, COLORS.dark, pdflib);
    const base = config.project?.base_normativa || "ABNT NBR 9653:2018";
    const footerBadge = config.project?.footer_badge || "DNA - ENAEX";
    const footerText = sanitizeForWinAnsi(`BASE NORMATIVA: ${base.toUpperCase()}   -   ${footerBadge}`);
    const fontSize = 6.5;
    const textWidth = fonts.regular.widthOfTextAtSize(footerText, fontSize);
    const baseY = footerH / 2 - 2;
    // Ícone de DNA vermelho do tamanho da fonte, logo depois do texto e alinhado à direita.
    const iconGap = 3;
    const iconW = fontSize * 0.8;
    const iconX = PAGE_W - side - iconW;
    const textX = iconX - iconGap - textWidth;
    drawText(page, footerText, textX, baseY, fontSize, COLORS.muted, false, fonts, pdflib);
    drawDnaIcon(page, iconX, baseY - 1, iconW, fontSize + 2, COLORS.red, pdflib);
  };

  // Hélice dupla vertical: 1,5 volta por fita, fitas defasadas e três travessas de ponta a ponta.
  const drawDnaIcon = (page, x, y, w, h, color, pdflib) => {
    const steps = 60;
    const turns = 1.5;
    const cx = x + w / 2;
    const amp = (w / 2) * 0.92;
    const strandX = (t, phase) => cx + amp * Math.sin(2 * Math.PI * turns * t + phase);
    const strandY = (t) => y + t * h;
    const strokeColor = rgbColor(color, pdflib);
    for (const phase of [0, Math.PI]) {
      for (let i = 0; i < steps; i++) {
        const t0 = i / steps;
        const t1 = (i + 1) / steps;
        page.drawLine({
          start: { x: strandX(t0, phase), y: strandY(t0) },
          end: { x: strandX(t1, phase), y: strandY(t1) },
          color: strokeColor,
          thickness: 0.75,
        });
      }
    }
    // Travessas nos pontos em que as fitas estão nos extremos opostos.
    for (const t of [1 / 6, 1 / 2, 5 / 6]) {
      page.drawLine({
        start: { x: strandX(t, 0), y: strandY(t) },
        end: { x: strandX(t, Math.PI), y: strandY(t) },
        color: strokeColor,
        thickness: 0.6,
      });
    }
  };

  const fetchAssetBytes = async (url) => {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Falha ao carregar ${url}: ${res.status}`);
    return new Uint8Array(await res.arrayBuffer());
  };

  const buildPdfReport = async ({ records, summary, config, chartCanvases, renderCharts, logoUrl }) => {
    const pdflib = window.PDFLib;
    if (!pdflib) throw new Error("pdf-lib ainda não carregou. Recarregue a página.");

    const doc = await pdflib.PDFDocument.create();
    const page = doc.addPage([PAGE_W, PAGE_H]);
    const fonts = {
      regular: await doc.embedFont(pdflib.StandardFonts.Helvetica),
      bold: await doc.embedFont(pdflib.StandardFonts.HelveticaBold),
    };
    let logoImage = null;
    try {
      const logoBytes = await fetchAssetBytes(logoUrl);
      logoImage = await doc.embedPng(logoBytes);
    } catch (err) {
      console.warn("Logo não pôde ser embutido:", err);
    }
    const reportLayout = config.report_layout || {};
    const margin = Number(reportLayout.page_margin ?? MARGIN);
    const contentW = PAGE_W - 2 * margin;
    const columnGap = Number(reportLayout.chart_column_gap ?? 14);
    const pointsTitle = config.report_text?.points_title || "Pontos Monitorados";

    drawHeader(page, config, summary, { logo: logoImage }, fonts, pdflib);
    drawSectionHeader(page, margin, 743, contentW, config.report_text?.executive_title || "Resumo da Campanha Realizada", config, fonts, pdflib);
    let cursor = drawIndicators(page, margin, 729, contentW, records, summary, config, fonts, pdflib);
    cursor = drawConclusion(page, margin, cursor - SECTION_GAP, contentW, summary, config, fonts, pdflib);

    const chartW = (contentW - columnGap) / 2;
    const chartBaseline = cursor - SECTION_GAP;
    const numbered = window.SismoCharts.usesNumbering(records);
    const numberOf = (i) => (numbered ? i + 1 : null);
    const blocksHeight = (from, count, gap, rowH) => {
      let total = gap * Math.max(count - 1, 0);
      for (let i = from; i < from + count; i++) {
        total += measurePointCard(contentW, records[i], fonts, rowH, numberOf(i)).height;
      }
      return total;
    };

    // Página 1: até 3 pontos inteiros; os gráficos ficam com o espaço restante.
    const available = chartBaseline - 8 - CONTENT_BOTTOM;
    const pointsHead = SECTION_GAP + 14;
    let onFirst = Math.min(FIRST_PAGE_CARD_SLOTS, records.length);
    let density = null;
    while (onFirst > 0) {
      density = DENSITIES.find(([gap, rowH]) =>
        available - pointsHead - blocksHeight(0, onFirst, gap, rowH) >= MIN_CHART_H);
      if (density) break;
      onFirst--;
    }
    let [cardGap, rowH] = density || DENSITIES[0];
    const blocks = onFirst ? pointsHead + blocksHeight(0, onFirst, cardGap, rowH) : 0;
    const chartH = Math.min(MAX_CHART_H, available - blocks);
    [cardGap, rowH] = spreadBlocks(onFirst, cardGap, rowH, available - chartH - blocks);

    const canvases = renderCharts ? renderCharts(chartW / chartH) : chartCanvases;
    const [pressureImg, vibrationImg] = await Promise.all(
      [canvases.pressure, canvases.vibration].map(async (canvas) =>
        doc.embedPng(await window.SismoCharts.canvasToPngBytes(canvas)))
    );
    drawChart(page, margin, chartBaseline, chartW, chartH, config.report_text?.pressure_chart_title || "Pressão Sonora x Distância", pressureImg, config, fonts, pdflib);
    drawChart(page, margin + chartW + columnGap, chartBaseline, chartW, chartH, config.report_text?.vibration_chart_title || "PPV x Limite ABNT", vibrationImg, config, fonts, pdflib);

    if (onFirst) {
      const pointsBaseline = chartBaseline - 8 - chartH - SECTION_GAP;
      drawSectionHeader(page, margin, pointsBaseline, contentW, pointsTitle, config, fonts, pdflib);
      let top = pointsBaseline - 14;
      for (let i = 0; i < onFirst; i++) {
        top -= drawPointCard(page, margin, top, contentW, records[i], fonts, pdflib, rowH, numberOf(i)) + cardGap;
      }
    }
    drawFooter(page, config, fonts, pdflib);

    // Páginas extras.
    const extraTop = 764;
    const [baseGap, baseRowH] = DENSITIES[0];
    let next = onFirst;
    while (next < records.length) {
      let count = 1;
      while (next + count < records.length &&
             extraTop - blocksHeight(next, count + 1, baseGap, baseRowH) >= CONTENT_BOTTOM) count++;
      const [gap, rows] = spreadBlocks(count, baseGap, baseRowH,
        extraTop - CONTENT_BOTTOM - blocksHeight(next, count, baseGap, baseRowH));
      const extra = doc.addPage([PAGE_W, PAGE_H]);
      drawText(extra, `${reportTitle(config)}  |  ${campaignLine(config, summary)}`, margin, 808, 9, COLORS.muted, false, fonts, pdflib);
      const title = onFirst
        ? config.report_text?.continued_points_title || "Pontos Monitorados - Continuação"
        : pointsTitle;
      drawSectionHeader(extra, margin, 784, contentW, title, config, fonts, pdflib);
      drawFooter(extra, config, fonts, pdflib);
      let top = extraTop;
      for (let i = next; i < next + count; i++) {
        top -= drawPointCard(extra, margin, top, contentW, records[i], fonts, pdflib, rows, numberOf(i)) + gap;
      }
      next += count;
    }

    return await doc.save();
  };

  window.SismoReport = { buildPdfReport, PAGE_W, PAGE_H };
})();
