/**
 * Utilities for exporting structured table rows and rich styled blocks to CSV and genuine OpenXML Excel (.xlsx).
 * buildXlsxBytes constructs a valid OOXML Workbook (.xlsx) ZIP archive using STORE compression
 * (no external dependencies required), supporting multiple worksheets, auto-sized columns,
 * custom cell styles (colors, bold fonts, grid borders, alignment), numbers, and UTF-8 XML escaping.
 */

export function exportToCsv(filename, headers, rows) {
  if (!rows || !rows.length) return;
  const csvContent = [
    headers.map((h) => `"${String(h).replace(/"/g, '""')}"`).join(","),
    ...rows.map((row) =>
      row
        .map((cell) => {
          const val = cell === null || cell === undefined ? "" : String(cell);
          return `"${val.replace(/"/g, '""')}"`;
        })
        .join(",")
    ),
  ].join("\n");

  const blob = new Blob(["\ufeff" + csvContent], {
    type: "text/csv;charset=utf-8;",
  });
  triggerBlobDownload(blob, filename);
}

function triggerBlobDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.setAttribute("download", filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function escapeXml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;")
    // Strip illegal XML 1.0 control characters
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, "");
}

function colIndexToLetter(index) {
  let col = "";
  let n = index + 1;
  while (n > 0) {
    const rem = (n - 1) % 26;
    col = String.fromCharCode(65 + rem) + col;
    n = Math.floor((n - 1) / 26);
  }
  return col;
}

