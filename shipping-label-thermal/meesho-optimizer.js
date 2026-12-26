// Meesho Smart Enlarge & Fit — vector typography & table reflow optimizer.
// Extracts exact text spans from Meesho's Customer/Return Address, Product Details,
// and Tax Invoice / Bill of Supply sections, and renders them as crisp, enlarged
// black vector PDF text (Helvetica / Helvetica-Bold), while keeping the Courier &
// Barcode section as the untouched original vector Form XObject.

import { formatNumber } from "./pdf-lowlevel.js";

function escapePdfText(str) {
  let out = "";
  for (const ch of String(str || "").normalize("NFKC")) {
    const code = ch.charCodeAt(0);
    if (ch === "\\") out += "\\\\";
    else if (ch === "(") out += "\\(";
    else if (ch === ")") out += "\\)";
    else if (ch === "₹") out += "Rs.";
    else if (code >= 32 && code <= 126) out += ch;
    else if (code >= 160 && code <= 255) out += ch;
    else out += " ";
  }
  return out;
}

// Approximate Helvetica / Helvetica-Bold character widths (in 1/1000 em)
export function estimateTextWidth(text, fontSize, bold = false) {
  let units = 0;
  for (const ch of String(text || "")) {
    if ("iIljtf.,:;!|' ".includes(ch)) units += 280;
    else if ("r-()[]/\\".includes(ch)) units += 350;
    else if ("MWmw@%".includes(ch)) units += 860;
    else if (ch >= "A" && ch <= "Z") units += 670;
    else if (ch >= "0" && ch <= "9") units += 556;
    else units += 520;
  }
  return (units / 1000) * fontSize * (bold ? 1.12 : 1.06);
}

export function wrapText(text, maxWidth, fontSize, bold = false) {
  const words = String(text || "").trim().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const lines = [];
  let current = "";
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (estimateTextWidth(candidate, fontSize, bold) <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      // If a single long token exceeds maxWidth, break it cleanly
      if (estimateTextWidth(word, fontSize, bold) > maxWidth) {
        let chunk = "";
        for (const ch of word) {
          if (estimateTextWidth(chunk + ch, fontSize, bold) > maxWidth && chunk) {
            lines.push(chunk);
            chunk = ch;
          } else {
            chunk += ch;
          }
        }
        current = chunk;
      } else {
        current = word;
      }
    }
  }
  if (current) lines.push(current);
  return lines;
}

function groupGlyphsToRows(glyphs, box = null, yTol = 2.2) {
  const runsMap = new Map();
  for (const g of glyphs) {
    if (!g.ch) continue;
    const key = g.run ?? `${Math.round(g.y)}`;
    let r = runsMap.get(key);
    if (!r) {
      r = { x: g.x, y: g.y, size: g.size || 8, text: g.ch };
      runsMap.set(key, r);
    } else {
      r.text += g.ch;
    }
  }
  const inRunBox = (r) => !box || (r.x >= box[0] - 5 && r.x <= box[2] + 5 && r.y >= box[1] - 2 && r.y <= box[3] + 2);
  const runs = [...runsMap.values()]
    .filter(inRunBox)
    .map((r) => ({ ...r, endX: r.x + estimateTextWidth(r.text, r.size, false) }))
    .sort((a, b) => b.y - a.y || a.x - b.x);
  const rows = [];
  for (const run of runs) {
    let row = rows.find((r) => Math.abs(r.y - run.y) <= yTol);
    if (!row) {
      row = { y: run.y, items: [] };
      rows.push(row);
    }
    row.items.push({ x: run.x, endX: run.endX, size: run.size, text: run.text });
  }
  for (const r of rows) {
    r.items.sort((a, b) => a.x - b.x);
    const merged = [];
    for (const item of r.items) {
      const last = merged[merged.length - 1];
      const gapLimit = Math.max(2.5, item.size * 0.45);
      if (last && item.x >= last.x - 1 && item.x - last.endX < gapLimit) {
        last.text += item.text;
        last.endX = Math.max(last.endX, item.endX);
      } else {
        merged.push({ ...item });
      }
    }
    r.items = merged;
    r.text = r.items.map((i) => i.text.trim()).filter(Boolean).join(" ");
  }
  return rows.filter((r) => r.text.length > 0);
}

function nearestColIndex(x, colStarts) {
  let best = 0;
  let bestDist = Infinity;
  for (let i = 0; i < colStarts.length; i++) {
    const d = Math.abs(x - colStarts[i]);
    if (d < bestDist) {
      bestDist = d;
      best = i;
    }
  }
  return best;
}

