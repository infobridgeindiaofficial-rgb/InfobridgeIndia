import { buildThermalPdf, getPageCount, resolveStickerSize } from "./core.js";
import { extractLabelIdentities } from "../shipping-label-4in1/duplicates.js";
import { courierCounts, UNKNOWN_COURIER } from "../shipping-label-4in1/couriers.js";

const $ = (id) => document.getElementById(id);
const MAX_FILE_SIZE = 30 * 1024 * 1024; // 30 MB
const PDF_MIME = "application/pdf";

const states = {
  idle: $("slt-state-idle"),
  files: $("slt-state-files"),
  converting: $("slt-state-converting"),
  success: $("slt-state-success"),
  error: $("slt-state-error"),
};

let items = []; // { id, file, name, size, pageCount, error, bytes, sourceUrl, identities }
let resultBlobUrl = null;
let previewBlobUrl = null;
let previewPage = 1;
let previewPageCount = 0;
let previewRevision = 0;
let lastReport = null; // { labelReports, warnings, sticker, labelCount, pageCount }

function showState(name) {
  for (const [key, el] of Object.entries(states)) el.style.display = key === name ? "" : "none";
}

function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function isPdfFile(file) {
  if (!file) return false;
  if (file.type === PDF_MIME) return true;
  return /\.pdf$/i.test(file.name || "");
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[c]));
}

function currentOptions() {
  const preset = $("slt-preset").value;
  return {
    preset,
    widthMm: Number($("slt-custom-width").value),
    heightMm: Number($("slt-custom-height").value),
    marketplace: $("slt-marketplace").value,
    mode: $("slt-mode").value,
    groupByCourier: $("slt-sort-order").value === "courier",
    excludeAmazonInvoices: $("slt-exclude-amazon-invoices").checked,
  };
}

function selectedFiles() {
  return items
    .filter((item) => !item.error && item.pageCount != null && item.bytes)
    .map((item) => ({
      name: item.name,
      bytes: item.bytes,
      couriers: (item.identities || []).map((id) => id.courier || UNKNOWN_COURIER),
    }));
}

function revokeResultUrl() {
  if (resultBlobUrl) {
    URL.revokeObjectURL(resultBlobUrl);
    resultBlobUrl = null;
  }
}

function revokePreviewUrl() {
  if (previewBlobUrl) {
    URL.revokeObjectURL(previewBlobUrl);
    previewBlobUrl = null;
  }
}

let pdfjsLibPromise = null;
async function getPdfJs() {
  if (!pdfjsLibPromise) {
    pdfjsLibPromise = import("../vendor/pdf.js").then((lib) => {
      lib.GlobalWorkerOptions.workerSrc = new URL("../vendor/pdf.worker.min.js", import.meta.url).href;
      return lib;
    });
  }
  return pdfjsLibPromise;
}

async function renderPdfPageToCanvas(bytes, pageNum, canvas) {
  const lib = await getPdfJs();
  const task = lib.getDocument({
    data: new Uint8Array(bytes),
    isEvalSupported: false,
    verbosity: 0,
    cMapUrl: new URL("../vendor/pdfjs-cmaps/", import.meta.url).href,
    cMapPacked: true,
    standardFontDataUrl: new URL("../vendor/pdfjs-fonts/", import.meta.url).href,
    wasmUrl: new URL("../vendor/pdfjs-wasm/", import.meta.url).href,
  });
  try {
    const doc = await task.promise;
    const page = await doc.getPage(Math.min(Math.max(pageNum, 1), doc.numPages));
    const vp = page.getViewport({ scale: 2 });
    canvas.width = Math.ceil(vp.width);
    canvas.height = Math.ceil(vp.height);
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    page.cleanup();
  } finally {
    await task.destroy();
  }
}

let generatedBytes = null;