function sanitizeSheetName(name, fallbackIdx) {
  const cleaned = String(name || `Sheet${fallbackIdx + 1}`)
    .replace(/[\\/*?:[\]]/g, " ")
    .trim()
    .slice(0, 31);
  return cleaned || `Sheet${fallbackIdx + 1}`;
}

function renderXmlCell(val, rIdx, cIdx, styleId) {
  const ref = `${colIndexToLetter(cIdx)}${rIdx + 1}`;
  if (typeof val === "number" && Number.isFinite(val)) {
    return `<c r="${ref}" s="${styleId}"><v>${val}</v></c>`;
  }
  const str = val === null || val === undefined ? "" : String(val);
  return `<c r="${ref}" t="inlineStr" s="${styleId}"><is><t xml:space="preserve">${escapeXml(
    str
  )}</t></is></c>`;
}

function buildWorksheetXml(sheet) {
  // Rich styled worksheet mode (e.g. Consolidated Arrivals block layout)
  if (Array.isArray(sheet.richRows)) {
    const richRows = sheet.richRows;
    const maxCols = richRows.reduce((m, r) => Math.max(m, (r.cells || []).length), 1);
    const colWidths = Array.from({ length: maxCols }, (_, i) =>
      sheet.colWidths && sheet.colWidths[i] ? sheet.colWidths[i] : 14
    );

    if (!sheet.colWidths) {
      richRows.forEach((r) => {
        (r.cells || []).forEach((c, idx) => {
          const val = c && typeof c === "object" && "v" in c ? c.v : c;
          const len = String(val ?? "").length + 3;
          if (len > colWidths[idx]) colWidths[idx] = Math.min(len, 42);
        });
      });
    }

    const colsXml = colWidths
      .map(
        (w, idx) =>
          `<col min="${idx + 1}" max="${idx + 1}" width="${w}" customWidth="1"/>`
      )
      .join("");

    const rowsXml = richRows.map((rowObj, rIdx) => {
      const cells = rowObj.cells || [];
      const htAttr = rowObj.height ? ` ht="${rowObj.height}" customHeight="1"` : "";
      const cellsXml = cells
        .map((cell, cIdx) => {
          if (cell && typeof cell === "object" && "v" in cell) {
            return renderXmlCell(cell.v, rIdx, cIdx, cell.s ?? 0);
          }
          return renderXmlCell(cell, rIdx, cIdx, 0);
        })
        .join("");
      return `<row r="${rIdx + 1}"${htAttr}>${cellsXml}</row>`;
    });

    const lastCol = colIndexToLetter(Math.max(0, maxCols - 1));
    const lastRow = Math.max(1, richRows.length);

    return (
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
      `<dimension ref="A1:${lastCol}${lastRow}"/>` +
      (sheet.freezeRow && sheet.freezeRow > 0
        ? `<sheetViews><sheetView workbookViewId="0"><pane ySplit="${sheet.freezeRow}" topLeftCell="A${
            sheet.freezeRow + 1
          }" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`
        : `<sheetViews><sheetView workbookViewId="0"/></sheetViews>`) +
      `<sheetFormatPr defaultRowHeight="18"/>` +
      `<cols>${colsXml}</cols>` +
      `<sheetData>${rowsXml.join("")}</sheetData>` +
      (Array.isArray(sheet.merges) && sheet.merges.length > 0
        ? `<mergeCells count="${sheet.merges.length}">${sheet.merges
            .map((m) => `<mergeCell ref="${escapeXml(m)}"/>`)
            .join("")}</mergeCells>`
        : "") +
      `</worksheet>`
    );
  }

  // Standard flat tabular worksheet mode
  const headers = sheet.headers || [];
  const rows = sheet.rows || [];
  const colWidths = headers.map((h) => Math.max(12, String(h ?? "").length + 4));
  rows.forEach((row) => {
    row.forEach((cell, idx) => {
      const len = String(cell ?? "").length + 3;
      if (idx < colWidths.length && len > colWidths[idx]) {
        colWidths[idx] = Math.min(len, 48);
      }
    });
  });

  const colsXml = colWidths
    .map(
      (w, idx) =>
        `<col min="${idx + 1}" max="${idx + 1}" width="${w}" customWidth="1"/>`
    )
    .join("");

  const rowsXml = [];
  if (headers.length) {
    const headerCells = headers
      .map((h, cIdx) => renderXmlCell(h, 0, cIdx, 1))
      .join("");
    rowsXml.push(`<row r="1" ht="22" customHeight="1">${headerCells}</row>`);
  }

  const startRowIdx = headers.length ? 1 : 0;
  rows.forEach((row, rOffset) => {
    const rIdx = startRowIdx + rOffset;
    const rowCells = row
      .map((cell, cIdx) => renderXmlCell(cell, rIdx, cIdx, 0))
      .join("");
    rowsXml.push(`<row r="${rIdx + 1}">${rowCells}</row>`);
  });

  const lastCol = colIndexToLetter(Math.max(0, (headers.length || 1) - 1));
  const lastRow = Math.max(1, startRowIdx + rows.length);

  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `<dimension ref="A1:${lastCol}${lastRow}"/>` +
    `<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>` +
    `<sheetFormatPr defaultRowHeight="18"/>` +
    `<cols>${colsXml}</cols>` +
    `<sheetData>${rowsXml.join("")}</sheetData>` +
    `</worksheet>`
  );
}

// Precomputed IEEE 802.3 CRC32 table for ZIP generation
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function createZipBytes(files) {
  const encoder = new TextEncoder();
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  const now = new Date();
  const dosTime =
    ((now.getHours() & 0x1f) << 11) |
    ((now.getMinutes() & 0x3f) << 5) |
    ((now.getSeconds() >> 1) & 0x1f);
  const dosDate =
    (((Math.max(1980, now.getFullYear()) - 1980) & 0x7f) << 9) |
    (((now.getMonth() + 1) & 0x0f) << 5) |
    (now.getDate() & 0x1f);

  files.forEach(({ path, content }) => {
    const nameBytes = encoder.encode(path);
    const dataBytes =
      content instanceof Uint8Array ? content : encoder.encode(content);
    const crc = crc32(dataBytes);
    const size = dataBytes.length;

    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, 0, true);
    lv.setUint16(10, dosTime, true);
    lv.setUint16(12, dosDate, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    localHeader.set(nameBytes, 30);

    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, dosTime, true);
    cv.setUint16(14, dosDate, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    centralHeader.set(nameBytes, 46);

    localParts.push(localHeader, dataBytes);
    centralParts.push(centralHeader);
    offset += localHeader.length + dataBytes.length;
  });

  const centralSize = centralParts.reduce((s, p) => s + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const totalSize = offset + centralSize + eocd.length;
  const out = new Uint8Array(totalSize);
  let pos = 0;
  localParts.forEach((p) => {
    out.set(p, pos);
    pos += p.length;
  });
  centralParts.forEach((p) => {
    out.set(p, pos);
    pos += p.length;
  });
  out.set(eocd, pos);
  return out;
}

/**
 * Shared style indices for richRows worksheets:
 *  0: Plain
 *  1: Dark Slate Bold Header (white text)
 *  2: Arrival Banner ID Badge (Sky-blue bold centered, thin border)
 *  3: Arrival Banner Text (Light gray bold left, thin border)
 *  4: Arrival Banner Yellow Highlight (Yellow bg, red bold left, thin border)
 *  5: Green Section Column Header (Leaf green #92D050, black bold centered, thin border)
 *  6: Grid Cell Left (thin border)
 *  7: Grid Cell Center (thin border)
 *  8: Grid Cell Right (thin border)
 *  9: Grid Cell Bold Left (thin border)
 * 10: Grid Cell Red Bold Center (NIL / Shortage alert, thin border)
 * 11: Block Total Label (Light slate #F1F5F9 bold right, thin border)
 * 12: Block Total Blue Bold Right (thin border)
 * 13: Block Total Green Bold Right (thin border)
 * 14: Block Total Red Bold Center (thin border)
 * 15: Grand Summary Row (Indigo tint #E0E7FF bold dark, thin border)
 * 16: BL / AWB Banner Cell (Soft tint #F8FAFC bold center, thin border)
 */
export const XLSX_STYLE = {
  PLAIN: 0,
  DARK_HEADER: 1,
  BANNER_ID: 2,
  BANNER_INFO: 3,
  BANNER_HIGHLIGHT: 4,
  GREEN_HEADER: 5,
  CELL_LEFT: 6,
  CELL_CENTER: 7,
  CELL_RIGHT: 8,
  CELL_BOLD_LEFT: 9,
  CELL_RED_CENTER: 10,
  TOTAL_LABEL: 11,
  TOTAL_BLUE: 12,
  TOTAL_GREEN: 13,
  TOTAL_RED_CENTER: 14,
  GRAND_SUMMARY: 15,
  BL_SUBHEADER: 16,
  SLATE_HEADER: 17,
  TOTAL_PLAIN_RIGHT: 18,
  BANNER_CENTER_BOLD: 19,
  CELL_LEFT_WRAP: 20,
};

function buildStylesXml() {
  // Fonts: 0=Normal, 1=WhiteBold, 2=BlackBold, 3=RedBold, 4=BlueBold, 5=GreenBold, 6=IndigoBold
  const fontsXml =
    `<fonts count="7">` +
    `<font><sz val="10"/><color rgb="FF0F172A"/><name val="Calibri"/></font>` +
    `<font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>` +
    `<font><b/><sz val="10"/><color rgb="FF0F172A"/><name val="Calibri"/></font>` +
    `<font><b/><sz val="10"/><color rgb="FFDC2626"/><name val="Calibri"/></font>` +
    `<font><b/><sz val="10"/><color rgb="FF1D4ED8"/><name val="Calibri"/></font>` +
    `<font><b/><sz val="10"/><color rgb="FF047857"/><name val="Calibri"/></font>` +
    `<font><b/><sz val="10"/><color rgb="FF1E1B4B"/><name val="Calibri"/></font>` +
    `</fonts>`;

  // Fills: 0=none, 1=gray125, 2=SlateDark, 3=SkyBlue, 4=LightSlate, 5=Yellow, 6=LeafGreen, 7=IndigoTint
  const fillsXml =
    `<fills count="8">` +
    `<fill><patternFill patternType="none"/></fill>` +
    `<fill><patternFill patternType="gray125"/></fill>` +
    `<fill><patternFill patternType="solid"><fgColor rgb="FF1E293B"/></patternFill></fill>` +
    `<fill><patternFill patternType="solid"><fgColor rgb="FFBAE6FD"/></patternFill></fill>` +
    `<fill><patternFill patternType="solid"><fgColor rgb="FFF1F5F9"/></patternFill></fill>` +
    `<fill><patternFill patternType="solid"><fgColor rgb="FFFEF08A"/></patternFill></fill>` +
    `<fill><patternFill patternType="solid"><fgColor rgb="FF92D050"/></patternFill></fill>` +
    `<fill><patternFill patternType="solid"><fgColor rgb="FFE0E7FF"/></patternFill></fill>` +
    `</fills>`;

  // Borders: 0=none, 1=thin grid border
  const bordersXml =
    `<borders count="2">` +
    `<border><left/><right/><top/><bottom/><diagonal/></border>` +
    `<border>` +
    `<left style="thin"><color rgb="FF334155"/></left>` +
    `<right style="thin"><color rgb="FF334155"/></right>` +
    `<top style="thin"><color rgb="FF334155"/></top>` +
    `<bottom style="thin"><color rgb="FF334155"/></bottom>` +
    `<diagonal/>` +
    `</border>` +
    `</borders>`;

  const xfs = [
    `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>`, // 0 PLAIN
    `<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center"/></xf>`, // 1 DARK_HEADER
    `<xf numFmtId="0" fontId="2" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>`, // 2 BANNER_ID
    `<xf numFmtId="0" fontId="2" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>`, // 3 BANNER_INFO
    `<xf numFmtId="0" fontId="3" fillId="5" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>`, // 4 BANNER_HIGHLIGHT
    `<xf numFmtId="0" fontId="2" fillId="6" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>`, // 5 GREEN_HEADER
    `<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>`, // 6 CELL_LEFT
    `<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>`, // 7 CELL_CENTER
    `<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>`, // 8 CELL_RIGHT
    `<xf numFmtId="0" fontId="2" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>`, // 9 CELL_BOLD_LEFT
    `<xf numFmtId="0" fontId="3" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>`, // 10 CELL_RED_CENTER
    `<xf numFmtId="0" fontId="2" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>`, // 11 TOTAL_LABEL
    `<xf numFmtId="0" fontId="4" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>`, // 12 TOTAL_BLUE
    `<xf numFmtId="0" fontId="5" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>`, // 13 TOTAL_GREEN
    `<xf numFmtId="0" fontId="3" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>`, // 14 TOTAL_RED_CENTER
    `<xf numFmtId="0" fontId="6" fillId="7" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>`, // 15 GRAND_SUMMARY
    `<xf numFmtId="0" fontId="2" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>`, // 16 BL_SUBHEADER
    `<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>`, // 17 SLATE_HEADER
    `<xf numFmtId="0" fontId="2" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>`, // 18 TOTAL_PLAIN_RIGHT
    `<xf numFmtId="0" fontId="2" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>`, // 19 BANNER_CENTER_BOLD
    `<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>`, // 20 CELL_LEFT_WRAP
  ];

  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    fontsXml +
    fillsXml +
    bordersXml +
    `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
    `<cellXfs count="${xfs.length}">${xfs.join("")}</cellXfs>` +
    `</styleSheet>`
  );
}

/**
 * Builds an .xlsx byte array from an array of sheet specs:
 * [{ name: "Arrivals", headers: [...], rows: [[...], ...] }] OR richRows worksheets.
 */
export function buildXlsxBytes(sheets) {
  const normalizedSheets = sheets.map((s, idx) => ({
    ...s,
    name: sanitizeSheetName(s.name, idx),
  }));

  const contentTypesOverrides = normalizedSheets
    .map(
      (_, idx) =>
        `<Override PartName="/xl/worksheets/sheet${idx + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
    )
    .join("");

  const contentTypesXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
    `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
    contentTypesOverrides +
    `</Types>`;

  const rootRelsXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
    `</Relationships>`;

  const sheetsXml = normalizedSheets
    .map(
      (s, idx) =>
        `<sheet name="${escapeXml(s.name)}" sheetId="${idx + 1}" r:id="rId${
          idx + 1
        }"/>`
    )
    .join("");

  const workbookXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    `<sheets>${sheetsXml}</sheets>` +
    `</workbook>`;

  const workbookRels =
    normalizedSheets
      .map(
        (_, idx) =>
          `<Relationship Id="rId${
            idx + 1
          }" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${
            idx + 1
          }.xml"/>`
      )
      .join("") +
    `<Relationship Id="rId${
      normalizedSheets.length + 1
    }" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`;

  const workbookRelsXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${workbookRels}</Relationships>`;

  const stylesXml = buildStylesXml();

  const files = [
    { path: "[Content_Types].xml", content: contentTypesXml },
    { path: "_rels/.rels", content: rootRelsXml },
    { path: "xl/workbook.xml", content: workbookXml },
    { path: "xl/_rels/workbook.xml.rels", content: workbookRelsXml },
    { path: "xl/styles.xml", content: stylesXml },
    ...normalizedSheets.map((s, idx) => ({
      path: `xl/worksheets/sheet${idx + 1}.xml`,
      content: buildWorksheetXml(s),
    })),
  ];

  return createZipBytes(files);
}

/**
 * Exports rows or rich styled sheets to a genuine Excel (.xlsx) file.
 * Accepts either (filename, headers, rows, sheetName) or (filename, sheetsArray).
 */
export function exportToXlsx(filename, headersOrSheets, rows, sheetName = "Sheet1") {
  const sheets = Array.isArray(rows)
    ? [{ name: sheetName, headers: headersOrSheets, rows }]
    : headersOrSheets;

  if (!sheets || !sheets.length) return;
  const finalName = filename.toLowerCase().endsWith(".xlsx")
    ? filename
    : filename.replace(/\.csv$/i, "") + ".xlsx";

  const bytes = buildXlsxBytes(sheets);
  const blob = new Blob([bytes], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  triggerBlobDownload(blob, finalName);
}

function fmtShortDate(iso) {
  if (!iso) return "—";
  const parts = String(iso).slice(0, 10).split("-");
  return parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0]}` : iso;
}

