// Port fiel de src/whatsapp.py — texto da nota para WhatsApp.
(() => {
  const fmtNum = (value, digits = 3, qualifier = null) => {
    if (value === null || value === undefined) return "N/D";
    const text = Number(value).toFixed(digits).replace(".", ",");
    return ["<", ">"].includes(qualifier) ? `${qualifier}${text}` : text;
  };

  const fmtRecordNum = (record, field, digits = 3) =>
    fmtNum(record?.[field], digits, record?.numeric_qualifiers?.[field]);

  const fmtDate = (value) => {
    if (!value) return "N/D";
    const parts = String(value).split("-");
    if (parts.length === 3) return `${parts[2]}/${parts[1]}/${parts[0]}`;
    return String(value);
  };

  const fmtLimit = (value) => {
    if (value === null || value === undefined) return "N/D";
    return String(value).replace(".", ",");
  };

  const buildWhatsappNote = (records, summary, config) => {
    const limits = config.limits || {};
    const vibLimit = limits.vibration_status_mm_s ?? 0.8;
    const eventDate = fmtDate(summary.event_date);
    const client =
      summary.client || config.project?.client_default || "N/D";
    const baseNormativa =
      config.project?.base_normativa || "NBR 9653:2018";

    const overLimitPoints = records
      .filter((r) => r.evaluation?.vibration_status_ok === false)
      .map((r) => r.point_name || "N/D");
    const belowLimit = summary.all_below_configured_vibration_limit;

    // Índice executivo: informativo, separado da conformidade normativa.
    let vibrationStatus;
    if (belowLimit === false) {
      vibrationStatus = `⚠️ Índices de vibração: acima de ${fmtLimit(
        vibLimit
      )} mm/s. Pontos: ${
        overLimitPoints.length ? overLimitPoints.join(", ") : "N/D"
      }.`;
    } else if (belowLimit === true) {
      vibrationStatus = `✅ Índices de vibração: abaixo de ${fmtLimit(
        vibLimit
      )} mm/s.`;
    } else {
      vibrationStatus = "⚠️ Índices de vibração: dados insuficientes para avaliação.";
    }

    // Status normativo: derivado dos critérios da NBR 9653, nunca do índice executivo.
    const allConforme = summary.all_conforme_abnt;
    const exceedancePoints = summary.nbr_exceedance_points || [];
    const missingPoints = summary.missing_evaluation_points || [];
    const statusLines = [];
    if (allConforme === false) {
      statusLines.push(
        `⚠️ *STATUS:* Verificar pontos acima dos limites da *${baseNormativa}*:`
      );
      for (const entry of exceedancePoints) {
        const details = (entry.exceedances || [])
          .map((item) => window.SismoCompliance.formatExceedance(item))
          .join("; ");
        statusLines.push(`   • ${entry.point_name || "N/D"}: ${details}`);
      }
      if (missingPoints.length) {
        statusLines.push(`   • Dado ausente para avaliação: ${missingPoints.join(", ")}`);
      }
    } else if (allConforme === true && !missingPoints.length) {
      statusLines.push(
        `✅ *STATUS:* Todos os parâmetros estão em conformidade com a *${baseNormativa}*.`
      );
    } else {
      statusLines.push(`⚠️ *STATUS:* Verificar dados ausentes para a *${baseNormativa}*.`);
      if (missingPoints.length) {
        statusLines.push(`   • Dado ausente para avaliação: ${missingPoints.join(", ")}`);
      }
    }

    const pointLines = [];
    for (const r of records) {
      pointLines.push(
        ` *${r.point_name || "N/D"}*`,
        `   • PVS: ${fmtRecordNum(r, "pvs_mm_s", 3)} mm/s`,
        `   • PSPL: ${fmtRecordNum(r, "pspl_db", 1)} dB(L)`,
        `   • PPV: Tran ${fmtRecordNum(r, "tran_ppv_mm_s", 3)} | Vert ${fmtRecordNum(r, "vert_ppv_mm_s", 3)} | Long ${fmtRecordNum(r, "long_ppv_mm_s", 3)} mm/s`,
        ""
      );
    }
    if (pointLines.length) pointLines.pop();

    const lines = [
      "*MONITORAMENTO SISMOGRÁFICO - ENAEX*",
      "---",
      ` *Cliente:* ${client}`,
      ` *Data:* ${eventDate}`,
      "",
      "Prezados,",
      "Seguem os níveis de vibração e pressão acústica registrados no evento. Os detalhes técnicos completos podem ser consultados no relatório (imagem) em anexo.",
      vibrationStatus,
      "",
      ...pointLines,
      "",
      "---",
      ...statusLines,
      "",
      "_Consulte a imagem anexa para mais detalhes._",
      "",
      "Atenciosamente,",
      "*Enaex*",
    ];
    // CRLF mantém a nota baixada no navegador byte-a-byte compatível com o
    // artefato operacional gerado no Windows pelo pipeline Python.
    return lines.join("\r\n");
  };

  window.SismoWhatsapp = { buildWhatsappNote, fmtNum, fmtDate };
})();