async function showPreviewPage() {
  const optCanvas = $("slt-opt-canvas");
  const origCanvas = $("slt-orig-canvas");
  if (!generatedBytes || !previewPageCount || !lastReport) return;

  previewPage = Math.min(Math.max(previewPage, 1), previewPageCount);
  $("slt-preview-page").textContent = `Label ${previewPage} of ${previewPageCount}`;
  $("slt-preview-prev").disabled = previewPage === 1;
  $("slt-preview-next").disabled = previewPage === previewPageCount;
  $("slt-preview-pagination").hidden = previewPageCount <= 1;

  const rep = lastReport.labelReports[previewPage - 1];
  if (rep) {
    $("slt-orig-meta").textContent = `${rep.fileName} (p.${rep.sourcePage})`;
    $("slt-opt-meta").textContent = `${lastReport.sticker.widthMm} × ${lastReport.sticker.heightMm} mm · ${rep.marketplace.toUpperCase()}`;
  }

  try {
    await renderPdfPageToCanvas(generatedBytes, previewPage, optCanvas);
    optCanvas.hidden = false;
    $("slt-opt-status").hidden = true;
  } catch {
    $("slt-opt-status").hidden = false;
    $("slt-opt-status").textContent = "Preview render failed.";
  }

  if (rep) {
    const srcItem = items.find((it) => it.name === rep.fileName && !it.error);
    if (srcItem?.bytes) {
      try {
        await renderPdfPageToCanvas(srcItem.bytes, rep.sourcePage, origCanvas);
        origCanvas.hidden = false;
        $("slt-orig-status").hidden = true;
      } catch {
        $("slt-orig-status").hidden = false;
        $("slt-orig-status").textContent = "Source preview unavailable.";
      }
    }
  }
}

function updateWarnings(warnings) {
  const box = $("slt-warnings");
  const list = $("slt-warnings-list");
  if (!warnings || !warnings.length) {
    box.hidden = true;
    list.innerHTML = "";
    return;
  }
  box.hidden = false;
  list.innerHTML = warnings.map((w) => `<li>${escapeHtml(w)}</li>`).join("");
}

function updateSummary(opts, sticker) {
  const marketplaceLabel = { auto: "Auto Detect", meesho: "Meesho", flipkart: "Flipkart", amazon: "Amazon" }[opts.marketplace] || "Auto";
  $("slt-summary-marketplace").textContent = marketplaceLabel;
  $("slt-summary-size").textContent = sticker ? `${sticker.widthMm} × ${sticker.heightMm} mm` : "Invalid";
  $("slt-opt-stage").style.aspectRatio = sticker ? `${sticker.widthMm} / ${sticker.heightMm}` : "2 / 3";
  if (sticker) $("slt-print-size-label").textContent = `${sticker.widthMm} × ${sticker.heightMm} mm`;
}

async function updatePreview() {
  const revision = ++previewRevision;
  const validItems = items.filter((item) => !item.error && item.pageCount != null && item.bytes);
  const reading = items.some((item) => !item.error && item.pageCount == null);
  const preview = $("slt-live-preview");
  const optCanvas = $("slt-opt-canvas");
  const origCanvas = $("slt-orig-canvas");
  const optStatus = $("slt-opt-status");
  const origStatus = $("slt-orig-status");

  if (!validItems.length && !reading) {
    preview.hidden = true;
    optCanvas.hidden = true;
    origCanvas.hidden = true;
    generatedBytes = null;
    revokePreviewUrl();
    lastReport = null;
    updateWarnings([]);
    return;
  }

  preview.hidden = false;
  optCanvas.hidden = true;
  origCanvas.hidden = true;
  optStatus.hidden = false;
  origStatus.hidden = false;
  optStatus.textContent = reading ? "Reading shipping labels…" : "Generating thermal preview…";
  origStatus.textContent = reading ? "Reading source PDF…" : "Loading original…";
  $("slt-preview-pagination").hidden = true;
  if (reading) return;

  try {
    const opts = currentOptions();
    const sticker = resolveStickerSize(opts);
    updateSummary(opts, sticker);

    const result = await buildThermalPdf(selectedFiles(), opts);
    if (revision !== previewRevision) return;

    revokePreviewUrl();
    generatedBytes = result.bytes;
    previewBlobUrl = URL.createObjectURL(new Blob([result.bytes], { type: PDF_MIME }));
    previewPageCount = result.pageCount;
    previewPage = Math.min(previewPage, previewPageCount) || 1;
    lastReport = result;

    $("slt-summary-labels").textContent = String(result.labelCount);
    $("slt-preview-count").textContent = `${result.labelCount} ${result.labelCount === 1 ? "label" : "labels"}`;
    updateWarnings(result.warnings);

    const couriers = courierCounts(result.labelReports);
    $("slt-courier-summary").textContent = couriers.length
      ? `Delivery partners: ${couriers.map(([name, n]) => `${name} (${n})`).join(" · ")}`
      : "";

    await showPreviewPage();
  } catch (err) {
    if (revision !== previewRevision) return;
    optStatus.textContent = err?.message || "Preview unavailable.";
    updateWarnings(err?.message ? [err.message] : []);
  }
}