function fmtMonthYear(iso) {
  if (!iso) return "—";
  const s = String(iso).trim();
  if (/^\d{4}-\d{2}/.test(s)) {
    const [y, m] = s.slice(0, 7).split("-");
    return `${m}/${y}`;
  }
  return s;
}

/**
 * Builds one Excel worksheet config for a Monthly Physical Inventory cycle sheet.
 */
function buildMonthlyPhysicalSheetConfig(sheet, { warehouseName = "", sheetName = "", isPt = false } = {}) {
  const S = XLSX_STYLE;
  const whName = sheet.cycle?.warehouse_name || warehouseName || "Warehouse";
  const code = sheet.cycle?.cycle_code || "MONTHLY";
  const headers = isPt
    ? [
        "SKU",
        "Produto",
        "Categoria",
        "Unid./Cx",
        "Abertura",
        "Chegada Mar",
        "Chegada Ar",
        "Entradas Internas",
        "Saídas Mês",
        "Vendas Mês",
        "Razão",
        "Caixas",
        "Validade Caixas",
        "Avulso",
        "Validade Avulso",
        "Vitrine",
        "Físico",
        "Variação",
        "Retificado Por",
        "Observações"
      ]
    : [
        "SKU",
        "Product",
        "Category",
        "Units/Ctn",
        "Opening",
        "Sea Arrival",
        "Air Arrival",
        "Internal WH Arrivals",
        "Month Out",
        "Monthly Sales",
        "Book Stock",
        "Cartons",
        "Carton Expiry",
        "Loose",
        "Loose Expiry",
        "Display",
        "Physical",
        "Variance",
        "Rectified By",
        "Remarks"
      ];

  const richRows = [
    {
      height: 22,
      cells: [
        { v: `${whName} — ${code}`, s: S.BANNER_CENTER_BOLD },
        { v: `${isPt ? "Mês" : "Month"}: ${sheet.cycle?.cycle_month || ""}`, s: S.BANNER_INFO },
        {
          v: `${fmtShortDate(sheet.cycle?.period_start_date)} - ${fmtShortDate(sheet.cycle?.period_end_date)}`,
          s: S.BANNER_INFO
        },
        { v: sheet.cycle?.status || "", s: S.BANNER_CENTER_BOLD },
        ...Array.from({ length: headers.length - 4 }, () => ({ v: "", s: S.BANNER_INFO }))
      ]
    },
    {
      height: 23,
      cells: headers.map((h) => ({ v: h, s: S.SLATE_HEADER }))
    }
  ];

  (sheet.items || []).forEach((it) => {
    richRows.push({
      height: 19,
      cells: [
        { v: it.sku || "", s: S.CELL_CENTER },
        { v: it.product_name || "", s: S.CELL_LEFT },
        { v: it.category || "", s: S.CELL_LEFT },
        { v: Number(it.units_per_carton) || 1, s: S.CELL_RIGHT },
        { v: Number(it.opening_stock) || 0, s: S.CELL_RIGHT },
        { v: Number(it.sea_arrivals_qty) || 0, s: S.CELL_RIGHT },
        { v: Number(it.air_arrivals_qty) || 0, s: S.CELL_RIGHT },
        { v: Number(it.internal_arrivals_qty) || 0, s: S.CELL_RIGHT },
        { v: Number(it.transfers_qty) || 0, s: S.CELL_RIGHT },
        { v: Number(it.sales_qty) || 0, s: S.CELL_RIGHT },
        { v: Number(it.book_stock) || 0, s: S.CELL_RIGHT },
        { v: Number(it.carton_count) || 0, s: S.CELL_RIGHT },
        {
          v: (it.carton_expiry_lots || [])
            .map((l) => `${l.cartons ?? 0} ${isPt ? "cx" : "ctn"} • ${fmtMonthYear(l.expiry_date)}`)
            .join(" | ") || "—",
          s: S.CELL_LEFT
        },
        { v: Number(it.loose_count) || 0, s: S.CELL_RIGHT },
        {
          v: (it.loose_expiry_lots || [])
            .map((l) => `${l.loose ?? 0} ${isPt ? "un" : "pcs"} • ${fmtMonthYear(l.expiry_date)}`)
            .join(" | ") || "—",
          s: S.CELL_LEFT
        },
        { v: Number(it.display_count) || 0, s: S.CELL_RIGHT },
        { v: Number(it.physical_stock) || 0, s: S.CELL_RIGHT },
        { v: Number(it.variance) || 0, s: S.CELL_RIGHT },
        { v: it.is_rectified ? (it.rectified_by_name || "Admin") : "—", s: S.CELL_LEFT },
        { v: it.remarks || it.rectified_reason || "—", s: S.CELL_LEFT }
      ]
    });
  });

  return {
    name: sheetName || sheet.cycle?.cycle_month || "Physical",
    colWidths: [16, 32, 18, 10, 12, 12, 12, 18, 12, 14, 12, 10, 28, 10, 26, 10, 12, 12, 22, 28],
    richRows
  };
}