export function extractMeeshoStructuredData(interpreted, regions) {
  const { glyphs } = interpreted;
  const { customer, returnAddr, productDetails, taxInvoice } = regions;

  // 1. Customer Address
  const custRows = groupGlyphsToRows(glyphs, customer).map((r) => r.text);
  const custHeadingIdx = custRows.findIndex((t) => /Customer\s+Address/i.test(t));
  const custLines = custHeadingIdx >= 0 ? custRows.slice(custHeadingIdx + 1) : custRows;

  // 2. Return Address
  const retRows = groupGlyphsToRows(glyphs, returnAddr).map((r) => r.text);
  const retHeadingIdx = retRows.findIndex((t) => /If\s+undelivered/i.test(t));
  const retLines = retHeadingIdx >= 0 ? retRows.slice(retHeadingIdx + 1) : retRows;

  // 3. Product Details
  const prodRows = groupGlyphsToRows(glyphs, productDetails);
  const prodHeaderRow = prodRows.find((r) => r.items.some((i) => /\bSKU\b/i.test(i.text)));
  const prodColStarts = prodHeaderRow ? prodHeaderRow.items.map((i) => i.x) : [19, 203, 298, 345, 439];
  const prodHeaders = prodHeaderRow ? prodHeaderRow.items.map((i) => i.text.trim()) : ["SKU", "Size", "Qty", "Color", "Order No."];
  const prodDataRows = prodRows
    .filter((r) => prodHeaderRow && r.y < prodHeaderRow.y - 3)
    .map((r) => {
      const cells = new Array(prodHeaders.length).fill("");
      for (const it of r.items) {
        const idx = nearestColIndex(it.x, prodColStarts);
        cells[idx] = cells[idx] ? `${cells[idx]} ${it.text.trim()}` : it.text.trim();
      }
      return cells;
    });

  // 4. Tax Invoice / Bill of Supply
  const invRows = groupGlyphsToRows(glyphs, taxInvoice);
  const titleRow = invRows.find((r) => /TAX\s+INVOICE|BILL\s+OF\s+SUPPLY/i.test(r.text));
  const titleText = titleRow?.items.find((i) => /TAX\s+INVOICE|BILL\s+OF\s+SUPPLY/i.test(i.text))?.text.trim() || "TAX INVOICE";
  const copyText = titleRow?.items.find((i) => /Original/i.test(i.text))?.text.trim() || "Original For Recipient";

  const tableHeaderRow = invRows.find((r) => r.items.some((i) => /^Description$/i.test(i.text.trim())));
  const partyRows = invRows.filter((r) => (!titleRow || r.y < titleRow.y - 3) && (!tableHeaderRow || r.y > tableHeaderRow.y + 3));

  const billToLines = [];
  const sellerLines = [];
  const orderMetaPairs = [];
  let orderMetaHeader = null;
  let orderMetaVals = null;

  for (const r of partyRows) {
    const leftItems = r.items.filter((i) => i.x < 226).map((i) => i.text.trim()).filter(Boolean);
    const rightItems = r.items.filter((i) => i.x >= 226);
    if (leftItems.length) {
      const joined = leftItems.join(" ");
      if (!/^BILL\s+TO\s*\/\s*SHIP\s+TO$/i.test(joined)) billToLines.push(joined);
    }
    if (rightItems.length) {
      const joinedRight = rightItems.map((i) => i.text.trim()).join(" ");
      if (/Order\s+No\.|Purchase\s+Order\s+No\.|Invoice\s+No\./i.test(joinedRight) && /Date/i.test(joinedRight)) {
        orderMetaHeader = rightItems.map((i) => ({ x: i.x, label: i.text.trim() }));
        orderMetaVals = orderMetaHeader.map(() => "");
      } else if (orderMetaHeader) {
        const starts = orderMetaHeader.map((h) => h.x);
        for (const it of rightItems) {
          const idx = nearestColIndex(it.x, starts);
          orderMetaVals[idx] = orderMetaVals[idx] ? `${orderMetaVals[idx]}${orderMetaVals[idx].endsWith("-") ? "" : " "}${it.text.trim()}` : it.text.trim();
        }
      } else {
        sellerLines.push(joinedRight);
      }
    }
  }
  if (orderMetaHeader && orderMetaVals) {
    orderMetaHeader.forEach((h, idx) => {
      if (orderMetaVals[idx]) orderMetaPairs.push(`${h.label}: ${orderMetaVals[idx]}`);
    });
  }

  // Table columns & rows
  const invHeaders = tableHeaderRow ? tableHeaderRow.items.map((i) => i.text.trim()) : ["Description", "Qty", "Gross Amount", "Discount", "Total"];
  const invColStarts = tableHeaderRow ? tableHeaderRow.items.map((i) => i.x) : [19, 220, 260, 381, 502];

  const totalRow = invRows.find((r) => tableHeaderRow && r.y < tableHeaderRow.y - 3 && r.items.some((i) => /^Total$/i.test(i.text.trim())));
  const bodyRows = invRows.filter((r) => tableHeaderRow && r.y < tableHeaderRow.y - 3 && (!totalRow || r.y > totalRow.y + 3));
  const footerRows = invRows.filter((r) => totalRow && r.y < totalRow.y - 3);

  // Group bodyRows into logical item blocks (separated by "Other Charges" or multiple Qty/Amount lines)
  const itemBlocks = [];
  let curBlock = null;
  const qtyCol = invHeaders.findIndex((h) => /^Qty$/i.test(h));
  const totalCol = invHeaders.findIndex((h) => /^Total$/i.test(h));

  for (const r of bodyRows) {
    const isOther = r.items.some((i) => /^Other\s+Charges$/i.test(i.text.trim()));
    if (isOther) {
      if (curBlock) { itemBlocks.push(curBlock); curBlock = null; }
      const cells = new Array(invHeaders.length).fill("");
      for (const it of r.items) {
        const idx = nearestColIndex(it.x, invColStarts);
        cells[idx] = cells[idx] ? `${cells[idx]} ${it.text.trim()}` : it.text.trim();
      }
      itemBlocks.push({ cells, isOther: true });
      continue;
    }

    const rowCells = new Array(invHeaders.length).fill("");
    for (const it of r.items) {
      const idx = nearestColIndex(it.x, invColStarts);
      rowCells[idx] = rowCells[idx] ? `${rowCells[idx]} ${it.text.trim()}` : it.text.trim();
    }

    const hasNumericTrigger = (qtyCol >= 0 && rowCells[qtyCol]) || (totalCol >= 0 && rowCells[totalCol]);
    if (!curBlock) {
      curBlock = { cells: rowCells, hasTrigger: hasNumericTrigger };
    } else if (curBlock.hasTrigger && hasNumericTrigger) {
      // Second item in multi-item invoice
      itemBlocks.push(curBlock);
      curBlock = { cells: rowCells, hasTrigger: true };
    } else {
      for (let c = 0; c < invHeaders.length; c++) {
        if (rowCells[c]) curBlock.cells[c] = curBlock.cells[c] ? `${curBlock.cells[c]} ${rowCells[c]}` : rowCells[c];
      }
      if (hasNumericTrigger) curBlock.hasTrigger = true;
    }
  }
  if (curBlock) itemBlocks.push(curBlock);

  const totalCells = new Array(invHeaders.length).fill("");
  if (totalRow) {
    for (const it of totalRow.items) {
      const idx = nearestColIndex(it.x, invColStarts);
      totalCells[idx] = totalCells[idx] ? `${totalCells[idx]} ${it.text.trim()}` : it.text.trim();
    }
  }

  const footerText = footerRows.map((r) => r.text).join(" ").trim();

  return {
    customerHeading: "Customer Address",
    customerLines: custLines,
    returnHeading: "If undelivered, return to:",
    returnLines: retLines,
    prodHeaders,
    prodDataRows,
    invoiceTitle: titleText,
    invoiceCopy: copyText,
    billToLines,
    sellerLines,
    orderMetaPairs,
    invHeaders,
    itemBlocks,
    totalCells,
    footerText,
  };
}

