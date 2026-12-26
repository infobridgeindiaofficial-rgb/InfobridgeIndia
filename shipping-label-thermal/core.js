// Thermal Shipping Label Generator — engine.
// Runs entirely client-side (or under Node for testing):
// - Preserves vector text, fonts, 1D barcodes, and 2D codes with zero rasterization.
// - Generates 1 shipping label per PDF page at exact physical millimetre dimensions.
// - Supports Auto Detect, Meesho, Flipkart, and Amazon with Smart Enlarge & Fit,
//   Proportional Fit, and Original Size modes.

import { identifyCourier, compareCouriers, UNKNOWN_COURIER } from "../shipping-label-4in1/couriers.js";
import { buildMeeshoVectorLayout } from "./meesho-optimizer.js";
import {
  parsePdfDocument,
  getPageCount,
  sourcePageGeometry,
  readPageContentString,
  interpretPage,
  findText,
  embedRegionAsForm,
  embedFullPageAsForm,
  createBuilder,
  writePdf,
  formatNumber,
} from "./pdf-lowlevel.js";

export { getPageCount, parsePdfDocument };

export const MM_TO_PT = 72 / 25.4;

export const THERMAL_PRESETS = {
  "100x150": { id: "100x150", label: "100 × 150 mm (Default)", widthMm: 100, heightMm: 150 },
  "101.6x152.4": { id: "101.6x152.4", label: "101.6 × 152.4 mm (4 × 6 in)", widthMm: 101.6, heightMm: 152.4 },
  "100x100": { id: "100x100", label: "100 × 100 mm", widthMm: 100, heightMm: 100 },
  "75x100": { id: "75x100", label: "75 × 100 mm", widthMm: 75, heightMm: 100 },
};

export const ADJUSTMENT_MODES = ["smart", "proportional", "original"];
export const MARKETPLACES = ["auto", "meesho", "flipkart", "amazon"];

export function mmToPt(mm) {
  return mm * MM_TO_PT;
}

export function resolveStickerSize({ preset = "100x150", widthMm, heightMm } = {}) {
  if (preset && preset !== "custom" && THERMAL_PRESETS[preset]) {
    const p = THERMAL_PRESETS[preset];
    return {
      preset: p.id,
      widthMm: p.widthMm,
      heightMm: p.heightMm,
      widthPt: mmToPt(p.widthMm),
      heightPt: mmToPt(p.heightMm),
    };
  }
  const w = Number(widthMm);
  const h = Number(heightMm);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w < 20 || w > 500 || h < 20 || h > 500) {
    throw Object.assign(new Error("Custom sticker dimensions must be between 20 mm and 500 mm."), { code: "INVALID_DIMENSIONS" });
  }
  return {
    preset: "custom",
    widthMm: w,
    heightMm: h,
    widthPt: mmToPt(w),
    heightPt: mmToPt(h),
  };
}

function glyphsToText(glyphs) {
  let out = "";
  let lastY = null;
  for (const g of glyphs) {
    if (lastY !== null && Math.abs(g.y - lastY) > 3) out += "\n";
    out += g.ch;
    lastY = g.y;
  }
  return out;
}

