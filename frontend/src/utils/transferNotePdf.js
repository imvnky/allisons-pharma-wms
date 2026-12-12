/**
 * Pure-JS A4 Portrait Transfer Note PDF Generator (PDF 1.4 with WinAnsi Portuguese Encoding).
 * Matches the official physical Transfer Note format with zero external dependencies.
 * Strictly renders in Portuguese when language === 'pt'.
 */

function toWinAnsiBytes(str) {
  const s = String(str ?? "");
  const out = [];
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    if (code === 0x2013) { out.push(0x96); continue; } // en dash
    if (code === 0x2014) { out.push(0x97); continue; } // em dash
    if (code === 0x2022) { out.push(0x95); continue; } // bullet
    if (code <= 0xff) {
      out.push(code);
    } else {
      out.push(0x3f); // '?'
    }
  }
  return out;
}

function pdfStr(str) {
  const bytes = toWinAnsiBytes(str);
  let out = "(";
  for (const b of bytes) {
    if (b === 0x28 || b === 0x29 || b === 0x5c) {
      out += "\\" + String.fromCharCode(b);
    } else if (b < 0x20 || b > 0x7e) {
      out += "\\" + b.toString(8).padStart(3, "0");
    } else {
      out += String.fromCharCode(b);
    }
  }
  out += ")";
  return out;
}

function formatDateDisplay(isoDate) {
  if (!isoDate) return "";
  const parts = String(isoDate).slice(0, 10).split("-");
  if (parts.length === 3) return `${parts[2]}/${parts[1]}/${parts[0]}`;
  return isoDate;
}

function splitNoteNumberAndYear(trfNumber, trfDate) {
  const s = String(trfNumber || "01/26");
  if (s.includes("/")) {
    const [num, yr] = s.split("/");
    const fullYr = yr && yr.length === 2 ? `20${yr}` : yr;
    return { noteNo: num, year: fullYr || String(trfDate || "2026").slice(0, 4) };
  }
  return { noteNo: s, year: String(trfDate || "2026").slice(0, 4) };
}