/**
 * Shared styled Excel export for a Monthly Physical Inventory cycle sheet
 * (used by both MonthlyInventoryPage and ReportsPage).
 * Automatically generates multi-sheet workbooks when sheet.warehouse_sheets is present (All Warehouses).
 */
export function exportMonthlyPhysicalSheetXlsx(sheet, { warehouseName = "", isPt = false } = {}) {
  if (!sheet || !sheet.cycle) return;
  const code = sheet.cycle?.cycle_code || "MONTHLY";
  const filename = isPt ? `Inventario_Fisico_${code}.xlsx` : `Physical_Inventory_${code}.xlsx`;

  if (Array.isArray(sheet.warehouse_sheets) && sheet.warehouse_sheets.length > 0) {
    const sheets = [
      buildMonthlyPhysicalSheetConfig(sheet, {
        warehouseName,
        sheetName: isPt ? "Consolidado (Todos)" : "Consolidated (All WH)",
        isPt
      }),
      ...sheet.warehouse_sheets.map((ws) =>
        buildMonthlyPhysicalSheetConfig(
          { cycle: ws.cycle, items: ws.items },
          {
            warehouseName: ws.warehouse_name,
            sheetName: ws.warehouse_name || ws.warehouse_code,
            isPt
          }
        )
      )
    ];
    exportToXlsx(filename, sheets);
    return;
  }

  exportToXlsx(filename, [buildMonthlyPhysicalSheetConfig(sheet, { warehouseName, isPt })]);
}

function buildNetSheetConfig({ warehouse, year, closing_date, items, sheetName, formatLotsFn, isPt }) {
  const S = XLSX_STYLE;
  const whCode = warehouse?.warehouse_code || "WH";
  const whName = warehouse?.warehouse_name || "Warehouse";
  const headers = isPt
    ? ["SKU", "Produto", "Quantidade de Fecho (Unid.)", "Validade por Quantidade (FEFO)"]
    : ["SKU", "Product", "Closing Quantity (Units)", "Expiry Breakdown (FEFO Qty)"];

  const richRows = [
    {
      height: 22,
      cells: [
        { v: `${whName} (${whCode})`, s: S.BANNER_CENTER_BOLD },
        { v: `${isPt ? "Inventário Líquido Ano" : "Net Inventory Year"}: ${year}`, s: S.BANNER_INFO },
        { v: `${isPt ? "Data Base" : "As Of"}: ${fmtShortDate(closing_date)}`, s: S.BANNER_INFO },
        { v: "", s: S.BANNER_INFO }
      ]
    },
    {
      height: 23,
      cells: headers.map((h) => ({ v: h, s: S.SLATE_HEADER }))
    }
  ];

  let sumUnits = 0;
  items.forEach((it) => {
    const units = Number(it.closing_units) || 0;
    sumUnits += units;
    richRows.push({
      height: 19,
      cells: [
        { v: it.sku || "", s: S.CELL_CENTER },
        { v: it.product_name || "", s: S.CELL_LEFT },
        { v: units, s: S.CELL_RIGHT },
        { v: formatLotsFn ? formatLotsFn(it.expiry_lots, isPt, false) : "—", s: S.CELL_LEFT }
      ]
    });
  });

  richRows.push({
    height: 21,
    cells: [
      { v: "", s: S.TOTAL_LABEL },
      { v: isPt ? "Total Geral" : "Grand Total", s: S.TOTAL_LABEL },
      { v: sumUnits, s: S.TOTAL_PLAIN_RIGHT },
      { v: "", s: S.TOTAL_LABEL }
    ]
  });

  return {
    name: sheetName || `${whCode}-${year}`,
    colWidths: [20, 38, 22, 46],
    richRows
  };
}