const amazonShipping = /Ship\s+To\s*:|Shipping\s+Service\s*:|\bAWB\s*(?:No|Number|#|:|\d{8,})|Tracking\s*(?:ID|No|Number)|Delivery\s+Station|Easy\s+Ship|Amazon\s+Transportation/i;
const amazonOrder = /\b\d{3}\s*-\s*\d{7}\s*-\s*\d{7}\b/;
const amazonInvoice = /Tax\s+Invoice\s*\/\s*Bill\s+of\s+Supply\s*\/\s*Cash\s+Memo/i;

// Analyze a normalized thumbnail only. Never use its bounds for printing.
function amazonLayout(ctx) {
  const { data } = ctx.getImageData(0, 0, 600, 850);
  const dark = (x, y) => data[4 * (600 * y + x) + 1] < 170;
  function rows(x, end, top, bottom, matches) {
    let count = 0;
    for (let y = top; y < bottom; y++) {
      let edges = 0, ink = 0;
      for (let i = x; i < end; i++) {
        if (dark(i, y)) ink++;
        if (dark(i, y) !== dark(i + 1, y)) edges++;
      }
      if (matches(edges, ink)) count++;
    }
    return count;
  }
  // Long runs of aligned bars, a stack of routing boxes and four matrix codes.
  const bars = rows(10, 305, 0, 165, (edges, ink) => edges >= 42 && ink > 60);
  const rules = (x, end, top, bottom) =>
    rows(x, end, top, bottom, (_, ink) => ink > (end - x) * 0.8);
  // Amazon exports vary in padding and routing-box width. Search nearby
  // positions, keeping all four matrix windows aligned as a single row.
  if (bars >= 35 &&
      [280, 300, 320, 340, 360, 380].some(x => rules(x, x + 75, 5, 260) >= 8) &&
      [0, 20, 40, 60].some(dx => [45, 165, 285, 405].every(x =>
        rows(x + dx, x + dx + 100, 340, 530, edges => edges >= 9) >= 42))) {
    return "shipping";
  }
  // Raster invoices: Amazon smile below the wordmark, right-hand heading,
  // item table and separate payment grid. Keep ambiguous or combined pages.
  if (bars > 10 || rules(50, 550, 395, 620) < 4 || rules(50, 550, 625, 680) < 2) return;
  const textRow = edges => edges > 25;
  if (rows(40, 230, 0, 36, textRow) < 5 || rows(300, 565, 0, 55, textRow) < 5) return;
  let orange = 0;
  for (let y = 28; y < 60; y++) {
    for (let x = 65; x < 155; x++) {
      const i = 4 * (600 * y + x);
      if (data[i] > 210 && data[i + 1] > 90 && data[i + 1] < 200 && data[i + 2] < 85) orange++;
    }
  }
  if (orange > 40) return "invoice";
}

// PDF.js follows nested forms that the lightweight top-level interpreter skips.
async function openAmazonScan(bytes) {
  const browser = typeof window !== "undefined";
  const pdf = browser ? await import("../vendor/pdf.js") : await import("pdfjs-dist/legacy/build/pdf.mjs");
  if (browser) pdf.GlobalWorkerOptions.workerSrc = new URL("../vendor/pdf.worker.min.js", import.meta.url).href;
  return pdf.getDocument({ data: new Uint8Array(bytes), isEvalSupported: false, verbosity: 0 }).promise;
}

async function scanAmazonPage(doc, number) {
  const page = await doc.getPage(number);
  try {
    const text = (await page.getTextContent()).items.map(item => item.str).join(" ");
    if (isAmazonInvoiceOnlyText(text) || amazonShipping.test(text)) return { text };
    const view = page.getViewport({ scale: 1 });
    const { context } = doc.canvasFactory.create(600, 850);
    await page.render({ canvasContext: context, viewport: view,
      transform: [600 / view.width, 0, 0, 850 / view.height, 0, 0] }).promise;
    return { text, layout: amazonLayout(context) };
  } finally {
    page.cleanup();
  }
}


export function isAmazonInvoiceOnlyText(text) {
  const norm = String(text || "").normalize("NFKC");
  const hasInvoiceHeader = amazonInvoice.test(norm)
    || (/Sold\s+By\s*:/i.test(norm) && /Billing\s+Address\s*:/i.test(norm) && /Invoice\s+(?:Number|No|Details)/i.test(norm));
  if (!hasInvoiceHeader) return false;
  return !amazonShipping.test(norm);
}

export function detectMarketplaceFromText(text) {
  const norm = String(text || "").normalize("NFKC");
  if (/\bflipkart\b/i.test(norm) || (/\be-?kart\b/i.test(norm) && /Not\s+for\s+resale|Printed\s+at/i.test(norm))) {
    return "flipkart";
  }
  if (/\bmeesho\b|\bvalmo\b/i.test(norm)
    || (/Customer\s+Address/i.test(norm) && /If\s+undelivered/i.test(norm) && /Product\s+Details/i.test(norm))) {
    return "meesho";
  }
  if (/\bamazon\b/i.test(norm) || amazonOrder.test(norm)) {
    return "amazon";
  }
  return "unknown";
}

// Computes tight bounding box of all real painted elements on the page,
// ignoring full-page background rectangles.
export function computeContentBounds(page, pageBox, pad = 4) {
  const [px0, py0, px1, py1] = pageBox;
  const pw = px1 - px0;
  const ph = py1 - py0;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of page.paints) {
    const b = p.box;
    if (!b) continue;
    const bw = b[2] - b[0];
    const bh = b[3] - b[1];
    if (bw >= pw * 0.95 && bh >= ph * 0.95) continue; // skip full-page background rect
    if (bw <= 0 && bh <= 0) continue;
    x0 = Math.min(x0, b[0]);
    y0 = Math.min(y0, b[1]);
    x1 = Math.max(x1, b[2]);
    y1 = Math.max(y1, b[3]);
  }
  if (!Number.isFinite(x0) || x1 <= x0 || y1 <= y0) return [...pageBox];
  return [
    Math.max(px0, x0 - pad),
    Math.max(py0, y0 - pad),
    Math.min(px1, x1 + pad),
    Math.min(py1, y1 + pad),
  ];
}

