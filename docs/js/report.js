// Port de src/report.py — onepage A4 em pdf-lib com paridade coordenada-a-coordenada.
// Origem A4 em pdf-lib e reportlab: canto inferior esquerdo, y cresce para cima. 1 pt = 1/72".
(() => {
  const palette = window.SISMO_CONFIG?.branding?.palette || {};
  // --- Constantes idênticas a src/report.py ---
  const PAGE_W = 595.28;
  const PAGE_H = 841.89;
  const FIRST_PAGE_CARD_SLOTS = 3;
  const FIRST_PAGE_LAST_CARD_Y = 45;
  const POINT_CARD_HEIGHT = 58;
  const POINT_CARD_GAP = 8;
  const POINTS_TITLE_GAP = 12;
  const CHART_TO_POINTS_GAP = 8;
  const CHARTS_TOP_LIMIT = 484;
  const MARGIN = 28;
  // Mesmo mapeamento de src/compliance.AXIS_FIELDS (Python do projeto principal).
  const AXIS_FIELDS = {
    Tran: "tran_ppv_mm_s",
    Vert: "vert_ppv_mm_s",
    Long: "long_ppv_mm_s",
  };

  const COLORS = {
    red: palette.enaex_red || "#E20613",
    green: palette.status_conforme || "#67C70A",
    dark: palette.enaex_gray || "#38424B",
    navy: palette.enaex_gray || "#38424B",
    text: palette.text || "#111827",
    muted: palette.muted || "#667085",
    line: palette.gray_200 || "#D9DEE7",
    light_green: palette.gray_50 || "#F7F8FA",
    shadow: palette.gray_300 || "#E1E5EA",
    white: palette.white || "#FFFFFF",
    header_band: palette.gray_100 || "#E8EAEE",
    header_client: "#697386",
    status_gray: palette.status_ausente || "#9AA1AC",
    status_conforme_bg: palette.status_conforme_bg || "#EAF7D5",
    status_conforme_text: palette.status_conforme_text || "#3F7600",
    status_verificar_bg: palette.status_verificar_bg || "#FDE8E7",
    status_verificar_text: palette.status_verificar_text || "#A4232B",
    status_ausente_bg: palette.status_ausente_bg || "#F2F3F5",
    status_ausente_text: palette.status_ausente_text || "#667085",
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

  // --- Helpers de desenho (equivalentes a _hex, _draw_round_rect, etc) ---

  const drawRoundedFill = (page, x, y, w, h, radius, color, pdflib) => {
    const r = Math.max(0, Math.min(Number(radius) || 0, w / 2, h / 2));
    if (r === 0) {
      page.drawRectangle({ x, y, width: w, height: h, color: rgbColor(color, pdflib) });
      return;
    }
    const fill = rgbColor(color, pdflib);
    page.drawRectangle({ x: x + r, y, width: Math.max(0, w - 2 * r), height: h, color: fill });
    page.drawRectangle({ x, y: y + r, width: w, height: Math.max(0, h - 2 * r), color: fill });
    page.drawCircle({ x: x + r, y: y + r, size: r, color: fill });
    page.drawCircle({ x: x + w - r, y: y + r, size: r, color: fill });
    page.drawCircle({ x: x + r, y: y + h - r, size: r, color: fill });
    page.drawCircle({ x: x + w - r, y: y + h - r, size: r, color: fill });
  };

  // Fontes Standard do pdf-lib (Helvetica) usam WinAnsi. Substituímos glifos
  // comuns que não caem no encoding por equivalentes textuais para não quebrar
  // a geração do PDF em campos gerados pelo usuário.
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

  // Títulos usam um marcador discreto, sem fios de separação decorativos.
  const drawSectionHeader = (page, x, y, w, h, title, color, fonts, pdflib, align = "left") => {
    const safeTitle = sanitizeForWinAnsi(title);
    const titleWidth = fonts.bold.widthOfTextAtSize(safeTitle, 9);
    const markerWidth = fonts.bold.widthOfTextAtSize(">", 9);
    const textX = align === "center" ? x + (w - titleWidth - markerWidth - 5) / 2 : x;
    drawText(page, ">", textX, y + h - 13, 9, COLORS.red, true, fonts, pdflib);
    drawText(page, title, textX + markerWidth + 5, y + h - 13, 9, color || COLORS.dark, true, fonts, pdflib);
  };

  const fitImage = (page, image, x, y, w, h) => {
    if (!image) return;
    const iw = image.width;
    const ih = image.height;
    const scale = Math.min(w / iw, h / ih);
    const nw = iw * scale;
    const nh = ih * scale;
    page.drawImage(image, {
      x: x + (w - nw) / 2,
      y: y + (h - nh) / 2,
      width: nw,
      height: nh,
    });
  };

  // --- Seções idênticas ao Python ---

  const drawHeader = (page, config, records, summary, assets, fonts, pdflib) => {
    const margin = Number(config.report_layout?.page_margin ?? MARGIN);
    if (assets.logo) {
      fitImage(page, assets.logo, margin, PAGE_H - 62, 112, 30);
    }
    const title = config.project?.title || "MONITORAMENTO SISMOGRÁFICO";
    const client = summary.client || config.project?.client_default || "US MINERAÇÃO VALE-VERDE";
    const eventDate = fmtDateIso(summary.event_date);
    drawText(page, String(title), margin, PAGE_H - 105, 15, COLORS.dark, true, fonts, pdflib);
    drawText(page, String(client).toUpperCase(), margin, PAGE_H - 127, 10.5, COLORS.muted, true, fonts, pdflib);
    drawText(page, `${eventDate}  |  ${records.length} pontos monitorados`, margin, PAGE_H - 143, 7.5, COLORS.muted, false, fonts, pdflib);
    const meta = "RELATÓRIO TÉCNICO";
    const metaWidth = fonts.regular.widthOfTextAtSize(sanitizeForWinAnsi(meta), 7);
    drawText(page, meta, PAGE_W - margin - metaWidth, PAGE_H - 46, 7, COLORS.muted, false, fonts, pdflib);
  };

  const drawScope = (page, x, y, w, h, config, records, summary, fonts, pdflib) => {
    const reportLayout = config.report_layout || {};
    const headerHeight = Number(reportLayout.section_header_height ?? 20);
    const ruleWidth = Number(reportLayout.section_rule_width ?? 0.85);
    const accentWidth = Number(reportLayout.section_accent_width ?? 26);
    drawSectionHeader(page, x + 12, y + h - headerHeight, w - 24, headerHeight, config.report_text?.scope_title || "Escopo da Campanha", COLORS.dark, fonts, pdflib, "left", ruleWidth, accentWidth);
    const y0 = y + h - 32;
    const eventDate = fmtDateIso(summary.event_date);
    const client = summary.client || config.project?.client_default || "N/D";
    drawText(page, `Data do evento: ${eventDate}`, x + 12, y0, 8, COLORS.text, false, fonts, pdflib);
    drawText(page, `Cliente: ${client}`, x + 12, y0 - 11, 8, COLORS.text, false, fonts, pdflib);
    drawText(page, `Pontos monitorados: ${records.length} fonte(s) de dados de sismógrafos processadas com sucesso.`, x + 12, y0 - 22, 8, COLORS.text, false, fonts, pdflib);
    if (config.report?.show_vibration_index !== false) {
      const vibLimit = config.limits?.vibration_status_mm_s ?? 0.8;
      const status = summary.all_below_configured_vibration_limit ? "abaixo" : "acima";
      const statusColor = summary.all_below_configured_vibration_limit ? COLORS.green : COLORS.red;
      page.drawRectangle({
        x: x + 12, y: y0 - 34, width: 6, height: 6,
        color: rgbColor(statusColor, pdflib),
      });
      drawText(page, `Índices de vibração: ${status} de ${String(vibLimit).replace(".", ",")} mm/s.`, x + 21, y0 - 33, 8, statusColor, true, fonts, pdflib);
    }
  };

  // Corta o texto com reticências para caber na largura (espelha _fit_text em src/report.py).
  const fitText = (text, size, maxWidth, font) => {
    const safe = sanitizeForWinAnsi(text);
    if (font.widthOfTextAtSize(safe, size) <= maxWidth) return safe;
    let trimmed = safe;
    while (trimmed && font.widthOfTextAtSize(`${trimmed}...`, size) > maxWidth) {
      trimmed = trimmed.slice(0, -1);
    }
    return `${trimmed.trimEnd()}...`;
  };

  const conformityText = (summary) => {
    if (summary.all_conforme_abnt === true) {
      return "Todos os pontos abaixo dos limites da ABNT NBR 9653:2018.";
    }
    const exceedanceNames = (summary.nbr_exceedance_points || []).map((e) => e.point_name || "N/D");
    const missingNames = summary.missing_evaluation_points || [];
    const parts = [];
    if (exceedanceNames.length) {
      parts.push(`Acima da ABNT NBR 9653:2018: ${exceedanceNames.join(", ")} (ver cartões)`);
    }
    if (missingNames.length) {
      parts.push(`Dado ausente para avaliação: ${missingNames.join(", ")}`);
    }
    return parts.length
      ? parts.join("; ")
      : "Há ponto(s) acima de limite ou com dado ausente para avaliação.";
  };

  const exceededFields = (record) => {
    const fields = new Set();
    for (const item of record.evaluation?.nbr_exceedances || []) {
      if (item.criterion === "pspl") fields.add("pspl_db");
      else if (item.criterion === "ppv_nbr9653") fields.add(AXIS_FIELDS[item.axis]);
    }
    return fields;
  };

  const pointReasonText = (record) => {
    const items = record.evaluation?.nbr_exceedances || [];
    if (items.length) {
      return items.map((item) => window.SismoCompliance.formatExceedance(item)).join(" · ");
    }
    if (record.evaluation?.overall_conforme_abnt == null) {
      return "Dado ausente para avaliação ABNT";
    }
    return "";
  };

  const drawConclusion = (page, x, y, w, h, records, summary, config, fonts, pdflib) => {
    const reportLayout = config.report_layout || {};
    const headerHeight = Number(reportLayout.section_header_height ?? 20);
    const ruleWidth = Number(reportLayout.section_rule_width ?? 0.85);
    const accentWidth = Number(reportLayout.section_accent_width ?? 26);
    drawSectionHeader(page, x + 12, y + h - headerHeight, w - 24, headerHeight, config.report_text?.conclusion_title || "Conclusão Técnica", COLORS.dark, fonts, pdflib, "left", ruleWidth, accentWidth);
    const rows = [
      ["Conformidade", conformityText(summary)],
      ["Maior PSPL", `${fmtNum(summary.max_pspl?.value_db, 1, true, summary.max_pspl?.qualifier)} dB(L) | ${summary.max_pspl?.point_name || "N/D"}`],
      ["Maior PPV", `${fmtNum(summary.max_ppv?.value_mm_s, 3, true, summary.max_ppv?.qualifier)} mm/s | ${summary.max_ppv?.point_name || "N/D"}`],
      ["Maior PVS", `${fmtNum(summary.max_pvs?.value_mm_s, 3, true, summary.max_pvs?.qualifier)} mm/s | ${summary.max_pvs?.point_name || "N/D"}`],
    ];
    const tableX = x + 12;
    const tableY = y + 8;
    const rowH = 11;
    const col1 = 88;
    for (let i = 0; i < rows.length; i++) {
      const [label, value] = rows[i];
      const yy = tableY + (rows.length - 1 - i) * rowH;
      drawText(page, label, tableX + 6, yy + 3, 7, COLORS.text, true, fonts, pdflib);
      const valueColor = label === "Conformidade" && summary.all_conforme_abnt === false
        ? COLORS.status_verificar_text
        : COLORS.text;
      drawText(page, fitText(value, 7, w - 24 - col1 - 12, fonts.regular), tableX + col1 + 6, yy + 3, 7, valueColor, false, fonts, pdflib);
    }
  };

  const drawChartCard = (page, x, y, w, h, title, chartImage, config, fonts, pdflib) => {
    const reportLayout = config.report_layout || {};
    const headerHeight = Number(reportLayout.chart_header_height ?? 20);
    const padding = Number(reportLayout.chart_inner_padding ?? 9);
    const ruleWidth = Number(reportLayout.section_rule_width ?? 0.85);
    const accentWidth = Number(reportLayout.section_accent_width ?? 26);
    drawSectionHeader(page, x + padding, y + h - headerHeight, w - 2 * padding, headerHeight, title, COLORS.dark, fonts, pdflib, "center", ruleWidth, accentWidth);
    fitImage(page, chartImage, x + padding, y + padding, w - 2 * padding, h - headerHeight - 2 * padding);
  };

  const pointStatusText = (record) => {
    const ok = record.evaluation?.overall_conforme_abnt;
    if (ok === true) return ["CONFORME ABNT", COLORS.green];
    if (ok === false) return ["VERIFICAR", COLORS.red];
    return ["DADO AUSENTE", COLORS.status_gray];
  };

  const drawPointCard = (page, x, y, w, h, record, config, fonts, pdflib) => {
    const reportLayout = config.report_layout || {};
    drawText(page, String(record.point_name || "PONTO MONITORADO").toUpperCase(), x + 12, y + h - 12, 8.3, COLORS.dark, true, fonts, pdflib);

    const tableX = x + 12;
    const tableY = y + 7;
    const rowH = 11;
    const labelW = 42;
    // Cada célula carrega o campo medido: células que ultrapassam a norma ficam em vermelho.
    const colPairs = [
      [
        ["Data", fmtDateIso(record.event_date), null],
        ["PSPL", `${fmtRecordNum(record, "pspl_db", 1)} dB(L)`, "pspl_db"],
        ["Mic", `${fmtRecordNum(record, "mic_freq_hz", 1)} Hz`, null],
      ],
      [
        ["PVS", `${fmtRecordNum(record, "pvs_mm_s", 3)} mm/s`, null],
        ["SD", fmtRecordNum(record, "scaled_distance", 1), null],
        ["Dist / Carga", `${fmtRecordNum(record, "gps_distance_m", 1)} m | ${fmtRecordNum(record, "charge_kg", 1)} kg`, null],
      ],
      [
        ["Tran", `${fmtRecordNum(record, "tran_ppv_mm_s", 3)} mm/s | ${fmtRecordNum(record, "tran_freq_hz", 1)} Hz`, "tran_ppv_mm_s"],
        ["Vert", `${fmtRecordNum(record, "vert_ppv_mm_s", 3)} mm/s | ${fmtRecordNum(record, "vert_freq_hz", 1)} Hz`, "vert_ppv_mm_s"],
        ["Long", `${fmtRecordNum(record, "long_ppv_mm_s", 3)} mm/s | ${fmtRecordNum(record, "long_freq_hz", 1)} Hz`, "long_ppv_mm_s"],
      ],
    ];
    const exceeded = exceededFields(record);
    const blockW = 135;
    for (let blockIdx = 0; blockIdx < colPairs.length; blockIdx++) {
      const rows = colPairs[blockIdx];
      const bx = tableX + blockIdx * (blockW + 5);
      for (let i = 0; i < rows.length; i++) {
        const [label, value, field] = rows[i];
        const yy = tableY + (2 - i) * rowH;
        page.drawRectangle({
          x: bx, y: yy, width: labelW, height: rowH,
          color: rgbColor(COLORS.light_green, pdflib),
        });
        const isExceeded = field !== null && exceeded.has(field);
        drawText(page, label, bx + 5, yy + 3, 5.8, COLORS.text, true, fonts, pdflib);
        drawText(
          page, value, bx + labelW + 5, yy + 3, 5.8,
          isExceeded ? COLORS.status_verificar_text : COLORS.text,
          isExceeded, fonts, pdflib
        );
      }
    }
    const [label, color] = pointStatusText(record);
    const btnW = Number(reportLayout.status_badge_width ?? 112);
    const btnH = Number(reportLayout.status_badge_height ?? 20);
    const btnX = x + w - btnW - 12;
    const btnY = y + h - btnH - 1;
    let foreground = COLORS.status_ausente_text;
    if (label === "CONFORME ABNT") {
      foreground = COLORS.status_conforme_text;
    } else if (label === "VERIFICAR") {
      foreground = COLORS.status_verificar_text;
    }
    // Indicador técnico vetorial: base neutra e filete na cor do estado.
    page.drawRectangle({ x: btnX, y: btnY, width: btnW, height: btnH, color: rgbColor(COLORS.light_green, pdflib) });
    page.drawRectangle({ x: btnX, y: btnY, width: 2, height: btnH, color: rgbColor(foreground, pdflib) });
    const iconX = btnX + 10;
    const iconY = btnY + btnH / 2;
    const ink = rgbColor(foreground, pdflib);
    if (label === "CONFORME ABNT") {
      page.drawLine({ start: { x: iconX - 2.5, y: iconY }, end: { x: iconX - 0.7, y: iconY - 1.8 }, color: ink, thickness: 1 });
      page.drawLine({ start: { x: iconX - 0.7, y: iconY - 1.8 }, end: { x: iconX + 2.8, y: iconY + 2 }, color: ink, thickness: 1 });
    } else if (label === "VERIFICAR") {
      page.drawLine({ start: { x: iconX, y: iconY - 0.5 }, end: { x: iconX, y: iconY + 2.5 }, color: ink, thickness: 1 });
      page.drawCircle({ x: iconX, y: iconY - 2.2, size: 0.55, color: ink });
    } else {
      page.drawLine({ start: { x: iconX - 2.5, y: iconY }, end: { x: iconX + 2.5, y: iconY }, color: ink, thickness: 1 });
    }
    drawText(page, label, btnX + 18, btnY + (btnH - 6.6) / 2 + 1.2, 6.6, foreground, true, fonts, pdflib);

    // Motivo do status no próprio cartão, à esquerda do selo, na mesma linha do nome.
    const reason = pointReasonText(record);
    if (reason) {
      const nameText = sanitizeForWinAnsi(String(record.point_name || "PONTO MONITORADO").toUpperCase());
      const nameW = fonts.bold.widthOfTextAtSize(nameText, 8.3);
      const reasonRight = btnX - 8;
      const maxW = reasonRight - (x + 12 + nameW + 14);
      if (maxW > 40) {
        const reasonColor = label === "VERIFICAR" ? COLORS.status_verificar_text : COLORS.muted;
        const txt = fitText(reason, 6, maxW, fonts.regular);
        const txtW = fonts.regular.widthOfTextAtSize(txt, 6);
        drawText(page, txt, reasonRight - txtW, y + h - 12, 6, reasonColor, false, fonts, pdflib);
      }
    }
  };

  const drawFooter = (page, config, fonts, pdflib) => {
    const reportLayout = config.report_layout || {};
    const footerH = Number(reportLayout.footer_height ?? 30);
    const side = Number(reportLayout.footer_side_padding ?? 28);
    page.drawRectangle({ x: 0, y: 0, width: PAGE_W, height: footerH, color: rgbColor(COLORS.white, pdflib) });
    drawText(page, `Base normativa: ${config.project?.base_normativa || "ABNT NBR 9653:2018"}`, side, 10.5, 7.5, COLORS.muted, false, fonts, pdflib);

    // Assinatura original vetorial: dupla hélice sutil e o texto configurado.
    const label = String(config.project?.footer_badge || "DNA  •  ENAEX").replace(/\s*[•·]\s*/g, "  ");
    const labelWidth = fonts.bold.widthOfTextAtSize(sanitizeForWinAnsi(label), 8.5);
    const labelX = PAGE_W - side - labelWidth;
    const helixX = labelX - 21;
    const helixBottom = 6.5;
    const helixHeight = 17;
    const steps = 24;
    for (let i = 0; i < steps; i++) {
      const t0 = i / steps;
      const t1 = (i + 1) / steps;
      for (const [sign, color] of [[1, COLORS.red], [-1, COLORS.dark]]) {
        page.drawLine({
          start: { x: helixX + 5 + sign * 3.5 * Math.sin(t0 * Math.PI * 3), y: helixBottom + t0 * helixHeight },
          end: { x: helixX + 5 + sign * 3.5 * Math.sin(t1 * Math.PI * 3), y: helixBottom + t1 * helixHeight },
          color: rgbColor(color, pdflib), thickness: 0.9,
        });
      }
    }
    for (const t of [0.16, 0.5, 0.84]) {
      const dx = 3.5 * Math.sin(t * Math.PI * 3);
      page.drawLine({ start: { x: helixX + 5 - dx, y: helixBottom + t * helixHeight }, end: { x: helixX + 5 + dx, y: helixBottom + t * helixHeight }, color: rgbColor(COLORS.dark, pdflib), thickness: 0.45 });
    }
    drawText(page, label, labelX, 10.5, 8.5, COLORS.dark, true, fonts, pdflib);
  };

  const firstPageLayout = (config = {}) => {
    const reportLayout = config.report_layout || {};
    const cardGap = Number(reportLayout.point_card_gap ?? POINT_CARD_GAP);
    const lastCardY = Number(reportLayout.first_page_last_card_y ?? FIRST_PAGE_LAST_CARD_Y);
    const firstCardY = lastCardY + (FIRST_PAGE_CARD_SLOTS - 1) * (POINT_CARD_HEIGHT + cardGap);
    const pointsTitleY = firstCardY + POINT_CARD_HEIGHT + Number(reportLayout.points_title_gap ?? POINTS_TITLE_GAP);
    const chartY = pointsTitleY + Number(reportLayout.chart_to_points_gap ?? CHART_TO_POINTS_GAP);
    const chartH = Number(reportLayout.charts_top_limit ?? CHARTS_TOP_LIMIT) - chartY;
    if (chartH <= 0) throw new Error("Configuração inválida: altura dos gráficos deve ser positiva.");
    return {
      pointsTitleY, firstCardY,
      cardHeight: POINT_CARD_HEIGHT,
      cardGap,
      chartY, chartH,
      chartColumnGap: Number(reportLayout.chart_column_gap ?? 14),
      pageMargin: Number(reportLayout.page_margin ?? MARGIN),
    };
  };

  const fetchAssetBytes = async (url) => {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Falha ao carregar ${url}: ${res.status}`);
    return new Uint8Array(await res.arrayBuffer());
  };

  const buildPdfReport = async ({ records, summary, config, chartCanvases, logoUrl }) => {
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
    const [pressureBytes, vibrationBytes] = await Promise.all([
      window.SismoCharts.canvasToPngBytes(chartCanvases.pressure),
      window.SismoCharts.canvasToPngBytes(chartCanvases.vibration),
    ]);
    const pressureImg = await doc.embedPng(pressureBytes);
    const vibrationImg = await doc.embedPng(vibrationBytes);

    const layout = firstPageLayout(config);
    drawHeader(page, config, records, summary, { logo: logoImage }, fonts, pdflib);
    const margin = layout.pageMargin;
    drawText(page, config.report_text?.executive_title || "Resumo da Campanha Realizada", margin, 652, 16, COLORS.text, false, fonts, pdflib);
    drawScope(page, margin, 566, PAGE_W - 2 * margin, 72, config, records, summary, fonts, pdflib);
    drawConclusion(page, margin, 488, PAGE_W - 2 * margin, 72, records, summary, config, fonts, pdflib);

    const chartW = (PAGE_W - 2 * margin - layout.chartColumnGap) / 2;
    drawChartCard(page, margin, layout.chartY, chartW, layout.chartH, config.report_text?.pressure_chart_title || "Pressão Sonora x Distância", pressureImg, config, fonts, pdflib);
    drawChartCard(page, margin + chartW + layout.chartColumnGap, layout.chartY, chartW, layout.chartH, config.report_text?.vibration_chart_title || "PPV x Limite ABNT", vibrationImg, config, fonts, pdflib);

    drawText(page, config.report_text?.points_title || "Pontos Monitorados", margin, layout.pointsTitleY, 16, COLORS.text, false, fonts, pdflib);
    let y = layout.firstCardY;
    const cardH = layout.cardHeight;
    for (const r of records.slice(0, FIRST_PAGE_CARD_SLOTS)) {
      drawPointCard(page, margin, y, PAGE_W - 2 * margin, cardH, r, config, fonts, pdflib);
      y -= cardH + layout.cardGap;
    }
    if (records.length > FIRST_PAGE_CARD_SLOTS) {
      const lastCardY = layout.firstCardY - (FIRST_PAGE_CARD_SLOTS - 1) * (cardH + layout.cardGap);
      drawText(page, `+ ${records.length - FIRST_PAGE_CARD_SLOTS} ponto(s) adicionais nas páginas seguintes.`, margin + 10, lastCardY - 10, 7, COLORS.muted, false, fonts, pdflib);
    }
    drawFooter(page, config, fonts, pdflib);

    // Páginas extras.
    if (records.length > FIRST_PAGE_CARD_SLOTS) {
      const remaining = records.slice(FIRST_PAGE_CARD_SLOTS);
      for (let idx = 0; idx < remaining.length; idx += 8) {
        const batch = remaining.slice(idx, idx + 8);
        const extra = doc.addPage([PAGE_W, PAGE_H]);
        drawText(extra, config.report_text?.continued_points_title || "Pontos Monitorados - Continuação", margin, PAGE_H - 55, 16, COLORS.text, false, fonts, pdflib);
        let yy = PAGE_H - 120;
        for (const r of batch) {
          drawPointCard(extra, margin, yy, PAGE_W - 2 * margin, cardH, r, config, fonts, pdflib);
          yy -= cardH + 12;
        }
        drawFooter(extra, config, fonts, pdflib);
      }
    }

    return await doc.save();
  };

  window.SismoReport = { buildPdfReport, PAGE_W, PAGE_H };
})();