export function exportNetInventoryXlsx(netData, { filterItemsFn, formatLotsFn, isPt = false } = {}) {
  if (!netData) return;
  const whCode = netData.warehouse?.warehouse_code || "WH";
  const filename = isPt
    ? `Inventario_Liquido_${whCode}_${netData.year}.xlsx`
    : `Net_Inventory_${whCode}_${netData.year}.xlsx`;

  const applyFilter = typeof filterItemsFn === "function" ? filterItemsFn : (arr) => arr || [];
  const mainItems = applyFilter(netData.items || []);

  if (whCode === "ALL" && Array.isArray(netData.warehouse_breakdowns) && netData.warehouse_breakdowns.length > 0) {
    const sheets = [
      buildNetSheetConfig({
        warehouse: netData.warehouse,
        year: netData.year,
        closing_date: netData.closing_date,
        items: mainItems,
        sheetName: isPt ? "Consolidado (Todos)" : "Consolidated (All WH)",
        formatLotsFn,
        isPt
      }),
      ...netData.warehouse_breakdowns.map((b) =>
        buildNetSheetConfig({
          warehouse: b.warehouse,
          year: netData.year,
          closing_date: b.closing_date,
          items: applyFilter(b.items || []),
          sheetName: b.warehouse?.warehouse_name || b.warehouse?.warehouse_code,
          formatLotsFn,
          isPt
        })
      )
    ];
    exportToXlsx(filename, sheets);
    return;
  }

  exportToXlsx(filename, [
    buildNetSheetConfig({
      warehouse: netData.warehouse,
      year: netData.year,
      closing_date: netData.closing_date,
      items: mainItems,
      formatLotsFn,
      isPt
    })
  ]);
}

export function getMonthCalendarDates(monthStr, fallbackDates = []) {
  const m = String(monthStr || "").match(/^(\d{4})-(\d{2})$/);
  if (!m) return fallbackDates || [];
  const year = parseInt(m[1], 10);
  const month = parseInt(m[2], 10);
  if (!year || month < 1 || month > 12) return fallbackDates || [];
  const daysInMonth = new Date(year, month, 0).getDate();
  const res = [];
  for (let d = 1; d <= daysInMonth; d++) {
    res.push(`${m[1]}-${m[2]}-${String(d).padStart(2, "0")}`);
  }
  return res;
}

function buildMonthlySalesSheetConfig({ warehouse, month, dates, items, sheetName, isPt }) {
  const S = XLSX_STYLE;
  const whCode = warehouse?.warehouse_code || "WH";
  const whName = warehouse?.warehouse_name || "Warehouse";
  const calendarDates = getMonthCalendarDates(month, dates);
  const fullDates = calendarDates.filter((d) =>
    (items || []).some((it) => Number(it.sales_by_date?.[d] || 0) > 0)
  );
  const dateHeaders = fullDates.map((d) => fmtShortDate(d));
  const headers = [
    isPt ? "Nº" : "Sr. No.",
    isPt ? "Nome do Produto" : "Product Name",
    ...dateHeaders,
    isPt ? "Total Vendas" : "Total Sales"
  ];

  const colWidths = [
    8,
    36,
    ...dateHeaders.map(() => 11),
    15
  ];

  const richRows = [
    {
      height: 22,
      cells: [
        { v: `${whName} (${whCode})`, s: S.BANNER_CENTER_BOLD },
        { v: `${isPt ? "Vendas Mensais" : "Monthly Sales"}: ${month}`, s: S.BANNER_INFO },
        ...Array.from({ length: Math.max(0, headers.length - 2) }, () => ({ v: "", s: S.BANNER_INFO }))
      ]
    },
    {
      height: 23,
      cells: headers.map((h) => ({ v: h, s: S.SLATE_HEADER }))
    }
  ];

  const dateSums = {};
  fullDates.forEach((d) => {
    dateSums[d] = 0;
  });
  let grandTotal = 0;

  (items || []).forEach((it, idx) => {
    const rowCells = [
      { v: idx + 1, s: S.CELL_CENTER },
      { v: it.product_name || "", s: S.CELL_LEFT }
    ];
    let rowSum = 0;
    fullDates.forEach((d) => {
      const q = Number(it.sales_by_date?.[d] || 0);
      dateSums[d] += q;
      rowSum += q;
      rowCells.push({ v: q, s: S.CELL_RIGHT });
    });
    grandTotal += rowSum;
    rowCells.push({ v: rowSum, s: S.CELL_RIGHT });
    richRows.push({ height: 19, cells: rowCells });
  });

  richRows.push({
    height: 21,
    cells: [
      { v: "", s: S.TOTAL_LABEL },
      { v: isPt ? "Total Geral" : "Grand Total", s: S.TOTAL_LABEL },
      ...fullDates.map((d) => ({ v: dateSums[d] || 0, s: S.TOTAL_PLAIN_RIGHT })),
      { v: grandTotal, s: S.TOTAL_PLAIN_RIGHT }
    ]
  });

  return {
    name: sheetName || whName,
    colWidths,
    richRows
  };
}

export function exportMonthlySalesMatrixXlsx(salesData, { filterItemsFn, isPt = false } = {}) {
  if (!salesData) return;
  const whCode = salesData.warehouse?.warehouse_code || "WH";
  const month = salesData.month || "MONTH";
  const applyFilter = typeof filterItemsFn === "function" ? filterItemsFn : (arr) => arr || [];
  const filename = isPt ? `Vendas_Mensais_${whCode}_${month}.xlsx` : `Monthly_Sales_${whCode}_${month}.xlsx`;

  if (whCode === "ALL" && Array.isArray(salesData.warehouse_breakdowns) && salesData.warehouse_breakdowns.length > 0) {
    const sheets = [
      buildMonthlySalesSheetConfig({
        warehouse: salesData.warehouse,
        month,
        dates: salesData.dates,
        items: applyFilter(salesData.items || []),
        sheetName: isPt ? "Consolidado (Todos)" : "Consolidated (All WH)",
        isPt
      }),
      ...salesData.warehouse_breakdowns.map((b) =>
        buildMonthlySalesSheetConfig({
          warehouse: b.warehouse,
          month,
          dates: b.dates,
          items: applyFilter(b.items || []),
          sheetName: b.warehouse?.warehouse_name || b.warehouse?.warehouse_code,
          isPt
        })
      )
    ];
    exportToXlsx(filename, sheets);
    return;
  }

  exportToXlsx(filename, [
    buildMonthlySalesSheetConfig({
      warehouse: salesData.warehouse,
      month,
      dates: salesData.dates,
      items: applyFilter(salesData.items || []),
      sheetName: salesData.warehouse?.warehouse_name || whCode,
      isPt
    })
  ]);
}