function tightBoundsInBox(paints, box, pad = 2) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of paints) {
    const b = p.box;
    if (!b) continue;
    // Only consider paints whose center or bulk is inside box
    const cx = (b[0] + b[2]) / 2;
    const cy = (b[1] + b[3]) / 2;
    if (cx < box[0] || cx > box[2] || cy < box[1] || cy > box[3]) continue;
    // Skip long outer border lines that span far outside the box
    if (b[2] - b[0] > (box[2] - box[0]) * 1.15 || b[3] - b[1] > (box[3] - box[1]) * 1.15) continue;
    x0 = Math.min(x0, b[0]);
    y0 = Math.min(y0, b[1]);
    x1 = Math.max(x1, b[2]);
    y1 = Math.max(y1, b[3]);
  }
  if (!Number.isFinite(x0) || x1 <= x0 || y1 <= y0) return null;
  return [
    Math.max(box[0], x0 - pad),
    Math.max(box[1], y0 - pad),
    Math.min(box[2], x1 + pad),
    Math.min(box[3], y1 + pad),
  ];
}

// Reuses the validated Flipkart border-rule cropping logic on an already-interpreted page.
export function detectFlipkartRegionFromPage(page, pageBox, rotate) {
  if (rotate !== 0) return null;
  const ekart = findText(page.glyphs, "E-Kart Logistics");
  const notForResale = findText(page.glyphs, "Not for resale.");
  const printedAt = findText(page.glyphs, "Printed at");
  const routing = findText(page.glyphs, "AWB No") || findText(page.glyphs, "HBD:") || findText(page.glyphs, "CPD:");
  if (!ekart || !notForResale || !printedAt || !routing) return null;
  const taxInvoice = findText(page.glyphs, "Tax Invoice");

  const t = 2.5;
  const horizontal = page.fills.filter((r) => r.y1 - r.y0 <= t && r.x1 - r.x0 >= 40);
  const vertical = page.fills.filter((r) => r.x1 - r.x0 <= t && r.y1 - r.y0 >= 40);
  const under = (r, g) => r.x0 - 1 <= g.x && g.x <= r.x1 + 1;
  const footerY = Math.min(notForResale.y, printedAt.y);
  const bottom = horizontal.filter((r) => under(r, notForResale) && r.y1 <= footerY && r.y1 >= footerY - 40).sort((p, q) => q.y1 - p.y1)[0];
  const top = horizontal.filter((r) => under(r, ekart) && r.y0 >= ekart.y && r.y0 <= ekart.y + 60).sort((p, q) => p.y0 - q.y0)[0];
  if (!bottom || !top) return null;

  let x0 = Math.min(bottom.x0, top.x0), x1 = Math.max(bottom.x1, top.x1);
  for (const v of vertical) {
    const spans = v.y0 <= bottom.y1 + t && v.y1 >= top.y0 - t;
    if (spans && Math.abs(v.x0 - x0) <= 2 * t) x0 = Math.min(x0, v.x0);
    if (spans && Math.abs(v.x1 - x1) <= 2 * t) x1 = Math.max(x1, v.x1);
  }
  const region = [x0 - 1, bottom.y0 - 1, x1 + 1, top.y1 + 1];
  const inside = (g) => g.x >= region[0] && g.x <= region[2] && g.y >= region[1] && g.y <= region[3];
  if (![ekart, notForResale, printedAt, routing].every(inside)) return null;
  if (taxInvoice && taxInvoice.y + taxInvoice.size >= region[1]) return null;
  const w = region[2] - region[0], h = region[3] - region[1];
  if (w < 100 || h < 150 || region[0] < pageBox[0] - 1 || region[1] < pageBox[1] - 1 || region[2] > pageBox[2] + 1 || region[3] > pageBox[3] + 1) return null;
  return region;
}