function fileRowHtml(item) {
  const meta = item.error
    ? `<span class="slt-file-err-text">${escapeHtml(item.error)}</span>`
    : item.pageCount == null
      ? `<span>${formatSize(item.size)} &middot; reading&hellip;</span>`
      : `<span>${formatSize(item.size)} &middot; ${item.pageCount} ${item.pageCount === 1 ? "page" : "pages"}</span>`;

  const previewBtn = !item.error && item.pageCount != null
    ? `<button type="button" class="btn btn-ghost btn-sm" data-preview="${escapeHtml(item.id)}" aria-label="Preview ${escapeHtml(item.name)}">Preview</button>`
    : "";

  return `<div class="slt-file-row ${item.error ? "slt-file-error" : ""}">
    <div class="slt-file-header">
      <div class="slt-file-icon" aria-hidden="true">
        <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M7 3.5h7l4 4V20a1 1 0 01-1 1H7a1 1 0 01-1-1V4.5a1 1 0 011-1z"/><path d="M14 3.5V8h4"/></svg>
      </div>
      <div class="slt-file-meta"><strong>${escapeHtml(item.name)}</strong>${meta}</div>
    </div>
    <div class="slt-file-actions">
      ${previewBtn}
      <button type="button" class="btn btn-ghost btn-sm" data-remove="${escapeHtml(item.id)}" aria-label="Remove ${escapeHtml(item.name)}">Remove</button>
    </div>
  </div>`;
}

function render() {
  if (!items.length) {
    showState("idle");
    updatePreview();
    return;
  }
  showState("files");

  const list = $("slt-file-list");
  list.innerHTML = items.map(fileRowHtml).join("");
  for (const btn of list.querySelectorAll("[data-remove]")) {
    btn.addEventListener("click", () => removeItem(btn.dataset.remove));
  }
  for (const btn of list.querySelectorAll("[data-preview]")) {
    btn.addEventListener("click", () => {
      const targetItem = items.find((it) => it.id === btn.dataset.preview);
      if (!targetItem || !lastReport) return;
      const idx = lastReport.labelReports.findIndex((r) => r.fileName === targetItem.name);
      if (idx >= 0) {
        previewPage = idx + 1;
        showPreviewPage();
      }
    });
  }

  const valid = items.filter((it) => !it.error && it.pageCount != null);
  const reading = items.some((it) => !it.error && it.pageCount == null);
  const hasErrors = items.some((it) => Boolean(it.error));
  const totalPages = valid.reduce((n, it) => n + it.pageCount, 0);
  $("slt-summary-labels").textContent = String(totalPages);
  $("slt-generate-btn").disabled = hasErrors || reading || totalPages === 0;

  const opts = currentOptions();
  try {
    updateSummary(opts, resolveStickerSize(opts));
  } catch {
    updateSummary(opts, null);
  }
  updatePreview();
}

function removeItem(id) {
  const idx = items.findIndex((it) => it.id === id);
  if (idx >= 0) {
    if (items[idx].sourceUrl) URL.revokeObjectURL(items[idx].sourceUrl);
    items.splice(idx, 1);
  }
  render();
}