function buildStockSummarySheetConfig({ warehouse, columns, items, sheetName, isPt }) {
  const S = XLSX_STYLE;
  const whCode = warehouse?.warehouse_code || "WH";
  const whName = warehouse?.warehouse_name || "Warehouse";
  const activeCols = (columns || []).filter((c) =>
    (items || []).some((it) => Number(it.balances_by_col?.[c.col_key] || 0) > 0)
  );
  const colHeaders = activeCols.map((c) => `${c.cycle_month} (${fmtShortDate(c.period_end_date)})`);
  const headers = [
    "SKU",
    isPt ? "Produto" : "Product Name",
    ...colHeaders
  ];

  const richRows = [
    {
      height: 22,
      cells: [
        { v: `${whName} (${whCode})`, s: S.BANNER_CENTER_BOLD },
        { v: isPt ? "Resumo Mensal de Saldos de Stock" : "Monthly Stock Balance Summary", s: S.BANNER_INFO },
        ...Array.from({ length: Math.max(0, headers.length - 2) }, () => ({ v: "", s: S.BANNER_INFO }))
      ]
    },
    {
      height: 23,
      cells: headers.map((h) => ({ v: h, s: S.SLATE_HEADER }))
    }
  ];

  const colSums = {};
  activeCols.forEach((c) => {
    colSums[c.col_key] = 0;
  });

  (items || []).forEach((it) => {
    const rowCells = [
      { v: it.sku || "", s: S.CELL_CENTER },
      { v: it.product_name || "", s: S.CELL_LEFT }
    ];
    activeCols.forEach((c) => {
      const val = Number(it.balances_by_col?.[c.col_key] || 0);
      colSums[c.col_key] += val;
      rowCells.push({ v: val, s: S.CELL_RIGHT });
    });
    richRows.push({ height: 19, cells: rowCells });
  });

  richRows.push({
    height: 21,
    cells: [
      { v: "", s: S.TOTAL_LABEL },
      { v: isPt ? "Total Geral" : "Grand Total", s: S.TOTAL_LABEL },
      ...activeCols.map((c) => ({ v: colSums[c.col_key] || 0, s: S.TOTAL_PLAIN_RIGHT }))
    ]
  });

  return {
    name: sheetName || whName,
    colWidths: [18, 36, ...activeCols.map(() => 20)],
    richRows
  };
}

export function exportMonthlyStockSummaryXlsx(summaryData, { filterItemsFn, yearLabel = "ALL", isPt = false } = {}) {
  if (!summaryData) return;
  const whCode = summaryData.warehouse?.warehouse_code || "WH";
  const applyFilter = typeof filterItemsFn === "function" ? filterItemsFn : (arr) => arr || [];
  const filename = isPt
    ? `Resumo_Saldos_Mensais_${whCode}_${yearLabel}.xlsx`
    : `Monthly_Stock_Balance_Summary_${whCode}_${yearLabel}.xlsx`;

  if (whCode === "ALL" && Array.isArray(summaryData.warehouse_breakdowns) && summaryData.warehouse_breakdowns.length > 0) {
    const sheets = [
      buildStockSummarySheetConfig({
        warehouse: summaryData.warehouse,
        columns: summaryData.columns,
        items: applyFilter(summaryData.items || []),
        sheetName: isPt ? "Consolidado (Todos)" : "Consolidated (All WH)",
        isPt
      }),
      ...summaryData.warehouse_breakdowns.map((b) =>
        buildStockSummarySheetConfig({
          warehouse: b.warehouse,
          columns: b.columns,
          items: applyFilter(b.items || []),
          sheetName: b.warehouse?.warehouse_name || b.warehouse?.warehouse_code,
          isPt
        })
      )
    ];
    exportToXlsx(filename, sheets);
    return;
  }

  exportToXlsx(filename, [
    buildStockSummarySheetConfig({
      warehouse: summaryData.warehouse,
      columns: summaryData.columns,
      items: applyFilter(summaryData.items || []),
      sheetName: summaryData.warehouse?.warehouse_name || whCode,
      isPt
    })
  ]);
}

function buildExpiriesSheetConfig({ warehouse, items, sheetName, isPt }) {
  const S = XLSX_STYLE;
  const whCode = warehouse?.warehouse_code || "WH";
  const whName = warehouse?.warehouse_name || "Warehouse";
  const headers = isPt
    ? ["SKU", "Produto", "Categoria", "Armazém", "Lote", "Validade", "Dias Rest.", "Nível", "Caixas", "Avulso", "Total Unid.", "Valor ($)", "Origem"]
    : ["SKU", "Product Name", "Category", "Warehouse", "Batch #", "Expiry Date", "Days Left", "Urgency", "Cartons", "Loose", "Total Units", "Value ($)", "Source"];

  const richRows = [
    {
      height: 22,
      cells: [
        { v: `${whName} (${whCode})`, s: S.BANNER_CENTER_BOLD },
        { v: isPt ? "Relatório Completo de Validades (FEFO)" : "All Expiries Report (FEFO)", s: S.BANNER_INFO },
        ...Array.from({ length: headers.length - 2 }, () => ({ v: "", s: S.BANNER_INFO }))
      ]
    },
    {
      height: 23,
      cells: headers.map((h) => ({ v: h, s: S.SLATE_HEADER }))
    }
  ];

  let sumCartons = 0;
  let sumLoose = 0;
  let sumUnits = 0;
  let sumVal = 0;

  (items || []).forEach((it) => {
    const c = Number(it.remaining_cartons) || 0;
    const l = Number(it.loose_units) || 0;
    const u = Number(it.remaining_units) || 0;
    const v = Number(it.value_usd) || 0;
    sumCartons += c;
    sumLoose += l;
    sumUnits += u;
    sumVal += v;
    richRows.push({
      height: 19,
      cells: [
        { v: it.sku || "", s: S.CELL_CENTER },
        { v: it.product_name || "", s: S.CELL_LEFT },
        { v: it.category || "", s: S.CELL_LEFT },
        { v: it.warehouse_name || "", s: S.CELL_LEFT },
        { v: it.batch_number || "—", s: S.CELL_CENTER },
        { v: fmtShortDate(it.expiry_date), s: S.CELL_CENTER },
        { v: it.days_remaining ?? "", s: S.CELL_RIGHT },
        { v: it.urgency || "", s: S.CELL_CENTER },
        { v: c, s: S.CELL_RIGHT },
        { v: l, s: S.CELL_RIGHT },
        { v: u, s: S.CELL_RIGHT },
        { v: Number(v.toFixed(2)), s: S.CELL_RIGHT },
        { v: it.source || "", s: S.CELL_CENTER }
      ]
    });
  });

  richRows.push({
    height: 21,
    cells: [
      { v: "", s: S.TOTAL_LABEL },
      { v: isPt ? "Total Geral" : "Grand Total", s: S.TOTAL_LABEL },
      ...Array.from({ length: 6 }, () => ({ v: "", s: S.TOTAL_LABEL })),
      { v: sumCartons, s: S.TOTAL_PLAIN_RIGHT },
      { v: sumLoose, s: S.TOTAL_PLAIN_RIGHT },
      { v: sumUnits, s: S.TOTAL_PLAIN_RIGHT },
      { v: Number(sumVal.toFixed(2)), s: S.TOTAL_PLAIN_RIGHT },
      { v: "", s: S.TOTAL_LABEL }
    ]
  });

  return {
    name: sheetName || whName,
    colWidths: [18, 34, 20, 20, 14, 14, 11, 12, 10, 10, 13, 13, 14],
    richRows
  };
}