// Measures & optionally renders the structured Meesho vector text blocks for a given scaleFactor.
function layoutAndRenderBlocks(data, printableBox, scaleFactor = 1.0, emit = false) {
  const cmds = [];
  const drawText = (text, x, y, size, bold = false) => {
    if (!emit || !text) return;
    const font = bold ? "/F_HB" : "/F_H";
    cmds.push(`q BT ${font} ${formatNumber(size)} Tf 0 0 0 rg ${formatNumber(x)} ${formatNumber(y)} Td (${escapePdfText(text)}) Tj ET Q`);
  };
  const drawRightText = (text, rightX, y, size, bold = false) => {
    if (!emit || !text) return;
    const w = estimateTextWidth(text, size, bold);
    drawText(text, rightX - w, y, size, bold);
  };
  const drawLine = (x1, y1, x2, y2, width = 0.55) => {
    if (!emit) return;
    cmds.push(`q ${formatNumber(width)} w 0 G ${formatNumber(x1)} ${formatNumber(y1)} m ${formatNumber(x2)} ${formatNumber(y2)} l S Q`);
  };

  const W = printableBox.w;
  const X0 = printableBox.x;
  const X1 = X0 + W;
  const sf = scaleFactor;

  // --- SECTION 1: Customer Address (left) & Return Address (right) ---
  const colGap = 8;
  const colW = (W - colGap) / 2;
  const addrHeadSz = 8.4 * sf;
  const addrNameSz = 8.8 * sf;
  const addrBodySz = 7.6 * sf;
  const addrLead = 9.4 * sf;

  const custWrapped = [];
  data.customerLines.forEach((line, idx) => {
    const isName = idx === 0;
    const sz = isName ? addrNameSz : addrBodySz;
    for (const wl of wrapText(line, colW - 2, sz, isName)) custWrapped.push({ text: wl, size: sz, bold: isName });
  });
  const retWrapped = [];
  data.returnLines.forEach((line) => {
    for (const wl of wrapText(line, colW - 2, addrBodySz, false)) retWrapped.push({ text: wl, size: addrBodySz, bold: false });
  });

  const sec1H = 11 * sf + Math.max(custWrapped.length, retWrapped.length) * addrLead + 4;

  // --- SECTION 3A: Product Details ---
  const pdTitleSz = 7.6 * sf;
  const pdHeadSz = 6.8 * sf;
  const pdBodySz = 7.0 * sf;
  // Column proportions for SKU, Size, Qty, Color, Order No.
  const pdColRatios = data.prodHeaders.length === 5 ? [0.29, 0.13, 0.07, 0.12, 0.39] : data.prodHeaders.map(() => 1 / data.prodHeaders.length);
  const pdColX = [];
  let px = X0 + 2;
  for (let i = 0; i < pdColRatios.length; i++) {
    pdColX.push({ x: px, w: (W - 4) * pdColRatios[i] - 3 });
    px += (W - 4) * pdColRatios[i];
  }
  const pdWrappedRows = data.prodDataRows.map((row) => {
    const cellLines = row.map((cell, c) => wrapText(cell, pdColX[c].w, pdBodySz, false));
    const maxLines = Math.max(1, ...cellLines.map((l) => l.length));
    return { cellLines, maxLines };
  });
  const sec3ProdH = 10 * sf + 9 * sf + pdWrappedRows.reduce((s, r) => s + r.maxLines * (8.5 * sf), 0) + 4;

  // --- SECTION 3B: Tax Invoice / Bill of Supply ---
  const invTitleSz = 7.2 * sf;
  const invMetaSz = 6.1 * sf;
  const invMetaLead = 7.4 * sf;
  const invTblHeadSz = 6.0 * sf;
  const invTblBodySz = 6.0 * sf;
  const invTblLead = 7.3 * sf;
  const invFootSz = 5.2 * sf;
  const invFootLead = 6.3 * sf;

  const billW = W * 0.44;
  const sellW = W * 0.54;
  const billWrapped = data.billToLines.flatMap((l) => wrapText(l, billW - 8, invMetaSz, false));
  const sellWrapped = [];
  data.sellerLines.forEach((l, idx) => {
    const bold = idx === 0;
    for (const wl of wrapText(l, sellW - 4, invMetaSz, bold)) sellWrapped.push({ text: wl, bold });
  });
  for (const pair of data.orderMetaPairs) {
    for (const wl of wrapText(pair, sellW - 4, invMetaSz, false)) sellWrapped.push({ text: wl, bold: false });
  }
  const partyH = 9 * sf + Math.max(billWrapped.length, sellWrapped.length) * invMetaLead + 3;

  // Dynamic column widths for 5-col vs 8-col invoice table
  const hasHsn = data.invHeaders.some((h) => /^HSN$/i.test(h));
  const invColRatios = hasHsn
    ? [0.24, 0.08, 0.05, 0.13, 0.10, 0.13, 0.14, 0.13] // 8 cols
    : [0.43, 0.08, 0.17, 0.15, 0.17]; // 5 cols
  const invCols = [];
  let ix = X0 + 2;
  for (let i = 0; i < data.invHeaders.length; i++) {
    const ratio = invColRatios[i] ?? (1 / data.invHeaders.length);
    const cw = (W - 4) * ratio;
    const isQty = /^Qty$/i.test(data.invHeaders[i]);
    invCols.push({ x: ix, w: cw - 2, right: ix + cw - 2, alignRight: !isQty && i >= (hasHsn ? 2 : 1) });
    ix += cw;
  }

  const invHeaderLines = data.invHeaders.map((h, c) => wrapText(h, invCols[c].w, invTblHeadSz, true));
  const invHeaderMaxLines = Math.max(1, ...invHeaderLines.map((l) => l.length));
  const invHeaderH = invHeaderMaxLines * invTblLead + 3;

  const invRowLayouts = data.itemBlocks.map((blk) => {
    const cellLines = blk.cells.map((cell, c) => wrapText(cell, invCols[c].w, invTblBodySz, false));
    const maxLines = Math.max(1, ...cellLines.map((l) => l.length));
    return { cellLines, maxLines, h: maxLines * invTblLead + 2.5 };
  });

  const totalH = 9.5 * sf;
  const footWrapped = data.footerText ? wrapText(data.footerText, W - 4, invFootSz, false) : [];
  const footH = footWrapped.length ? footWrapped.length * invFootLead + 3 : 0;

  const sec3InvH = 11 * sf + partyH + invHeaderH + invRowLayouts.reduce((s, r) => s + r.h, 0) + totalH + footH + 4;
  const sec3H = sec3ProdH + sec3InvH;

  if (!emit) {
    return { sec1H, sec3H, sec3ProdH, sec3InvH };
  }

  // --- RENDERING ---
  // Section 1: Customer & Return Address
  let yTop = printableBox.y + printableBox.h;
  const sec1Bottom = yTop - sec1H;
  drawText(data.customerHeading, X0 + 2, yTop - 9 * sf, addrHeadSz, true);
  drawText(data.returnHeading, X0 + colW + colGap + 2, yTop - 9 * sf, addrHeadSz, true);

  let cy = yTop - 9 * sf - addrLead;
  for (const l of custWrapped) {
    drawText(l.text, X0 + 2, cy, l.size, l.bold);
    cy -= addrLead;
  }
  let ry = yTop - 9 * sf - addrLead;
  for (const l of retWrapped) {
    drawText(l.text, X0 + colW + colGap + 2, ry, l.size, l.bold);
    ry -= addrLead;
  }
  drawLine(X0 + colW + colGap / 2, sec1Bottom + 2, X0 + colW + colGap / 2, yTop, 0.5);
  drawLine(X0, sec1Bottom, X1, sec1Bottom, 0.7);

  // Section 3: Product Details + Tax Invoice (anchored at bottom of printableBox)
  let y3 = printableBox.y + sec3H;
  drawLine(X0, y3, X1, y3, 0.7);

  // Product Details
  y3 -= 9.5 * sf;
  drawText("Product Details", X0 + 2, y3, pdTitleSz, true);
  y3 -= 8.8 * sf;
  data.prodHeaders.forEach((h, c) => drawText(h, pdColX[c].x, y3, pdHeadSz, true));
  for (const r of pdWrappedRows) {
    y3 -= 8.5 * sf;
    r.cellLines.forEach((lines, c) => {
      lines.forEach((ln, li) => drawText(ln, pdColX[c].x, y3 - li * (8.5 * sf), pdBodySz, false));
    });
    y3 -= (r.maxLines - 1) * (8.5 * sf);
  }
  y3 -= 3;
  drawLine(X0, y3, X1, y3, 0.7);

  // Tax Invoice Title
  y3 -= 9.5 * sf;
  drawText(data.invoiceTitle, X0 + 2, y3, invTitleSz, true);
  drawRightText(data.invoiceCopy, X1 - 2, y3, invFootSz, false);
  y3 -= 3;
  drawLine(X0, y3, X1, y3, 0.5);

  // Party & Order Block
  const partyTop = y3;
  const partyBottom = partyTop - partyH;
  drawText("BILL TO / SHIP TO", X0 + 2, partyTop - 8 * sf, invMetaSz, true);
  let by = partyTop - 8 * sf - invMetaLead;
  for (const l of billWrapped) {
    drawText(l, X0 + 2, by, invMetaSz, false);
    by -= invMetaLead;
  }
  let sy = partyTop - 8 * sf;
  for (const l of sellWrapped) {
    drawText(l.text, X0 + billW + 6, sy, invMetaSz, l.bold);
    sy -= invMetaLead;
  }
  drawLine(X0 + billW + 2, partyBottom, X0 + billW + 2, partyTop, 0.45);
  drawLine(X0, partyBottom, X1, partyBottom, 0.55);

  // Invoice Table Header
  let ty = partyBottom - invTblLead;
  invHeaderLines.forEach((lines, c) => {
    lines.forEach((ln, li) => {
      const ly = ty - li * invTblLead;
      if (invCols[c].alignRight) drawRightText(ln, invCols[c].right, ly, invTblHeadSz, true);
      else drawText(ln, invCols[c].x, ly, invTblHeadSz, true);
    });
  });
  ty = partyBottom - invHeaderH;
  drawLine(X0, ty, X1, ty, 0.5);

  // Invoice Table Rows
  for (const r of invRowLayouts) {
    const rowTop = ty;
    let ly = rowTop - invTblLead;
    r.cellLines.forEach((lines, c) => {
      lines.forEach((ln, li) => {
        if (invCols[c].alignRight) drawRightText(ln, invCols[c].right, ly - li * invTblLead, invTblBodySz, false);
        else drawText(ln, invCols[c].x, ly - li * invTblLead, invTblBodySz, false);
      });
    });
    ty = rowTop - r.h;
    drawLine(X0, ty, X1, ty, 0.35);
  }

  // Total Row
  const totY = ty - 7.5 * sf;
  data.totalCells.forEach((cell, c) => {
    if (!cell) return;
    if (invCols[c].alignRight) drawRightText(cell, invCols[c].right, totY, invTblBodySz + 0.4, true);
    else drawText(cell, invCols[c].x, totY, invTblBodySz + 0.4, true);
  });
  ty -= totalH;
  drawLine(X0, ty, X1, ty, 0.55);

  // Footer Note
  let fy = ty - invFootLead - 1;
  for (const l of footWrapped) {
    drawText(l, X0 + 2, fy, invFootSz, false);
    fy -= invFootLead;
  }

  return { sec1H, sec3H, cmds };
}