// Detects Meesho's 5 structural regions on an A4 page so Smart Enlarge & Fit
// can reflow Customer/Return Address, Courier/Barcodes, Product Details, and Tax Invoice.
export function detectMeeshoRegions(page, pageBox, rotate) {
  if (rotate !== 0) return null;
  const { glyphs, strokes, fills, paints } = page;
  const cust = findText(glyphs, "Customer Address");
  const ret = findText(glyphs, "If undelivered");
  const prod = findText(glyphs, "Product Details");
  const inv = findText(glyphs, "TAX INVOICE") || findText(glyphs, "BILL OF SUPPLY");
  if (!cust || !ret || !prod || !inv) return null;

  const lines = [...strokes, ...fills];
  // Vertical divider between left address column and right courier/barcode column
  const vDiv = lines
    .filter((r) => r.x1 - r.x0 <= 4 && r.y1 - r.y0 >= 120 && r.x0 >= cust.x + 120 && r.x0 <= 380 && r.y1 >= cust.y - 10)
    .sort((a, b) => (b.y1 - b.y0) - (a.y1 - a.y0))[0];
  if (!vDiv) return null;
  const divX = (vDiv.x0 + vDiv.x1) / 2;

  // Horizontal divider between Customer Address and Return Address
  const retDiv = lines
    .filter((r) => r.y1 - r.y0 <= 4 && r.x1 - r.x0 >= 100 && r.x0 <= cust.x + 10 && r.x1 <= divX + 5 && r.y0 > ret.y + 4 && r.y1 < cust.y - 5)
    .sort((a, b) => a.y0 - b.y0)[0];
  const returnDivY = retDiv ? (retDiv.y0 + retDiv.y1) / 2 : ret.y + ret.size + 6;

  // Horizontal divider between Shipping Label top and Product Details
  const foldLine = lines
    .filter((r) => r.y1 - r.y0 <= 4 && r.x1 - r.x0 >= 250 && r.y0 > prod.y + 4 && r.y1 < prod.y + 35)
    .sort((a, b) => a.y0 - b.y0)[0];
  const foldY = foldLine ? (foldLine.y0 + foldLine.y1) / 2 : prod.y + prod.size + 6;

  // Boundary between Product Details and Tax Invoice
  const invHeaderY = inv.y + inv.size + 8;
  if (!(foldY > invHeaderY && returnDivY > foldY)) return null;

  const contentBounds = computeContentBounds(page, pageBox, 3);
  const [leftX, bottomY, rightX, topY] = contentBounds;

  const customer = tightBoundsInBox(paints, [leftX, returnDivY + 1, divX - 1.5, topY], 2);
  const returnAddr = tightBoundsInBox(paints, [leftX, foldY + 1, divX - 1.5, returnDivY - 1], 2);
  const courierBarcodes = tightBoundsInBox(paints, [divX + 1.5, foldY + 1, rightX, topY], 2);
  const productDetails = tightBoundsInBox(paints, [leftX, invHeaderY + 1, rightX, foldY - 1], 2);
  const taxInvoice = tightBoundsInBox(paints, [leftX, bottomY, rightX, invHeaderY - 1], 2);

  if (!customer || !returnAddr || !courierBarcodes || !productDetails || !taxInvoice) return null;
  return { customer, returnAddr, courierBarcodes, productDetails, taxInvoice, contentBounds };
}

export function computeUniformPlacement(effW, effH, box) {
  const scale = Math.min(box.w / effW, box.h / effH);
  const placedW = effW * scale;
  const placedH = effH * scale;
  return {
    scale,
    placedW,
    placedH,
    offX: box.x + (box.w - placedW) / 2,
    offY: box.y + (box.h - placedH) / 2,
  };
}