export function generateTransferNotePdfBytes(transfer, destinationBranchName, language = "en") {
  const isPt = language === "pt";
  const pageWidth = 595.28; // A4 Portrait points
  const pageHeight = 841.89;
  const margin = 34;
  const contentWidth = pageWidth - margin * 2;

  const labels = isPt
    ? {
        company: "AMALDINA COMÉRCIO GERAL, LDA",
        addr1: "Rua Direita de Cacuaco, Km 9, Bairro Mulemba",
        addr2: "Contribuinte Nº 5417088921 • Luanda, Angola",
        dateLabel: "Data",
        trNoteLabel: "Nota Transf.",
        lotLabel: "Lote",
        driverLabel: "Motorista",
        plateLabel: "Matrícula",
        bannerPrefix: "NOTA DE TRANSFERÊNCIA PARA AMALDINA COMÉRCIO GERAL, LDA -",
        sNo: "S no",
        productCol: "Nome de Produtos",
        packingCol: "Quanti da caixa",
        cartonsCol: "Caixas",
        unitsCol: "Unidades",
        subTotal: "Sub Total",
        giftsHeader: "Artigos para substituição / Artigos Promocionais",
        totalBoxes: "Total das CAIXAS",
        sigDelivered: "Entreguei",
        sigDriver: "Assinatura",
        sigReceived: "Recebi",
        signLine: "Ass.: ____________________",
        dateLine: "Data: ____/____/20____",
        stampBox1: "CARIMBO (SAÍDA)",
        stampBox2: "CARIMBO (CONFERÊNCIA)",
        stampBox3: "CARIMBO (RECEÇÃO)",
        statusLabel: "Estado",
        statusValue: transfer.status === "APPROVED" ? "APROVADO" : "EM TRÂNSITO",
      }
    : {
        company: "AMALDINA COMÉRCIO GERAL, LDA",
        addr1: "Rua Direita de Cacuaco, Km 9, Bairro Mulemba",
        addr2: "Tax ID (NIF): 5417088921 • Luanda, Angola",
        dateLabel: "Date",
        trNoteLabel: "Tr. Note",
        lotLabel: "Lot Size",
        driverLabel: "Driver",
        plateLabel: "Vehicle Plate",
        bannerPrefix: "TRANSFER NOTE FOR AMALDINA COMÉRCIO GERAL, LDA -",
        sNo: "S.No",
        productCol: "Name of Products",
        packingCol: "Units/Carton",
        cartonsCol: "Cartons",
        unitsCol: "Units",
        subTotal: "Sub Total",
        giftsHeader: "Gift & Promotional / Substitution Articles",
        totalBoxes: "Total Cartons",
        sigDelivered: "Handed Over By",
        sigDriver: "Authorized Signature",
        sigReceived: "Received By",
        signLine: "Sign: ____________________",
        dateLine: "Date: ____/____/20____",
        stampBox1: "DISPATCH STAMP",
        stampBox2: "VERIFICATION STAMP",
        stampBox3: "RECEIVING STAMP",
        statusLabel: "Status",
        statusValue: transfer.status === "APPROVED" ? "APPROVED" : "IN TRANSIT",
      };

  const { noteNo, year } = splitNoteNumberAndYear(transfer.transfer_number, transfer.transfer_date);
  const medicines = transfer.items || [];
  const gifts = transfer.gift_items || [];
  const medCartons = medicines.reduce((s, it) => s + (Number(it.cartons_dispatched) || 0), 0);
  const giftCartons = gifts.reduce((s, it) => s + (Number(it.cartons_dispatched) || 0), 0);
  const grandTotalCartons = medCartons + giftCartons;
  const totalUnits = medicines.reduce((s, it) => s + (Number(it.dispatched_qty) || 0), 0);

  // Build page streams
  const pages = [];
  let cmds = [];

  const drawRect = (x, yBottom, w, h, fillRgb = null, strokeRgb = [0.2, 0.25, 0.35], lineW = 0.8) => {
    cmds.push("q");
    if (fillRgb) {
      cmds.push(`${fillRgb[0]} ${fillRgb[1]} ${fillRgb[2]} rg`);
    }
    cmds.push(`${strokeRgb[0]} ${strokeRgb[1]} ${strokeRgb[2]} RG ${lineW} w`);
    cmds.push(`${x.toFixed(2)} ${yBottom.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re ${fillRgb ? "B" : "S"}`);
    cmds.push("Q");
  };

  const drawText = (text, x, y, font = "F1", size = 9, rgb = [0.06, 0.09, 0.16]) => {
    cmds.push("BT");
    cmds.push(`/${font} ${size} Tf`);
    cmds.push(`${rgb[0]} ${rgb[1]} ${rgb[2]} rg`);
    cmds.push(`${x.toFixed(2)} ${y.toFixed(2)} Td`);
    cmds.push(`${pdfStr(text)} Tj`);
    cmds.push("ET");
  };

  const drawTextRight = (text, rightX, y, font = "F1", size = 9, rgb = [0.06, 0.09, 0.16]) => {
    const approxWidth = String(text ?? "").length * size * 0.5;
    drawText(text, rightX - approxWidth, y, font, size, rgb);
  };

  const drawHeader = () => {
    let yTop = pageHeight - margin;
    const headerH = 82;
    const leftW = contentWidth * 0.62;
    const rightW = contentWidth - leftW;

    // Outer Header Boxes matching reference image
    drawRect(margin, yTop - headerH, leftW, headerH, null, [0.15, 0.15, 0.15], 1.1);
    drawRect(margin + leftW, yTop - headerH, rightW, headerH, null, [0.15, 0.15, 0.15], 1.1);

    drawText(labels.company, margin + 8, yTop - 20, "F2", 13.5, [0.72, 0.12, 0.12]);
    drawText(labels.addr1, margin + 8, yTop - 38, "F1", 8.5);
    drawText(labels.addr2, margin + 8, yTop - 52, "F1", 8.5);
    drawText(`${labels.driverLabel}: ${transfer.driver_name || "-"}   |   ${labels.plateLabel}: ${transfer.vehicle_plate || "-"}`, margin + 8, yTop - 68, "F1", 8);

    // Right Box rows (Date / Tr. Note / Lot)
    const rx = margin + leftW;
    drawRect(rx, yTop - 22, rightW, 22, [0.95, 0.96, 0.98], [0.15, 0.15, 0.15], 0.8);
    drawText(`${labels.dateLabel}:`, rx + 8, yTop - 15, "F2", 8.5);
    drawText(formatDateDisplay(transfer.transfer_date), rx + 75, yTop - 15, "F2", 9);

    drawRect(rx, yTop - 44, rightW, 22, null, [0.15, 0.15, 0.15], 0.8);
    drawText(`${labels.trNoteLabel}:`, rx + 8, yTop - 37, "F2", 8.5, [0.55, 0.1, 0.1]);
    drawText(`${noteNo}   /   ${year}`, rx + 75, yTop - 37, "F2", 10);

    drawRect(rx, yTop - 64, rightW, 20, null, [0.15, 0.15, 0.15], 0.8);
    drawText(`${labels.lotLabel}:`, rx + 8, yTop - 57, "F2", 8);
    drawText(String(transfer.lot_size || "-").slice(0, 26), rx + 75, yTop - 57, "F1", 8);

    drawText(`${labels.statusLabel}: ${labels.statusValue}`, rx + 8, yTop - 76, "F2", 7.5, [0.2, 0.3, 0.6]);

    // Destination Banner
    const bannerY = yTop - headerH - 22;
    drawRect(margin, bannerY, contentWidth, 20, [0.93, 0.95, 0.99], [0.1, 0.15, 0.3], 1.1);
    const bannerText = `${labels.bannerPrefix} ${destinationBranchName}`.slice(0, 78);
    drawText(bannerText, margin + 10, bannerY + 6, "F2", 9.5, [0.12, 0.16, 0.4]);

    return bannerY - 6;
  };

  // Column layout matching Image 2: S no | Nome de Produtos | Quanti da caixa | caixas | Units
  const colWidths = [36, 255, 80, 68, contentWidth - 439];
  const rowH = 19;

  const drawTableHeader = (y) => {
    let cx = margin;
    const cols = [labels.sNo, labels.productCol, labels.packingCol, labels.cartonsCol, labels.unitsCol];
    cols.forEach((title, idx) => {
      drawRect(cx, y - rowH, colWidths[idx], rowH, [0.91, 0.93, 0.96], [0.2, 0.25, 0.35], 0.8);
      drawText(title, cx + 5, y - 13, "F2", 8.5);
      cx += colWidths[idx];
    });
    return y - rowH;
  };

  let curY = drawHeader();
  curY = drawTableHeader(curY);

  const ensureSpace = (needed = 30) => {
    if (curY - needed < margin + 88) {
      pages.push(cmds.join("\n"));
      cmds = [];
      curY = drawHeader();
      curY = drawTableHeader(curY);
    }
  };

  // Render Medicine rows
  medicines.forEach((it, idx) => {
    ensureSpace(rowH);
    let cx = margin;
    const vals = [
      String(idx + 1),
      String(it.product_name || "").slice(0, 44),
      String(it.carton_packing || 1),
      String(it.cartons_dispatched || 0),
      String((Number(it.dispatched_qty) || 0).toLocaleString("en-US")),
    ];
    vals.forEach((v, cIdx) => {
      drawRect(cx, curY - rowH, colWidths[cIdx], rowH, null, [0.35, 0.4, 0.48], 0.6);
      if (cIdx >= 2) {
        drawTextRight(v, cx + colWidths[cIdx] - 6, curY - 13, cIdx === 4 ? "F2" : "F1", 8.5);
      } else {
        drawText(v, cx + 6, curY - 13, cIdx === 1 ? "F2" : "F1", 8.5);
      }
      cx += colWidths[cIdx];
    });
    curY -= rowH;
  });

  // Sub Total Row (Medicines)
  ensureSpace(rowH);
  const labelW = colWidths[0] + colWidths[1] + colWidths[2];
  drawRect(margin, curY - rowH, labelW, rowH, [0.95, 0.96, 0.98], [0.2, 0.25, 0.35], 0.8);
  drawTextRight(labels.subTotal, margin + labelW - 10, curY - 13, "F2", 9, [0.55, 0.1, 0.2]);
  drawRect(margin + labelW, curY - rowH, colWidths[3], rowH, [0.95, 0.96, 0.98], [0.2, 0.25, 0.35], 0.8);
  drawTextRight(String(medCartons), margin + labelW + colWidths[3] - 6, curY - 13, "F2", 9);
  drawRect(margin + labelW + colWidths[3], curY - rowH, colWidths[4], rowH, [0.95, 0.96, 0.98], [0.2, 0.25, 0.35], 0.8);
  drawTextRight(String(totalUnits.toLocaleString("en-US")), margin + contentWidth - 6, curY - 13, "F2", 9);
  curY -= rowH;

  // Gift / Substitution Articles Section (Artigos para substituição)
  if (gifts.length > 0) {
    ensureSpace(rowH * 2);
    drawRect(margin, curY - rowH, contentWidth, rowH, [0.93, 0.94, 0.97], [0.2, 0.25, 0.35], 0.8);
    drawText(labels.giftsHeader, margin + 8, curY - 13, "F2", 8.5);
    curY -= rowH;

    gifts.forEach((g, idx) => {
      ensureSpace(rowH);
      let cx = margin;
      const gVals = [
        String(idx + 1),
        String(g.custom_item_name || g.product_name || "").slice(0, 44),
        "",
        String(g.cartons_dispatched || 0),
        "",
      ];
      gVals.forEach((v, cIdx) => {
        drawRect(cx, curY - rowH, colWidths[cIdx], rowH, null, [0.35, 0.4, 0.48], 0.6);
        if (v) {
          if (cIdx === 3) drawTextRight(v, cx + colWidths[cIdx] - 6, curY - 13, "F2", 8.5);
          else drawText(v, cx + 6, curY - 13, cIdx === 1 ? "F2" : "F1", 8.5);
        }
        cx += colWidths[cIdx];
      });
      curY -= rowH;
    });
  }

  // Grand Total Cartons Row (Total das CAIXAS)
  ensureSpace(rowH + 10);
  drawRect(margin, curY - rowH - 2, labelW, rowH + 2, [0.91, 0.93, 0.96], [0.15, 0.15, 0.15], 1.0);
  drawText(`${labels.totalBoxes} ----------------->>>>>>>>`, margin + 10, curY - 14, "F2", 9, [0.55, 0.1, 0.2]);
  drawRect(margin + labelW, curY - rowH - 2, colWidths[3], rowH + 2, [0.91, 0.93, 0.96], [0.15, 0.15, 0.15], 1.0);
  drawTextRight(String(grandTotalCartons), margin + labelW + colWidths[3] - 6, curY - 14, "F2", 10);
  drawRect(margin + labelW + colWidths[3], curY - rowH - 2, colWidths[4], rowH + 2, [0.91, 0.93, 0.96], [0.15, 0.15, 0.15], 1.0);
  curY -= rowH + 2;

  // Signature & Stamp Footer on final page (3 columns: Entreguei / Assinatura / Recebi)
  const footerHeight = 96;
  if (curY - (footerHeight + 12) < margin) {
    pages.push(cmds.join("\n"));
    cmds = [];
    curY = drawHeader();
  }
  const sigY = Math.max(margin + 12, curY - footerHeight - 8);
  const gap = 8;
  const boxW = (contentWidth - gap * 2) / 3;
  const sigColumns = [
    { title: labels.sigDelivered, stamp: labels.stampBox1 },
    { title: labels.sigDriver, stamp: labels.stampBox2 },
    { title: labels.sigReceived, stamp: labels.stampBox3 },
  ];
  sigColumns.forEach((col, i) => {
    const bx = margin + i * (boxW + gap);
    drawRect(bx, sigY, boxW, footerHeight, null, [0.22, 0.28, 0.4], 0.8);
    drawText(col.title, bx + 8, sigY + footerHeight - 14, "F2", 9.5, [0.08, 0.12, 0.25]);
    drawText(labels.signLine, bx + 8, sigY + footerHeight - 34, "F1", 8);
    drawText(labels.dateLine, bx + 8, sigY + footerHeight - 48, "F1", 8);
    drawRect(bx + 8, sigY + 6, boxW - 16, 30, [0.97, 0.98, 0.99], [0.5, 0.55, 0.65], 0.5);
    drawText(col.stamp, bx + 14, sigY + 18, "F2", 7.2, [0.4, 0.45, 0.55]);
  });

  pages.push(cmds.join("\n"));

  // Assemble PDF 1.4 Objects
  const objects = [];
  const addObj = (body) => {
    objects.push(body);
    return objects.length;
  };

  const fontF1Id = addObj("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  const fontF2Id = addObj("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");

  const pageIds = [];
  const pagesObjIdPlaceholder = objects.length + 1;
  addObj(""); // placeholder for /Pages

  for (const streamContent of pages) {
    const streamId = addObj(`<< /Length ${streamContent.length} >>\nstream\n${streamContent}\nendstream`);
    const pageId = addObj(
      `<< /Type /Page /Parent ${pagesObjIdPlaceholder} 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Resources << /Font << /F1 ${fontF1Id} 0 R /F2 ${fontF2Id} 0 R >> >> /Contents ${streamId} 0 R >>`
    );
    pageIds.push(pageId);
  }

  objects[pagesObjIdPlaceholder - 1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageIds.length} >>`;
  const catalogId = addObj(`<< /Type /Catalog /Pages ${pagesObjIdPlaceholder} 0 R >>`);

  // Build final byte array with exact xref offsets
  const encoder = new TextEncoder();
  const chunks = [];
  const offsets = [];
  let cursor = 0;

  const pushBytes = (bytes) => {
    chunks.push(bytes);
    cursor += bytes.length;
  };

  pushBytes(encoder.encode("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n"));

  objects.forEach((body, idx) => {
    offsets.push(cursor);
    pushBytes(encoder.encode(`${idx + 1} 0 obj\n${body}\nendobj\n`));
  });

  const xrefPos = cursor;
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) {
    xref += `${String(off).padStart(10, "0")} 00000 n \n`;
  }
  xref += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefPos}\n%%EOF`;
  pushBytes(encoder.encode(xref));

  const pdfBytes = new Uint8Array(cursor);
  let pos = 0;
  for (const c of chunks) {
    pdfBytes.set(c, pos);
    pos += c.length;
  }
  return pdfBytes;
}

export function downloadTransferNotePdf(transfer, destinationBranchName, language = "en") {
  const bytes = generateTransferNotePdfBytes(transfer, destinationBranchName, language);
  const blob = new Blob([bytes], { type: "application/pdf" });
  const safeNum = String(transfer.transfer_number || "TR").replace(/[\\/:*?"<>|]/g, "-");
  const prefix = language === "pt" ? "Nota_de_Transferencia" : "Transfer_Note";
  const filename = `${prefix}_${safeNum}_${transfer.transfer_date || "doc"}.pdf`;
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.setAttribute("href", url);
  link.setAttribute("download", filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