export function exportAllExpiriesXlsx(expData, { filterItemsFn, isPt = false } = {}) {
  if (!expData) return;
  const whCode = expData.warehouse?.warehouse_code || "WH";
  const applyFilter = typeof filterItemsFn === "function" ? filterItemsFn : (arr) => arr || [];
  const filename = isPt ? `Relatorio_Validades_${whCode}.xlsx` : `All_Expiries_Report_${whCode}.xlsx`;

  if (whCode === "ALL" && Array.isArray(expData.warehouse_breakdowns) && expData.warehouse_breakdowns.length > 0) {
    const sheets = [
      buildExpiriesSheetConfig({
        warehouse: expData.warehouse,
        items: applyFilter(expData.items || []),
        sheetName: isPt ? "Consolidado (Todos)" : "All Warehouses",
        isPt
      }),
      ...expData.warehouse_breakdowns.map((b) =>
        buildExpiriesSheetConfig({
          warehouse: b.warehouse,
          items: applyFilter(b.items || []),
          sheetName: b.warehouse?.warehouse_name || b.warehouse?.warehouse_code,
          isPt
        })
      )
    ];
    exportToXlsx(filename, sheets);
    return;
  }

  exportToXlsx(filename, [
    buildExpiriesSheetConfig({
      warehouse: expData.warehouse,
      items: applyFilter(expData.items || []),
      sheetName: expData.warehouse?.warehouse_name || whCode,
      isPt
    })
  ]);
}

export function formatDailyBookExpiryLines(lots = [], { isPt = false, showCartons = false } = {}) {
  if (!Array.isArray(lots) || lots.length === 0) {
    return { text: "—", lineCount: 1 };
  }
  const ctnLabel = isPt ? "cx" : "ctn";
  const lines = lots.map((lot) => {
    const expStr = fmtMonthYear(lot.expiry_date);
    const unitsNum = Number(lot.remaining_units || 0);
    const unitsStr = unitsNum.toLocaleString("en-US");
    const cartonsNum = Number(lot.remaining_cartons || 0);
    const qtyDisplay =
      showCartons && cartonsNum > 0
        ? `${cartonsNum.toLocaleString("en-US")} ${ctnLabel} (${unitsStr} un)`
        : `${unitsStr} un`;
    return `${expStr} — ${qtyDisplay}`;
  });
  return {
    text: lines.join("\n"),
    lineCount: Math.max(1, lines.length),
  };
}

export function computeDailyBookColumnFlags(records = []) {
  const list = Array.isArray(records) ? records : [];
  return {
    showSea: list.some((r) => Number(r.sea_arrivals_qty || 0) > 0),
    showAir: list.some((r) => Number(r.air_arrivals_qty || 0) > 0),
    showInternal: list.some((r) => Number(r.internal_arrivals_qty || 0) > 0),
    showTransfers: list.some((r) => Number(r.transfers_qty || 0) > 0),
  };
}

