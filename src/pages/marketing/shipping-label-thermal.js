import { breadcrumbs, renderHead, renderHeader, renderFooter, renderClientScript } from "../../components/layout.js";

const ROUTE = "/shipping-label-thermal.html";

export function shippingLabelThermalPageHtml() {
  const body = `
  <section class="service-hero">
    <div class="container">
      ${breadcrumbs([
        { label: "Home", href: "/index.html" },
        { label: "Business Tools", href: "/gst-calculator.html" },
        { label: "Thermal Shipping Label Generator", href: "#" },
      ])}
      <div style="margin-top:18px; max-width:680px;">
        <span class="eyebrow">Business Tools</span>
        <h1 class="h-1">Thermal Shipping Label Generator</h1>
        <p class="text-lead">Convert Meesho, Flipkart, and Amazon shipping-label PDFs into crisp, enlarged 1-label-per-page thermal printer PDFs (100 &times; 150 mm, 4 &times; 6 in, or custom). Processed 100% in your browser &mdash; never uploaded anywhere.</p>
      </div>
    </div>
  </section>

  <section class="section">
    <div class="container slt-tool-container">
      <div class="card slt-workspace" id="slt-card">
        <div class="slt-controls">
          <div id="slt-state-idle">
            <label class="slt-dropzone" id="slt-dropzone" for="slt-file-input" tabindex="0">
              <div class="state-icon" style="margin:0 auto var(--sp-4);">
                <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12M7 11l5 5 5-5"/><path d="M4 20h16"/></svg>
              </div>
              <h4>Drag and drop shipping-label PDFs here</h4>
              <p>or click to browse &middot; single, multiple, or multi-page PDFs supported (up to 30&nbsp;MB each)</p>
              <span class="btn btn-secondary btn-sm" style="margin-top:var(--sp-4); pointer-events:none;">Choose PDF Files</span>
              <input type="file" id="slt-file-input" accept="application/pdf,.pdf" multiple style="display:none;" />
            </label>
          </div>

          <div id="slt-state-files" style="display:none;">
            <div class="slt-file-list" id="slt-file-list"></div>

            <div class="slt-settings-grid">
              <div class="slt-field">
                <label for="slt-marketplace">Marketplace</label>
                <select id="slt-marketplace">
                  <option value="auto" selected>Auto Detect</option>
                  <option value="meesho">Meesho</option>
                  <option value="flipkart">Flipkart</option>
                  <option value="amazon">Amazon</option>
                </select>
              </div>

              <div class="slt-field">
                <label for="slt-mode">Label Adjustment Mode</label>
                <select id="slt-mode">
                  <option value="smart" selected>Smart Enlarge &amp; Fit (Default)</option>
                  <option value="proportional">Proportional Fit</option>
                  <option value="original">Original Size</option>
                </select>
              </div>

              <div class="slt-field">
                <label for="slt-preset">Thermal Sticker Size</label>
                <select id="slt-preset">
                  <option value="100x150" selected>100 &times; 150 mm (Default)</option>
                  <option value="101.6x152.4">101.6 &times; 152.4 mm (4 &times; 6 in)</option>
                  <option value="100x100">100 &times; 100 mm</option>
                  <option value="75x100">75 &times; 100 mm</option>
                  <option value="custom">Custom (mm)</option>
                </select>
              </div>

              <div class="slt-field">
                <label for="slt-sort-order">Label Order</label>
                <select id="slt-sort-order">
                  <option value="courier" selected>Group by Delivery Partner</option>
                  <option value="original">Original Upload Order</option>
                </select>
              </div>

              <div class="slt-custom-dims" id="slt-custom-dims" hidden>
                <div class="slt-field">
                  <label for="slt-custom-width">Custom Width (mm)</label>
                  <input type="number" id="slt-custom-width" min="20" max="500" step="0.5" value="100" />
                </div>
                <div class="slt-field">
                  <label for="slt-custom-height">Custom Height (mm)</label>
                  <input type="number" id="slt-custom-height" min="20" max="500" step="0.5" value="150" />
                </div>
              </div>

              <label class="slt-checkbox-row">
                <input type="checkbox" id="slt-exclude-amazon-invoices" checked />
                <span>Exclude separate Amazon invoice-only pages when shipping-label pages are present</span>
              </label>
            </div>

            <div class="slt-summary">
              <div class="slt-summary-item"><span>Marketplace</span><strong id="slt-summary-marketplace">Auto</strong></div>
              <div class="slt-summary-item"><span>Sticker Size</span><strong id="slt-summary-size">100 &times; 150 mm</strong></div>
              <div class="slt-summary-item"><span>Total Labels</span><strong id="slt-summary-labels">0</strong></div>
            </div>

            <div class="slt-warnings" id="slt-warnings" hidden>
              <strong>Notes &amp; Warnings</strong>
              <ul id="slt-warnings-list"></ul>
            </div>

            <div class="row-gap-3" style="margin-top:var(--sp-5); flex-wrap:wrap;">
              <button type="button" class="btn btn-accent" id="slt-generate-btn">Generate Thermal PDF</button>
              <label class="btn btn-secondary slt-add-more" for="slt-add-more-input">
                <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" width="16" height="16"><path d="M12 4v16M4 12h16"/></svg>
                Add more files
              </label>
              <input type="file" id="slt-add-more-input" accept="application/pdf,.pdf" multiple style="display:none;" />
              <button type="button" class="btn btn-ghost" id="slt-clear-btn">Clear / Start Over</button>
            </div>
          </div>

          <div id="slt-state-converting" style="display:none;" class="state-block">
            <div class="slt-spinner"></div>
            <h4 id="slt-progress-text">Generating thermal labels&hellip;</h4>
            <p>Optimizing layout and preserving vector barcodes.</p>
            <div class="slt-progress-track" style="width:220px;"><div class="slt-progress-fill"></div></div>
          </div>

          <div id="slt-state-success" style="display:none;">
            <div class="banner banner-success">
              <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8.5"/><path d="M8 12.3l2.6 2.6L16.5 9"/></svg>
              <div><strong>Thermal PDF ready</strong><span id="slt-success-meta"></span></div>
            </div>
            <div class="row-gap-3" style="margin-top:var(--sp-5); flex-wrap:wrap;">
              <button type="button" class="btn btn-accent" id="slt-download-btn">Download PDF</button>
              <button type="button" class="btn btn-secondary" id="slt-print-btn">Print PDF</button>
              <button type="button" class="btn btn-ghost" id="slt-edit-btn">Back to Settings</button>
              <button type="button" class="btn btn-ghost" id="slt-start-over-btn">Clear / Start Over</button>
            </div>
            <div class="slt-print-tip">
              <strong>Thermal Printing Tip:</strong> In your print dialog, select <strong>Actual Size / 100% scale</strong> (do not use &ldquo;Fit to Page&rdquo;) and set the paper size to match <strong id="slt-print-size-label">100 &times; 150 mm</strong>.
            </div>
          </div>

          <div id="slt-state-error" style="display:none;">
            <div class="banner banner-danger">
              <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5v5"/><circle cx="12" cy="16" r="0.4" fill="currentColor"/></svg>
              <div><strong>Couldn&rsquo;t build thermal PDF</strong><span id="slt-error-message"></span></div>
            </div>
            <div class="row-gap-3" style="margin-top:var(--sp-5);">
              <button type="button" class="btn btn-secondary" id="slt-error-retry-btn">Try again</button>
            </div>
          </div>
        </div>

        <aside class="slt-live-preview" id="slt-live-preview" aria-labelledby="slt-preview-title" hidden>
          <div class="slt-preview-header">
            <div><span class="eyebrow">Live PDF preview</span><h2 id="slt-preview-title">Original vs Thermal Output</h2></div>
            <span class="slt-preview-count" id="slt-preview-count"></span>
          </div>

          <div class="slt-preview-grid">
            <div class="slt-preview-pane">
              <div class="slt-pane-label"><span>Original Label</span><span id="slt-orig-meta">Source PDF</span></div>
              <div class="slt-preview-stage slt-preview-stage--original" id="slt-orig-stage">
                <p class="slt-preview-status" id="slt-orig-status">Waiting for PDF&hellip;</p>
                <canvas id="slt-orig-canvas" aria-label="Original uploaded shipping label PDF preview" hidden></canvas>
              </div>
            </div>
            <div class="slt-preview-pane">
              <div class="slt-pane-label"><span>Optimized Thermal</span><span id="slt-opt-meta">100 &times; 150 mm</span></div>
              <div class="slt-preview-stage" id="slt-opt-stage">
                <p class="slt-preview-status" id="slt-opt-status">Preparing preview&hellip;</p>
                <canvas id="slt-opt-canvas" aria-label="Optimized thermal shipping label PDF preview" hidden></canvas>
              </div>
            </div>
          </div>

          <p id="slt-courier-summary" class="slt-courier-summary" role="status" aria-live="polite"></p>

          <div class="slt-preview-pagination" id="slt-preview-pagination" hidden>
            <button type="button" class="btn btn-secondary btn-sm" id="slt-preview-prev">Previous</button>
            <span id="slt-preview-page">Label 1 of 1</span>
            <button type="button" class="btn btn-secondary btn-sm" id="slt-preview-next">Next</button>
          </div>
        </aside>
      </div>

      <div class="slt-note">
        <p><strong>How it works:</strong> Each shipping label is placed onto its own thermal sticker page at exact physical dimensions (e.g. 100 &times; 150 mm). Smart Enlarge &amp; Fit removes wasted margins, crops Flipkart tax invoices, and optimizes Meesho labels to use the full thermal sticker height while keeping vector text, 1D barcodes, and 2D codes sharp.</p>
        <p><strong>Privacy:</strong> All PDFs are processed locally in your browser. Customer addresses, order details, and shipping labels are never uploaded, logged, or stored on any server.</p>
      </div>
    </div>
  </section>
  `;

  return `<!DOCTYPE html>
<html lang="en">
<head>
${renderHead({ title: "Thermal Shipping Label Generator", description: null, route: ROUTE })}
<link rel="stylesheet" href="/shipping-label-thermal/styles.css" />
</head>
<body>
${renderHeader("solutions")}
${body}
${renderFooter()}
${renderClientScript()}
<script type="importmap">{"imports":{"/shipping-label-thermal/core.js":"/shipping-label-thermal/core.js?v=b9054af"}}</script>
<script type="module" src="/shipping-label-thermal/app.js"></script>
</body>
</html>`;
}

export const shippingLabelThermalRoute = ROUTE;