// Computes the 3-row thermal layout for Meesho:
// Row 1: Customer Address (left) + Return Address (right)
// Row 2: Courier + Codes + 2D Barcode + 1D AWB Barcode (full width, enlarged)
// Row 3: Product Details + Tax Invoice (bottom)
export function computeMeeshoThermalLayout(regions, printableBox) {
  const { customer, returnAddr, courierBarcodes, productDetails, taxInvoice } = regions;
  const size = (r) => ({ w: r[2] - r[0], h: r[3] - r[1] });
  const cSz = size(customer);
  const rSz = size(returnAddr);
  const bSz = size(courierBarcodes);
  const pSz = size(productDetails);
  const iSz = size(taxInvoice);

  const rowGap = 7;
  const colGap = 6;
  const invGap = 4;

  // Row 1: Customer + Return side by side
  const s1MaxW = (printableBox.w - colGap) / (cSz.w + rSz.w);
  const s1MaxH = (printableBox.h * 0.28) / Math.max(cSz.h, rSz.h);
  const s1 = Math.min(s1MaxW, s1MaxH);
  const row1H = Math.max(cSz.h, rSz.h) * s1;

  // Row 3: Product Details + Tax Invoice stacked
  const w3 = Math.max(pSz.w, iSz.w);
  const h3Raw = pSz.h + iSz.h;
  const s3MaxW = printableBox.w / w3;
  const s3MaxH = (printableBox.h * 0.45 - invGap) / h3Raw;
  const s3 = Math.min(s3MaxW, s3MaxH);
  const row3H = h3Raw * s3 + invGap;

  // Row 2: Courier + Barcodes full width
  const availH2 = printableBox.h - row1H - row3H - 2 * rowGap;
  if (availH2 < 50) return null;
  const s2 = Math.min(printableBox.w / bSz.w, availH2 / bSz.h);

  // Only use 3-row reflow if it genuinely enlarges the barcode/shipping section
  // compared to simple proportional fit of the whole content.
  const fullW = regions.contentBounds[2] - regions.contentBounds[0];
  const fullH = regions.contentBounds[3] - regions.contentBounds[1];
  const propScale = Math.min(printableBox.w / fullW, printableBox.h / fullH);
  if (s2 <= propScale * 1.05) return null;

  const actualH2 = bSz.h * s2;
  const totalUsedH = row1H + rowGap + actualH2 + rowGap + row3H;
  const topY = printableBox.y + printableBox.h - Math.max(0, (printableBox.h - totalUsedH) / 2);

  const row1Y = topY - row1H;
  const row1TotalW = (cSz.w + rSz.w) * s1 + colGap;
  const row1StartX = printableBox.x + (printableBox.w - row1TotalW) / 2;

  const row2Y = row1Y - rowGap - actualH2;
  const row2W = bSz.w * s2;
  const row2X = printableBox.x + (printableBox.w - row2W) / 2;

  const prodH = pSz.h * s3;
  const prodW = pSz.w * s3;
  const prodY = row2Y - rowGap - prodH;
  const prodX = printableBox.x + (printableBox.w - prodW) / 2;

  const invH = iSz.h * s3;
  const invW = iSz.w * s3;
  const invY = prodY - invGap - invH;
  const invX = printableBox.x + (printableBox.w - invW) / 2;

  return {
    s1, s2, s3, propScale,
    placements: [
      { key: "customer", region: customer, scale: s1, x: row1StartX, y: row1Y + (row1H - cSz.h * s1) },
      { key: "returnAddr", region: returnAddr, scale: s1, x: row1StartX + cSz.w * s1 + colGap, y: row1Y + (row1H - rSz.h * s1) },
      { key: "courierBarcodes", region: courierBarcodes, scale: s2, x: row2X, y: row2Y },
      { key: "productDetails", region: productDetails, scale: s3, x: prodX, y: prodY },
      { key: "taxInvoice", region: taxInvoice, scale: s3, x: invX, y: invY },
    ],
    dividers: [
      { x1: row1StartX + cSz.w * s1 + colGap / 2, y1: row1Y, x2: row1StartX + cSz.w * s1 + colGap / 2, y2: topY },
      { x1: printableBox.x, y1: row1Y - rowGap / 2, x2: printableBox.x + printableBox.w, y2: row1Y - rowGap / 2 },
      { x1: printableBox.x, y1: row2Y - rowGap / 2, x2: printableBox.x + printableBox.w, y2: row2Y - rowGap / 2 },
    ],
  };
}

/**
 * Builds a thermal shipping-label PDF (1 label per page at exact physical mm dimensions).
 *
 * @param {{name:string, bytes:Uint8Array|ArrayBuffer, pageIndices?:number[], couriers?:string[]}[]} files
 * @param {{
 *   preset?: string,
 *   widthMm?: number,
 *   heightMm?: number,
 *   marketplace?: "auto"|"meesho"|"flipkart"|"amazon",
 *   mode?: "smart"|"proportional"|"original",
 *   groupByCourier?: boolean,
 *   excludeAmazonInvoices?: boolean,
 *   marginMm?: number,
 *   onProgress?: (current:number, total:number)=>void
 * }} [opts]
 */