function buildDailyBookSheetConfig({
  records = [],
  flags,
  warehouseName = "",
  auditDate = "",
  whColumns = [],
  isDetailedSheet = false,
  isConsolidatedScope = false,
  formatSingleWhBreakdownFn = null,
  sheetName = "Consolidated",
  isPt = false,
}) {
  const S = XLSX_STYLE;
  const f = flags || computeDailyBookColumnFlags(records);

  const colLetterAt = (idxZero) => {
    let n = idxZero + 1;
    let s = "";
    while (n > 0) {
      const rem = (n - 1) % 26;
      s = String.fromCharCode(65 + rem) + s;
      n = Math.floor((n - 1) / 26);
    }
    return s;
  };

  const headers = [
    "SKU",
    isPt ? "Produto" : "Product",
    isPt ? "Abertura" : "Opening",
    ...(f.showSea ? [isPt ? "Chegada Mar" : "Sea Arrival"] : []),
    ...(f.showAir ? [isPt ? "Chegada Ar" : "Air Arrival"] : []),
    ...(f.showInternal ? [isPt ? "Entradas Internas" : "Internal WH Arrivals"] : []),
    ...(f.showTransfers ? [isPt ? "Transferências" : "Transfers Out"] : []),
    isDetailedSheet
      ? (isPt ? "Vendas Globais" : "Overall Sales")
      : (isPt ? "Vendas" : "Sales"),
    ...(isDetailedSheet
      ? isConsolidatedScope
        ? whColumns.map((w) => (isPt ? `Vendas ${w.label}` : `${w.label} Sales`))
        : [isPt ? "Detalhe por Armazém" : "Warehouse Breakdown"]
      : []),
    isDetailedSheet
      ? (isPt ? "Stock Contab. Global" : "Overall Book Stock")
      : (isPt ? "Stock Contab." : "Book Stock"),
    ...(isDetailedSheet && isConsolidatedScope
      ? whColumns.map((w) => (isPt ? `Stock ${w.label}` : `${w.label} Book Stock`))
      : []),
    isPt ? "Validade (FEFO)" : "Expiry (FEFO)",
  ];

  const colWidths = [
    24,
    34,
    13,
    ...(f.showSea ? [14] : []),
    ...(f.showAir ? [14] : []),
    ...(f.showInternal ? [18] : []),
    ...(f.showTransfers ? [15] : []),
    15,
    ...(isDetailedSheet
      ? isConsolidatedScope
        ? whColumns.map(() => 14)
        : [34]
      : []),
    18,
    ...(isDetailedSheet && isConsolidatedScope
      ? whColumns.map(() => 16)
      : []),
    28,
  ];

  const totOpen = records.reduce((s, r) => s + Number(r.opening_stock || 0), 0);
  const totSea = records.reduce((s, r) => s + Number(r.sea_arrivals_qty || 0), 0);
  const totAir = records.reduce((s, r) => s + Number(r.air_arrivals_qty || 0), 0);
  const totInt = records.reduce((s, r) => s + Number(r.internal_arrivals_qty || 0), 0);
  const totTrf = records.reduce((s, r) => s + Number(r.transfers_qty || 0), 0);
  const totSales = records.reduce((s, r) => s + Number(r.sales_qty || 0), 0);
  const totBook = records.reduce((s, r) => s + Number(r.required_stock || 0), 0);

  const scopeLabel = isConsolidatedScope
    ? (isPt ? "Todos os Armazéns (Consolidado)" : "All Warehouses (Consolidated)")
    : (warehouseName || "Warehouse");
  const modeLabel = isDetailedSheet
    ? (isPt ? "Stock Contabilístico Diário — Detalhado" : "Daily Book Stock Report — Detailed")
    : (isPt ? "Stock Contabilístico Diário — Consolidado" : "Daily Book Stock Report — Consolidated");

  const padCells = (count, style) =>
    Array.from({ length: Math.max(0, count) }, () => ({ v: "", s: style }));

  const row1Cells = [
    { v: `AMALDINA • ALISONS IMS  —  ${modeLabel}`, s: S.SLATE_HEADER },
    ...padCells(headers.length - 1, S.SLATE_HEADER),
  ];

  const metaLine = `${isPt ? "Âmbito" : "Scope"}: ${scopeLabel}   |   ${isPt ? "Data" : "Audit Date"}: ${fmtShortDate(auditDate)}   |   Total SKUs: ${records.length}`;
  const row2Cells = [
    { v: metaLine, s: S.BANNER_CENTER_BOLD },
    ...padCells(headers.length - 1, S.BANNER_CENTER_BOLD),
  ];

  const lastCol = colLetterAt(headers.length - 1);
  const merges = headers.length > 1 ? [`A1:${lastCol}1`, `A2:${lastCol}2`] : [];

  const richRows = [
    { height: 28, cells: row1Cells },
    { height: 22, cells: row2Cells },
    { height: 24, cells: headers.map((h) => ({ v: h, s: S.SLATE_HEADER })) },
  ];

  const branchSalesTotals = {};
  const branchBookTotals = {};
  whColumns.forEach((w) => {
    branchSalesTotals[w.id] = 0;
    branchBookTotals[w.id] = 0;
  });

  records.forEach((r) => {
    const expFormatted = formatDailyBookExpiryLines(r.expiry_lots, {
      isPt,
      showCartons: isDetailedSheet,
    });
    const cells = [
      { v: r.sku || "", s: S.CELL_CENTER },
      { v: r.product_name || "", s: S.CELL_LEFT },
      { v: Number(r.opening_stock || 0), s: S.CELL_RIGHT },
      ...(f.showSea ? [{ v: Number(r.sea_arrivals_qty || 0), s: S.CELL_RIGHT }] : []),
      ...(f.showAir ? [{ v: Number(r.air_arrivals_qty || 0), s: S.CELL_RIGHT }] : []),
      ...(f.showInternal ? [{ v: Number(r.internal_arrivals_qty || 0), s: S.CELL_RIGHT }] : []),
      ...(f.showTransfers ? [{ v: Number(r.transfers_qty || 0), s: S.CELL_RIGHT }] : []),
      { v: Number(r.sales_qty || 0), s: S.CELL_RIGHT },
    ];

    if (isDetailedSheet) {
      if (isConsolidatedScope) {
        whColumns.forEach((w) => {
          const wb = (r.warehouse_breakdown || []).find((b) => b.warehouse_id === w.id);
          const v = Number(wb ? wb.sales_qty || 0 : 0);
          branchSalesTotals[w.id] += v;
          cells.push({ v, s: S.CELL_RIGHT });
        });
      } else {
        const bdTxt = typeof formatSingleWhBreakdownFn === "function" ? formatSingleWhBreakdownFn(r) : "—";
        cells.push({ v: bdTxt, s: S.CELL_LEFT_WRAP });
      }
    }

    cells.push({ v: Number(r.required_stock || 0), s: S.CELL_RIGHT });

    if (isDetailedSheet && isConsolidatedScope) {
      whColumns.forEach((w) => {
        const wb = (r.warehouse_breakdown || []).find((b) => b.warehouse_id === w.id);
        const v = Number(wb ? wb.required_stock || 0 : 0);
        branchBookTotals[w.id] += v;
        cells.push({ v, s: S.CELL_RIGHT });
      });
    }

    cells.push({ v: expFormatted.text, s: S.CELL_LEFT_WRAP });

    richRows.push({
      height: Math.max(20, expFormatted.lineCount * 14 + 4),
      cells,
    });
  });

  const totalCells = [
    { v: "", s: S.TOTAL_LABEL },
    { v: isPt ? "Total Geral" : "Grand Total", s: S.TOTAL_LABEL },
    { v: totOpen, s: S.TOTAL_PLAIN_RIGHT },
    ...(f.showSea ? [{ v: totSea, s: S.TOTAL_PLAIN_RIGHT }] : []),
    ...(f.showAir ? [{ v: totAir, s: S.TOTAL_PLAIN_RIGHT }] : []),
    ...(f.showInternal ? [{ v: totInt, s: S.TOTAL_PLAIN_RIGHT }] : []),
    ...(f.showTransfers ? [{ v: totTrf, s: S.TOTAL_PLAIN_RIGHT }] : []),
    { v: totSales, s: S.TOTAL_PLAIN_RIGHT },
    ...(isDetailedSheet
      ? isConsolidatedScope
        ? whColumns.map((w) => ({ v: branchSalesTotals[w.id] || 0, s: S.TOTAL_PLAIN_RIGHT }))
        : [{ v: "", s: S.TOTAL_LABEL }]
      : []),
    { v: totBook, s: S.TOTAL_PLAIN_RIGHT },
    ...(isDetailedSheet && isConsolidatedScope
      ? whColumns.map((w) => ({ v: branchBookTotals[w.id] || 0, s: S.TOTAL_PLAIN_RIGHT }))
      : []),
    { v: "", s: S.TOTAL_LABEL },
  ];
  richRows.push({ height: 22, cells: totalCells });

  return {
    name: sheetName,
    freezeRow: 3,
    merges,
    colWidths,
    richRows,
  };
}

export function buildDailyBookSheets({
  consolidatedRecords = [],
  detailedRecords = null,
  flags = null,
  warehouseName = "",
  auditDate = "",
  whColumns = [],
  isAdminViewer = false,
  isConsolidatedScope = false,
  formatSingleWhBreakdownFn = null,
  isPt = false,
}) {
  const effFlags = flags || computeDailyBookColumnFlags(consolidatedRecords);
  const sheets = [
    buildDailyBookSheetConfig({
      records: consolidatedRecords,
      flags: effFlags,
      warehouseName,
      auditDate,
      whColumns,
      isDetailedSheet: false,
      isConsolidatedScope,
      formatSingleWhBreakdownFn,
      sheetName: isPt ? "Consolidado" : "Consolidated",
      isPt,
    }),
  ];

  if (isAdminViewer) {
    const detRows = Array.isArray(detailedRecords) && detailedRecords.length > 0
      ? detailedRecords
      : consolidatedRecords;
    sheets.push(
      buildDailyBookSheetConfig({
        records: detRows,
        flags: effFlags,
        warehouseName,
        auditDate,
        whColumns,
        isDetailedSheet: true,
        isConsolidatedScope,
        formatSingleWhBreakdownFn,
        sheetName: isPt ? "Detalhado" : "Detailed",
        isPt,
      })
    );
  }

  return sheets;
}

export function exportDailyBookStockXlsx({
  filename,
  consolidatedRecords = [],
  detailedRecords = null,
  flags = null,
  warehouseName = "",
  auditDate = "",
  whColumns = [],
  isAdminViewer = false,
  isConsolidatedScope = false,
  formatSingleWhBreakdownFn = null,
  isPt = false,
}) {
  const sheets = buildDailyBookSheets({
    consolidatedRecords,
    detailedRecords,
    flags,
    warehouseName,
    auditDate,
    whColumns,
    isAdminViewer,
    isConsolidatedScope,
    formatSingleWhBreakdownFn,
    isPt,
  });
  exportToXlsx(filename, sheets);
}
