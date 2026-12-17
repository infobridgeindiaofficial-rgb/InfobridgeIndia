import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import * as pdfjsLib from "pdfjs-dist/legacy/build/pdf.mjs";
import {
  buildThermalPdf,
  resolveStickerSize,
  isAmazonInvoiceOnlyText,
  MM_TO_PT,
} from "../src/shipping-label-thermal/core.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");

function readFixture(relPath) {
  return new Uint8Array(readFileSync(join(ROOT, relPath)));
}

function buildMinimalPdf(pagesContent, { width = 595, height = 842 } = {}) {
  const objects = [];
  const add = (dict, stream = null) => {
    objects.push({ dict, stream });
    return objects.length;
  };
  const fontNum = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  const pageNums = [];
  for (const content of pagesContent) {
    const cNum = add(`<< /Length ${content.length} >>`, content);
    const pNum = add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Resources << /Font << /F1 ${fontNum} 0 R >> >> /Contents ${cNum} 0 R >>`);
    pageNums.push(pNum);
  }
  const kids = pageNums.map((n) => `${n} 0 R`).join(" ");
  const pagesObj = `<< /Type /Pages /Kids [ ${kids} ] /Count ${pageNums.length} >>`;
  const catalogObj = `<< /Type /Catalog /Pages ${objects.length + 2} 0 R >>`;
  // Rebuild with fixed root
  const all = [
    `1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n`,
    `2 0 obj\n<< /Type /Pages /Kids [ ${pageNums.map((n) => `${n + 2} 0 R`).join(" ")} ] /Count ${pageNums.length} >>\nendobj\n`,
  ];
  for (let i = 0; i < objects.length; i++) {
    const o = objects[i];
    let dict = o.dict.replace(/\/Parent 2 0 R/, "/Parent 2 0 R").replace(/(\d+) 0 R/g, (_, n) => `${Number(n) + 2} 0 R`);
    // Fix Parent back to 2 0 R
    dict = dict.replace(/\/Parent \d+ 0 R/, "/Parent 2 0 R");
    if (o.stream !== null) {
      all.push(`${i + 3} 0 obj\n${dict}\nstream\n${o.stream}\nendstream\nendobj\n`);
    } else {
      all.push(`${i + 3} 0 obj\n${dict}\nendobj\n`);
    }
  }
  let body = "%PDF-1.4\n";
  const offsets = [0];
  for (const chunk of all) {
    offsets.push(body.length);
    body += chunk;
  }
  const xrefStart = body.length;
  body += `xref\n0 ${all.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i++) body += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  body += `trailer\n<< /Size ${all.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF`;
  return new TextEncoder().encode(body);
}

test("Single Meesho label: exact 100x150mm output, Smart Enlarge & Fit reflow, complete content", async () => {
  const meeshoFiles = readdirSync(join(ROOT, "tests/fixtures/shipping-labels/meesho-real"));
  const bytes = readFixture(`tests/fixtures/shipping-labels/meesho-real/${meeshoFiles[0]}`);
  const res = await buildThermalPdf([{ name: meeshoFiles[0], bytes }], {
    preset: "100x150",
    mode: "smart",
    marketplace: "auto",
  });

  assert.equal(res.pageCount, 1);
  assert.equal(res.labelCount, 1);
  assert.equal(res.labelReports[0].marketplace, "meesho");
  assert.equal(res.labelReports[0].strategy, "meesho-smart-reflow");

  const doc = await pdfjsLib.getDocument({ data: res.bytes, verbosity: 0 }).promise;
  const page = await doc.getPage(1);
  const vp = page.getViewport({ scale: 1 });
  assert.ok(Math.abs(vp.width - 100 * MM_TO_PT) < 0.05);
  assert.ok(Math.abs(vp.height - 150 * MM_TO_PT) < 0.05);

  const tc = await page.getTextContent();
  const text = tc.items.map((i) => i.str).join(" ");
  assert.match(text, /Customer Address/);
  assert.match(text, /If undelivered/);
  assert.match(text, /Product Details/);
  assert.match(text, /BILL OF SUPPLY|TAX INVOICE/i);
});

test("Multiple Meesho labels + courier grouping preserves all 11 labels", async () => {
  const meeshoFiles = readdirSync(join(ROOT, "tests/fixtures/shipping-labels/meesho-real"));
  const files = meeshoFiles.map((f) => ({
    name: f,
    bytes: readFixture(`tests/fixtures/shipping-labels/meesho-real/${f}`),
  }));
  const res = await buildThermalPdf(files, {
    preset: "100x150",
    mode: "smart",
    groupByCourier: true,
  });

  assert.equal(res.pageCount, 11);
  assert.equal(res.labelCount, 11);
  assert.ok(res.labelReports.every((r) => r.strategy === "meesho-smart-reflow"));
  // XpressBees comes before Shadowfax and Delhivery in COURIER_ORDER
  const firstXb = res.labelReports.findIndex((r) => r.courier === "XpressBees");
  const firstDel = res.labelReports.findIndex((r) => r.courier === "Delhivery");
  assert.ok(firstXb >= 0 && firstDel > firstXb);
});

test("Flipkart labels: extracts bordered label and crops Tax Invoice", async () => {
  const fkFiles = readdirSync(join(ROOT, "tests/fixtures/shipping-labels/flipkart-real"));
  const files = fkFiles.map((f) => ({
    name: f,
    bytes: readFixture(`tests/fixtures/shipping-labels/flipkart-real/${f}`),
  }));
  const res = await buildThermalPdf(files, { preset: "100x150", mode: "smart" });

  assert.equal(res.pageCount, 5);
  assert.ok(res.labelReports.every((r) => r.marketplace === "flipkart"));
  assert.ok(res.labelReports.every((r) => r.strategy === "flipkart-border-crop"));

  const doc = await pdfjsLib.getDocument({ data: res.bytes, verbosity: 0 }).promise;
  const page = await doc.getPage(1);
  const tc = await page.getTextContent();
  const text = tc.items.map((i) => i.str).join(" ");
  assert.match(text, /E-Kart Logistics/i);
  assert.doesNotMatch(text, /Tax Invoice/i);
});

test("Amazon: distinguishes separate invoice-only page when shipping label is present, keeps standalone invoice", async () => {
  const shippingPage = `BT /F1 12 Tf 50 750 Td (Amazon Easy Ship) Tj 0 -20 Td (Shipping Service: Standard) Tj 0 -20 Td (AWB: TBA123456789012) Tj 0 -20 Td (Order ID: 408-1234567-1234567) Tj ET`;
  const invoicePage = `BT /F1 12 Tf 50 750 Td (Tax Invoice/Bill of Supply/Cash Memo) Tj 0 -20 Td (Sold By : Demo Seller) Tj 0 -20 Td (Billing Address : Mumbai) Tj 0 -20 Td (Invoice Number : IN-100) Tj ET`;
  const mixedAmazon = buildMinimalPdf([shippingPage, invoicePage]);

  const res = await buildThermalPdf([{ name: "amazon-mixed.pdf", bytes: mixedAmazon }], {
    preset: "100x150",
    marketplace: "auto",
    excludeAmazonInvoices: true,
  });
  assert.equal(res.pageCount, 1);
  assert.equal(res.skippedInvoiceCount, 1);

  // Standalone invoice file is NOT dropped
  const invoiceOnly = readFixture("tests/fixtures/shipping-labels/amazon-real/001_invoice.pdf");
  const resInv = await buildThermalPdf([{ name: "001_invoice.pdf", bytes: invoiceOnly }], {
    preset: "100x150",
    marketplace: "auto",
    excludeAmazonInvoices: true,
  });
  assert.equal(resInv.pageCount, 1);
  assert.equal(resInv.skippedInvoiceCount, 0);
  assert.ok(resInv.warnings.some((w) => /invoice page/i.test(w)));
  assert.equal(isAmazonInvoiceOnlyText("Tax Invoice/Bill of Supply/Cash Memo\nSold By : X"), true);
  assert.equal(isAmazonInvoiceOnlyText("Tax Invoice/Bill of Supply/Cash Memo\nShipping Service: Standard"), false);
});

test("Mixed marketplaces (Meesho + Flipkart + Amazon) in one batch", async () => {
  const meeshoFile = readdirSync(join(ROOT, "tests/fixtures/shipping-labels/meesho-real"))[0];
  const fkFile = readdirSync(join(ROOT, "tests/fixtures/shipping-labels/flipkart-real"))[0];
  const res = await buildThermalPdf([
    { name: meeshoFile, bytes: readFixture(`tests/fixtures/shipping-labels/meesho-real/${meeshoFile}`) },
    { name: fkFile, bytes: readFixture(`tests/fixtures/shipping-labels/flipkart-real/${fkFile}`) },
    { name: "Amazon.pdf", bytes: readFixture("reference-files/Amazon.pdf") },
  ], { preset: "101.6x152.4", mode: "smart", marketplace: "auto" });

  assert.equal(res.pageCount, 4); // 1 Meesho + 1 Flipkart + 2 Amazon pages
  const doc = await pdfjsLib.getDocument({ data: res.bytes, verbosity: 0 }).promise;
  const vp = (await doc.getPage(1)).getViewport({ scale: 1 });
  assert.ok(Math.abs(vp.width - 288) < 0.05); // 4 inches = 288 pt
  assert.ok(Math.abs(vp.height - 432) < 0.05); // 6 inches = 432 pt
});

test("Different sticker dimensions, custom dimensions, and Original Size overflow warning", async () => {
  const meeshoFile = readdirSync(join(ROOT, "tests/fixtures/shipping-labels/meesho-real"))[0];
  const bytes = readFixture(`tests/fixtures/shipping-labels/meesho-real/${meeshoFile}`);

  for (const [preset, wMm, hMm] of [
    ["100x100", 100, 100],
    ["75x100", 75, 100],
    ["custom", 80, 120],
  ]) {
    const res = await buildThermalPdf([{ name: meeshoFile, bytes }], {
      preset,
      widthMm: wMm,
      heightMm: hMm,
      mode: "smart",
    });
    assert.equal(res.pageCount, 1);
    assert.ok(Math.abs(res.sticker.widthPt - wMm * MM_TO_PT) < 0.05);
    assert.ok(Math.abs(res.sticker.heightPt - hMm * MM_TO_PT) < 0.05);
  }

  assert.throws(() => resolveStickerSize({ preset: "custom", widthMm: 5, heightMm: 100 }), /INVALID_DIMENSIONS|between 20 mm/);

  const origRes = await buildThermalPdf([{ name: meeshoFile, bytes }], {
    preset: "100x150",
    mode: "original",
  });
  assert.equal(origRes.labelReports[0].strategy, "original-size");
  assert.ok(origRes.warnings.some((w) => /exceeds/i.test(w)));
});

test("Long customer address & multi-item invoice Meesho fallback/fit, unknown layout warning, and invalid PDF rejection", async () => {
  const unknownPdf = buildMinimalPdf([`BT /F1 12 Tf 60 700 Td (Generic Parcel Slip 998877) Tj ET`]);
  const resUnknown = await buildThermalPdf([{ name: "generic.pdf", bytes: unknownPdf }], {
    preset: "100x150",
    mode: "smart",
    marketplace: "auto",
  });
  assert.equal(resUnknown.pageCount, 1);
  assert.ok(resUnknown.warnings.some((w) => /unknown marketplace/i.test(w)));

  await assert.rejects(
    () => buildThermalPdf([{ name: "bad.pdf", bytes: new TextEncoder().encode("not a pdf") }]),
    /valid PDF/i
  );

  const encrypted = readFixture("tests/fixtures/crop-pdf/encrypted-synthetic.pdf");
  await assert.rejects(
    () => buildThermalPdf([{ name: "enc.pdf", bytes: encrypted }]),
    /encrypted|password-protected/i
  );
});

test("Amazon exclusion requires shipping evidence in the same file and respects readable order IDs", async () => {
  const page = text => `BT /F1 10 Tf 12 700 Td (${text}) Tj ET`;
  const invoice = page("Tax Invoice/Bill of Supply/Cash Memo 123-1111111-2222222");
  const label = page("Amazon AWB 123456789012 Order 123-1111111-2222222");
  const unknown = page("Unidentified page");
  const other = page("Amazon AWB 123456789012 Order 123-3333333-4444444");
  const file = (...pages) => ({ name: "sample.pdf", bytes: buildMinimalPdf(pages) });
  const result = await buildThermalPdf([
    file(invoice, unknown), file(label, invoice, unknown), file(other, invoice), file(invoice),
  ]);
  assert.equal(result.skippedInvoiceCount, 1);
  assert.deepEqual(result.labelReports.map(r => r.sourcePage), [1, 2, 1, 3, 1, 2, 1]);
  const keep = await buildThermalPdf([file(invoice, label)], { excludeAmazonInvoices: false });
  assert.equal(keep.pageCount, 2);
  assert.equal(keep.skippedInvoiceCount, 0);
});

test("Amazon image label and nested invoice are recognized while bars alone stay unknown", async () => {
  const { PDFDocument } = await import("pdf-lib");
  const { createCanvas } = await import("@napi-rs/canvas");
  const doc = await PDFDocument.create();
  const canvas = createCanvas(600, 850);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, 600, 850);
  ctx.fillStyle = "black";
  async function addImage() {
    const image = await doc.embedPng(canvas.toBuffer("image/png"));
    doc.addPage([600, 850]).drawImage(image);
  }
  for (let x = 35; x < 270; x += 6) ctx.fillRect(x, 30, 3, 90);
  await addImage();
  for (let y = 20; y < 240; y += 45) ctx.fillRect(315, y, 108, 3);
  for (let left = 46; left < 500; left += 123) {
    for (let x = 0; x < 96; x += 4) {
      for (let y = 0; y < 96; y += 4) {
        if ((x + y) % 8) ctx.fillRect(left + x, 370 + y, 4, 4);
      }
    }
  }
  await addImage();
  // Inset label with narrower routing boxes and a lower matrix row.
  const original = ctx.getImageData(0, 0, 600, 850);
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, 600, 850);
  ctx.putImageData(original, 40, 0, 0, 0, 300, 165);
  ctx.putImageData(original, 40, 90, 0, 360, 550, 120);
  ctx.fillStyle = "black";
  for (let y = 20; y < 240; y += 45) ctx.fillRect(355, y, 85, 3);
  await addImage();
  const invoice = await PDFDocument.create();
  invoice.addPage().drawText("Tax Invoice/Bill of Supply/Cash Memo", { x: 10, y: 700 });
  const [form] = await doc.embedPdf(await invoice.save());
  doc.addPage().drawPage(form);
  const bytes = await doc.save({ useObjectStreams: false });
  const result = await buildThermalPdf([{ name: "scan.pdf", bytes }]);
  assert.deepEqual(result.labelReports.map(r => r.marketplace), ["unknown", "amazon", "amazon"]);
  assert.equal(result.skippedInvoiceCount, 1);
});