function newId() {
  return `t${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

async function addFiles(fileList) {
  const incoming = Array.from(fileList || []);
  for (const file of incoming) {
    if (!isPdfFile(file)) continue;
    const item = { id: newId(), file, name: file.name, size: file.size, pageCount: null, error: null, bytes: null, sourceUrl: null, identities: [] };
    items.push(item);
    render();

    try {
      if (file.size > MAX_FILE_SIZE) {
        throw new Error(`Over the ${formatSize(MAX_FILE_SIZE)} limit.`);
      }
      const buffer = await file.arrayBuffer();
      item.bytes = new Uint8Array(buffer);
      item.sourceUrl = URL.createObjectURL(new Blob([item.bytes], { type: PDF_MIME }));
      const pageCount = await getPageCount(buffer);
      try {
        item.identities = await extractLabelIdentities(item.bytes);
      } catch {
        item.identities = Array.from({ length: pageCount }, () => ({ marketplace: "Unknown", courier: UNKNOWN_COURIER }));
      }
      item.pageCount = pageCount;
    } catch (err) {
      item.error = err?.message || "Could not read this PDF.";
    }
    render();
  }
}

function resetAll() {
  for (const it of items) {
    if (it.sourceUrl) URL.revokeObjectURL(it.sourceUrl);
  }
  items = [];
  revokeResultUrl();
  revokePreviewUrl();
  $("slt-file-input").value = "";
  render();
}

async function generate() {
  const valid = items.filter((it) => !it.error && it.pageCount != null);
  if (!valid.length || items.some((it) => Boolean(it.error))) return;

  showState("converting");
  $("slt-progress-text").textContent = "Generating thermal labels…";

  try {
    const opts = currentOptions();
    const result = await buildThermalPdf(selectedFiles(), {
      ...opts,
      onProgress: (cur, tot) => {
        $("slt-progress-text").textContent = `Optimizing thermal label ${cur} of ${tot}…`;
      },
    });

    revokeResultUrl();
    resultBlobUrl = URL.createObjectURL(new Blob([result.bytes], { type: PDF_MIME }));
    lastReport = result;
    $("slt-success-meta").textContent = ` ${result.labelCount} ${result.labelCount === 1 ? "label" : "labels"} (${result.sticker.widthMm} × ${result.sticker.heightMm} mm, 1 label per page).`;
    showState("success");
  } catch (err) {
    $("slt-error-message").textContent = " " + (err?.message || "Something went wrong while building this thermal PDF.");
    showState("error");
  }
}

function printGeneratedPdf() {
  if (!resultBlobUrl) return;
  const frame = document.createElement("iframe");
  frame.style.position = "fixed";
  frame.style.right = "0";
  frame.style.bottom = "0";
  frame.style.width = "0";
  frame.style.height = "0";
  frame.style.border = "0";
  frame.src = resultBlobUrl;
  frame.onload = () => {
    try {
      frame.contentWindow.focus();
      frame.contentWindow.print();
    } catch {
      window.open(resultBlobUrl, "_blank", "noopener");
    }
    setTimeout(() => frame.remove(), 60000);
  };
  document.body.appendChild(frame);
}

function wire() {
  const dropzone = $("slt-dropzone");
  const fileInput = $("slt-file-input");

  dropzone.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      fileInput.click();
    }
  });
  fileInput.addEventListener("change", () => {
    if (fileInput.files.length) addFiles(fileInput.files);
    fileInput.value = "";
  });

  ["dragenter", "dragover"].forEach((evt) =>
    dropzone.addEventListener(evt, (e) => {
      e.preventDefault();
      dropzone.classList.add("slt-dragover");
    })
  );
  ["dragleave", "dragend"].forEach((evt) =>
    dropzone.addEventListener(evt, () => dropzone.classList.remove("slt-dragover"))
  );
  dropzone.addEventListener("drop", (e) => {
    e.preventDefault();
    dropzone.classList.remove("slt-dragover");
    if (e.dataTransfer.files && e.dataTransfer.files.length) addFiles(e.dataTransfer.files);
  });

  $("slt-add-more-input").addEventListener("change", (e) => {
    if (e.target.files.length) addFiles(e.target.files);
    e.target.value = "";
  });

  $("slt-preset").addEventListener("change", () => {
    $("slt-custom-dims").hidden = $("slt-preset").value !== "custom";
    render();
  });
  for (const id of ["slt-marketplace", "slt-mode", "slt-sort-order", "slt-exclude-amazon-invoices", "slt-custom-width", "slt-custom-height"]) {
    $(id).addEventListener("change", render);
  }

  $("slt-generate-btn").addEventListener("click", generate);
  $("slt-clear-btn").addEventListener("click", resetAll);
  $("slt-edit-btn").addEventListener("click", () => showState("files"));
  $("slt-error-retry-btn").addEventListener("click", () => showState(items.length ? "files" : "idle"));
  $("slt-start-over-btn").addEventListener("click", resetAll);
  $("slt-preview-prev").addEventListener("click", () => { previewPage -= 1; showPreviewPage(); });
  $("slt-preview-next").addEventListener("click", () => { previewPage += 1; showPreviewPage(); });
  $("slt-print-btn").addEventListener("click", printGeneratedPdf);

  $("slt-download-btn").addEventListener("click", () => {
    if (!resultBlobUrl || !lastReport) return;
    const a = document.createElement("a");
    a.href = resultBlobUrl;
    a.download = `Thermal-Shipping-Labels-${lastReport.sticker.widthMm}x${lastReport.sticker.heightMm}mm.pdf`;
    document.body.appendChild(a);
    a.click();
    a.remove();
  });
}

wire();