export async function buildThermalPdf(files, opts = {}) {
  if (!files || !files.length) {
    throw Object.assign(new Error("Add at least one shipping-label PDF first."), { code: "NO_FILES" });
  }

  const sticker = resolveStickerSize({ preset: opts.preset || "100x150", widthMm: opts.widthMm, heightMm: opts.heightMm });
  const mode = ADJUSTMENT_MODES.includes(opts.mode) ? opts.mode : "smart";
  const requestedMarketplace = MARKETPLACES.includes(opts.marketplace) ? opts.marketplace : "auto";
  const groupByCourier = Boolean(opts.groupByCourier);
  const excludeAmazonInvoices = opts.excludeAmazonInvoices !== false;
  const marginPt = mode === "original" ? 0 : mmToPt(opts.marginMm ?? 2.5);
  const printableBox = {
    x: marginPt,
    y: marginPt,
    w: Math.max(20, sticker.widthPt - 2 * marginPt),
    h: Math.max(20, sticker.heightPt - 2 * marginPt),
  };

  const rawSlips = [];
  for (const file of files) {
    let doc;
    try {
      doc = await parsePdfDocument(file.bytes);
    } catch (err) {
      throw Object.assign(new Error(`"${file.name}": ${err.message}`), { code: err.code || "PARSE_ERROR" });
    }
    if (file.pageIndices !== undefined && (!Array.isArray(file.pageIndices) || file.pageIndices.some(i => !Number.isInteger(i) || i < 0 || i >= doc.pages.length))) {
      throw Object.assign(new Error(`"${file.name}": Invalid label page selection.`), { code: "INVALID_SELECTION" });
    }

    const filePages = [];
    let scan;
    for (const [pageIndex, page] of doc.pages.entries()) {
      if (file.pageIndices && !file.pageIndices.includes(pageIndex)) continue;
      const geom = sourcePageGeometry(doc.objects, page.dict);
      const content = await readPageContentString(doc, page.dict);
      const interpreted = content ? await interpretPage(doc, page.dict, content) : { glyphs: [], fills: [], strokes: [], paints: [] };
      const text = glyphsToText(interpreted.glyphs);
      let detected = detectMarketplaceFromText(text);
      let evidence = text, layout;
      if ((requestedMarketplace === "auto" || requestedMarketplace === "amazon") &&
          detected === "unknown" && !text.trim() && interpreted.paints.length) {
        try {
          scan ??= openAmazonScan(file.bytes);
          ({ text: evidence, layout } = await scanAmazonPage(await scan, pageIndex + 1));
        } catch {
          // A failed optional scan must leave the original page printable.
        }
      }
      const order = evidence.match(amazonOrder)?.[0].replace(/\s/g, "");
      const isInvoiceOnly = layout === "invoice" || isAmazonInvoiceOnlyText(evidence);
      if (detected === "unknown" && (layout || amazonInvoice.test(evidence) ||
          detectMarketplaceFromText(evidence) === "amazon")) detected = "amazon";
      const effectiveMarketplace = requestedMarketplace === "auto" ? detected : requestedMarketplace;
      const isAmazonLabel = effectiveMarketplace === "amazon" && !isInvoiceOnly &&
        (layout === "shipping" || amazonShipping.test(evidence));
      const courier = file.couriers?.[pageIndex] || identifyCourier(text).courier || UNKNOWN_COURIER;
      filePages.push({
        fileName: file.name,
        pageIndex,
        sourceCtx: doc,
        pageDict: page.dict,
        geom,
        content,
        interpreted,
        text,
        detectedMarketplace: detected,
        effectiveMarketplace,
        isInvoiceOnly,
        isAmazonLabel,
        order,
        courier,
      });
    }

    if (scan) await scan.then(doc => doc.destroy()).catch(() => {});
    // Image-only labels may have no readable order ID. Limit pairing to this upload.
    const labels = filePages.filter(p => p.isAmazonLabel);
    const orders = new Set(labels.map(p => p.order));
    for (const p of filePages) {
      if (excludeAmazonInvoices && labels.length && p.isInvoiceOnly && p.effectiveMarketplace === "amazon" &&
          (!p.order || orders.has(undefined) || orders.has(p.order))) {
        p.skippedAsInvoice = true;
      }
      rawSlips.push(p);
    }
  }

  const skippedInvoices = rawSlips.filter(s => s.skippedAsInvoice);
  const slips = rawSlips.filter(s => !s.skippedAsInvoice);
  if (!slips.length) {
    throw Object.assign(new Error("No shipping-label pages were found in the selected PDFs."), { code: "NO_PAGES" });
  }

  if (groupByCourier) {
    slips.sort((a, b) => compareCouriers(a.courier, b.courier));
  }

  const builder = createBuilder();
  const catalogNum = builder.reserve();
  const pagesNum = builder.reserve();
  const helveticaNum = builder.addObject({ "/Type": "/Font", "/Subtype": "/Type1", "/BaseFont": "/Helvetica", "/Encoding": "/WinAnsiEncoding" }, null);
  const helveticaBoldNum = builder.addObject({ "/Type": "/Font", "/Subtype": "/Type1", "/BaseFont": "/Helvetica-Bold", "/Encoding": "/WinAnsiEncoding" }, null);
  const kids = [];
  const warnings = [];
  const labelReports = [];

  if (skippedInvoices.length) {
    warnings.push(`Skipped ${skippedInvoices.length} separate Amazon invoice-only ${skippedInvoices.length === 1 ? "page" : "pages"} while keeping all shipping-label pages.`);
  }

  for (let i = 0; i < slips.length; i++) {
    const slip = slips[i];
    opts.onProgress?.(i + 1, slips.length);

    const { pageBox, rotate, effW, effH } = slip.geom;
    const xobjectDict = {};
    let fontDict = null;
    const contentLines = [];
    let strategy = "full-page";
    let slipWarning = null;

    if (slip.isInvoiceOnly && excludeAmazonInvoices) {
      slipWarning = `"${slip.fileName}" page ${slip.pageIndex + 1} looks like an Amazon invoice page (kept because no matching shipping-label page was found in this file).`;
      warnings.push(slipWarning);
    }

    if (mode === "original") {
      const { formNum } = await embedFullPageAsForm(builder, slip.sourceCtx, slip.pageDict);
      xobjectDict["/L0"] = { ref: formNum, gen: 0 };
      const offX = (sticker.widthPt - effW) / 2;
      const offY = (sticker.heightPt - effH) / 2;
      contentLines.push(`q 1 0 0 1 ${formatNumber(offX)} ${formatNumber(offY)} cm /L0 Do Q`);
      if (effW > sticker.widthPt + 0.5 || effH > sticker.heightPt + 0.5) {
        slipWarning = `"${slip.fileName}" page ${slip.pageIndex + 1} (${Math.round(effW / MM_TO_PT)}×${Math.round(effH / MM_TO_PT)} mm) exceeds the ${sticker.widthMm}×${sticker.heightMm} mm sticker in Original Size mode.`;
        warnings.push(slipWarning);
      }
      strategy = "original-size";
    } else if (mode === "smart" && slip.effectiveMarketplace === "meesho") {
      const meeshoRegions = detectMeeshoRegions(slip.interpreted, pageBox, rotate);
      const vectorLayout = meeshoRegions ? buildMeeshoVectorLayout(slip.interpreted, meeshoRegions, printableBox) : null;
      if (vectorLayout) {
        const { formNum } = await embedRegionAsForm(builder, slip.sourceCtx, slip.pageDict, {
          region: vectorLayout.courierRegion,
          content: slip.content,
          paints: slip.interpreted.paints,
        });
        const pl = vectorLayout.courierPlacement;
        xobjectDict["/M0"] = { ref: formNum, gen: 0 };
        fontDict = { "/F_H": { ref: helveticaNum, gen: 0 }, "/F_HB": { ref: helveticaBoldNum, gen: 0 } };
        contentLines.push(`q ${formatNumber(pl.scale)} 0 0 ${formatNumber(pl.scale)} ${formatNumber(pl.x)} ${formatNumber(pl.y)} cm /M0 Do Q`);
        contentLines.push(...vectorLayout.vectorCommands);
        strategy = "meesho-smart-reflow";
      } else {
        const layout = meeshoRegions ? computeMeeshoThermalLayout(meeshoRegions, printableBox) : null;
        if (layout) {
          for (let rIdx = 0; rIdx < layout.placements.length; rIdx++) {
            const pl = layout.placements[rIdx];
            const { formNum } = await embedRegionAsForm(builder, slip.sourceCtx, slip.pageDict, {
              region: pl.region,
              content: slip.content,
              paints: slip.interpreted.paints,
            });
            const name = `M${rIdx}`;
            xobjectDict["/" + name] = { ref: formNum, gen: 0 };
            contentLines.push(`q ${formatNumber(pl.scale)} 0 0 ${formatNumber(pl.scale)} ${formatNumber(pl.x)} ${formatNumber(pl.y)} cm /${name} Do Q`);
          }
          for (const d of layout.dividers) {
            contentLines.push(`q 0.6 w 0 G ${formatNumber(d.x1)} ${formatNumber(d.y1)} m ${formatNumber(d.x2)} ${formatNumber(d.y2)} l S Q`);
          }
          strategy = "meesho-smart-reflow";
        } else {
          const region = rotate === 0 ? computeContentBounds(slip.interpreted, pageBox, 4) : null;
          const form = region
            ? await embedRegionAsForm(builder, slip.sourceCtx, slip.pageDict, { region, content: slip.content, paints: slip.interpreted.paints })
            : await embedFullPageAsForm(builder, slip.sourceCtx, slip.pageDict);
          const pl = computeUniformPlacement(form.effW, form.effH, printableBox);
          xobjectDict["/L0"] = { ref: form.formNum, gen: 0 };
          contentLines.push(`q ${formatNumber(pl.scale)} 0 0 ${formatNumber(pl.scale)} ${formatNumber(pl.offX)} ${formatNumber(pl.offY)} cm /L0 Do Q`);
          strategy = "meesho-proportional-fallback";
          slipWarning = `"${slip.fileName}" page ${slip.pageIndex + 1}: used proportional content fit for ${sticker.widthMm}×${sticker.heightMm} mm sticker.`;
          warnings.push(slipWarning);
        }
      }
    } else if (slip.effectiveMarketplace === "flipkart") {
      const fkRegion = detectFlipkartRegionFromPage(slip.interpreted, pageBox, rotate);
      const region = fkRegion || (rotate === 0 ? computeContentBounds(slip.interpreted, pageBox, 4) : null);
      const form = region
        ? await embedRegionAsForm(builder, slip.sourceCtx, slip.pageDict, { region, content: slip.content, paints: slip.interpreted.paints })
        : await embedFullPageAsForm(builder, slip.sourceCtx, slip.pageDict);
      const pl = computeUniformPlacement(form.effW, form.effH, printableBox);
      xobjectDict["/L0"] = { ref: form.formNum, gen: 0 };
      contentLines.push(`q ${formatNumber(pl.scale)} 0 0 ${formatNumber(pl.scale)} ${formatNumber(pl.offX)} ${formatNumber(pl.offY)} cm /L0 Do Q`);
      strategy = fkRegion ? "flipkart-border-crop" : "flipkart-content-crop";
    } else {
      // Amazon, Unknown, or Proportional Fit mode: crop empty outer whitespace (when unrotated) and fit proportionally
      const region = rotate === 0 ? computeContentBounds(slip.interpreted, pageBox, 4) : null;
      const form = region
        ? await embedRegionAsForm(builder, slip.sourceCtx, slip.pageDict, { region, content: slip.content, paints: slip.interpreted.paints })
        : await embedFullPageAsForm(builder, slip.sourceCtx, slip.pageDict);
      const pl = computeUniformPlacement(form.effW, form.effH, printableBox);
      xobjectDict["/L0"] = { ref: form.formNum, gen: 0 };
      contentLines.push(`q ${formatNumber(pl.scale)} 0 0 ${formatNumber(pl.scale)} ${formatNumber(pl.offX)} ${formatNumber(pl.offY)} cm /L0 Do Q`);
      strategy = mode === "proportional" ? "proportional-fit" : `${slip.effectiveMarketplace}-content-fit`;
      if (mode === "smart" && slip.effectiveMarketplace === "unknown") {
        slipWarning = `"${slip.fileName}" page ${slip.pageIndex + 1}: unknown marketplace layout — applied proportional content fit.`;
        warnings.push(slipWarning);
      }
    }

    const contentBytes = new TextEncoder().encode(contentLines.join("\n") + "\n");
    const contentNum = builder.addObject({}, contentBytes);
    const pageResources = { "/XObject": xobjectDict, "/ProcSet": ["/PDF", "/Text"] };
    if (fontDict) pageResources["/Font"] = fontDict;
    const pageDict = {
      "/Type": "/Page",
      "/Parent": { ref: pagesNum, gen: 0 },
      "/MediaBox": [0, 0, sticker.widthPt, sticker.heightPt],
      "/Resources": pageResources,
      "/Contents": { ref: contentNum, gen: 0 },
    };
    const pageNum = builder.addObject(pageDict, null);
    kids.push({ ref: pageNum, gen: 0 });
    labelReports.push({
      fileName: slip.fileName,
      sourcePage: slip.pageIndex + 1,
      marketplace: slip.effectiveMarketplace,
      courier: slip.courier,
      strategy,
      warning: slipWarning,
    });
  }

  builder.setObject(pagesNum, { "/Type": "/Pages", "/Kids": kids, "/Count": kids.length }, null);
  builder.setObject(catalogNum, { "/Type": "/Catalog", "/Pages": { ref: pagesNum, gen: 0 } }, null);

  const bytes = writePdf(builder, catalogNum);
  return {
    bytes,
    labelCount: slips.length,
    pageCount: kids.length,
    skippedInvoiceCount: skippedInvoices.length,
    sticker,
    warnings: [...new Set(warnings)],
    labelReports,
  };
}