/**
 * Computes the complete Meesho Smart Enlarge & Fit thermal layout:
 * - Row 1: Enlarged, crisp vector Customer Address & Return Address (auto-height)
 * - Row 2: Original Courier & Barcode Form XObject (moderately sized, untouched barcodes)
 * - Row 3: Enlarged, crisp vector Product Details & Tax Invoice / Bill of Supply
 */
export function buildMeeshoVectorLayout(interpreted, regions, printableBox) {
  const data = extractMeeshoStructuredData(interpreted, regions);
  if (!data.customerLines.length || !data.returnLines.length) return null;

  const bBox = regions.courierBarcodes;
  const bW = bBox[2] - bBox[0];
  const bH = bBox[3] - bBox[1];
  const rowGap = 5;

  // Try scale factors from 1.04 down to 0.72 so everything fits cleanly with
  // a comfortable Courier & Barcode height (at least 115 pt, max ~0.62x source).
  let chosen = null;
  for (const sf of [1.04, 1.0, 0.94, 0.88, 0.82, 0.76]) {
    const m = layoutAndRenderBlocks(data, printableBox, sf, false);
    const availH2 = printableBox.h - m.sec1H - m.sec3H - 2 * rowGap;
    if (availH2 >= Math.min(130, bH * 0.48)) {
      chosen = { sf, m, availH2 };
      break;
    }
  }
  if (!chosen) return null;

  const { sf, m, availH2 } = chosen;
  const rendered = layoutAndRenderBlocks(data, printableBox, sf, true);

  // Moderately size Courier & Barcode section (never bloated, never clipped)
  const s2 = Math.min(printableBox.w / bW, availH2 / bH, 0.62);
  const placedBW = bW * s2;
  const placedBH = bH * s2;
  const row2CenterSpace = availH2 - placedBH;
  const bX = printableBox.x + (printableBox.w - placedBW) / 2;
  const bY = printableBox.y + m.sec3H + rowGap + row2CenterSpace / 2;

  return {
    courierRegion: bBox,
    courierPlacement: { scale: s2, x: bX, y: bY, w: placedBW, h: placedBH },
    vectorCommands: rendered.cmds,
    scaleFactor: sf,
  };
}
