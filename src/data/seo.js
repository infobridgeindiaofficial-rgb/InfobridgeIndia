const DOMAIN = "https://infobridgeindia.online";

const page = (title, description, schema = "", path = "") => ({ title, description, schema, path });

export const SEO_PAGES = Object.freeze({
  "/index.html": page(
    "Business Management Software India | InfoBridgeIndia",
    "All-in-one business management software for Indian businesses. Manage GST billing, accounting, CRM, inventory, sales, purchases, HR, payroll and projects with InfoBridgeIndia.",
    "homepage"
  ),
  "/products/projects-operations.html": page(
    "Project Management Software India | InfoBridgeIndia",
    "Manage business projects, milestones, tasks, timesheets, expenses and operational requests in one connected project workspace.",
    "software"
  ),
  "/products/reports-analytics.html": page(
    "Business Reports & Analytics Software | InfoBridgeIndia",
    "Connected business reporting and analytics for finance, GST, inventory, sales, HR, branches and management decision-making.",
    "software"
  ),
  "/gst-calculator.html": page(
    "GST Calculator India | Calculate GST Online | InfoBridgeIndia",
    "Calculate inclusive or exclusive GST online and view taxable value, GST amount, CGST, SGST and IGST instantly.",
    "webapp"
  ),
  "/gst-interest-calculator.html": page(
    "GST Interest Calculator India | InfoBridgeIndia",
    "Calculate interest on delayed GST tax payments using the tax amount, applicable rate and period of delay.",
    "webapp"
  ),
  "/gst-invoice-generator.html": page(
    "GST Invoice Generator India | InfoBridgeIndia",
    "Create a GST invoice with customer details, line items, automatic CGST, SGST or IGST calculations, preview and PDF printing.",
    "webapp"
  ),
  "/gst-late-fee-calculator.html": page(
    "GST Late Fee Calculator | InfoBridgeIndia",
    "Calculate estimated late fees for delayed GSTR-1 and GSTR-3B filing based on return type, turnover, liability and delay period.",
    "webapp"
  ),
  "/quotation-generator.html": page(
    "Quotation Generator & Quotation Software | InfoBridgeIndia",
    "Create professional business quotations with customer details, line items, taxes, totals, live preview and printable PDF output.",
    "webapp"
  ),
  "/marketplace-profit-calculator.html": page(
    "Marketplace Profit Calculator for Sellers | InfoBridgeIndia",
    "Estimate seller profit, marketplace fees, shipping charges, taxes and margins for Amazon, Flipkart and Meesho orders.",
    "webapp"
  ),
  "/shipping-label-thermal.html": page("Thermal Shipping Label Generator | InfoBridgeIndia", "Convert Meesho, Flipkart and Amazon shipping labels into enlarged 100x150 mm or 4x6 thermal printer PDFs locally in your browser.", "webapp"),
  "/shipping-label-4in1.html": page(
    "4-in-1 Shipping Label Generator | InfoBridgeIndia",
    "Arrange up to four marketplace shipping labels on each A4 page for efficient printing, processed entirely in your browser.",
    "webapp"
  ),
  "/company-letterhead-generator.html": page(
    "Company Letterhead Generator | InfoBridgeIndia",
    "Create a professional company letterhead, write a business letter, preview it on A4 and download a print-ready PDF.",
    "webapp"
  ),
  "/jpg-to-pdf.html": page(
    "JPG to PDF Converter | InfoBridgeIndia",
    "Convert JPG, JPEG and PNG images into one PDF in your browser, with page size, orientation and image-fit controls.",
    "webapp"
  ),
  "/pdf-to-word.html": page(
    "PDF to Word Converter | InfoBridgeIndia",
    "Convert a PDF into an editable Word document in your browser without uploading the source file to a server.",
    "webapp"
  ),
  "/word-to-pdf.html": page(
    "Word to PDF Converter | InfoBridgeIndia",
    "Convert Word documents to printable PDF files in your browser while preserving text, tables, images and document formatting.",
    "webapp"
  ),
  "/merge-pdf.html": page(
    "Merge PDF Files Online | InfoBridgeIndia",
    "Combine multiple PDF files into one document in your preferred order, securely in your browser without server uploads.",
    "webapp"
  ),
  "/split-pdf.html": page(
    "Split PDF Files Online | InfoBridgeIndia",
    "Extract selected PDF pages or split a PDF into separate documents securely in your browser without uploading the file.",
    "webapp"
  ),
  "/resources.html": page(
    "Business Resources & Compliance Guides | InfoBridgeIndia",
    "Explore InfoBridgeIndia setup guidance, GST and payroll resources, compliance dates, security information and support options.",
  ),
  "/contact.html": page(
    "Contact InfoBridgeIndia | Help and Support",
    "Get help with InfoBridgeIndia and our business tools. Send a message through our contact form or contact us on WhatsApp.",
  ),
  "/sellquanta.html": page(
    "SellQuanta – E-commerce Order & Inventory Management for Windows | InfoBridge India",
    "SellQuanta is free, open-source Windows software for e-commerce sellers to manage orders, inventory, marketplace SKU mappings, refunds and agent wallets, with data stored locally.",
    "desktop",
    "/sellquanta"
  ),
  "/sellquanta/download.html": page(
    "Download SellQuanta for Windows | InfoBridge India",
    "Download SellQuanta 1.0.2, the free open-source e-commerce order and inventory manager for Windows 10 and 11 (64-bit). MIT licensed.",
    "",
    "/sellquanta/download"
  ),
  "/sellquanta/privacy.html": page(
    "SellQuanta Privacy Policy | InfoBridge India",
    "How the SellQuanta Windows desktop app handles your data: local-first storage on your computer, no cloud account, no telemetry and optional local Ollama AI.",
    "",
    "/sellquanta/privacy"
  ),
  "/sellquanta/code-signing.html": page(
    "SellQuanta Code Signing Policy | InfoBridge India",
    "SellQuanta's code signing policy: current unsigned status, which official builds will be signed, release roles and privacy commitments.",
    "",
    "/sellquanta/code-signing"
  ),
  "/security.html": page(
    "Data Security & Privacy | InfoBridgeIndia",
    "Learn how InfoBridgeIndia handles browser-based file processing, account security, business data protection and privacy considerations.",
  ),
});

function canonicalUrl(route) {
  const clean = SEO_PAGES[route]?.path;
  if (clean) return `${DOMAIN}${clean}`;
  return route === "/index.html" ? `${DOMAIN}/` : `${DOMAIN}${route}`;
}

function structuredData(route, seo) {
  if (!seo.schema) return null;
  const url = canonicalUrl(route);
  const application = {
    "@type": seo.schema === "webapp" ? "WebApplication" : "SoftwareApplication",
    name: seo.schema === "desktop" ? seo.title.split(" –")[0] : seo.title.split(" |")[0],
    url,
    description: seo.description,
    applicationCategory: "BusinessApplication",
    operatingSystem: seo.schema === "desktop" ? "Windows 10, Windows 11" : "Web browser",
  };
  if (seo.schema === "desktop") {
    Object.assign(application, { softwareVersion: "1.0.2", license: "https://opensource.org/licenses/MIT", offers: { "@type": "Offer", price: "0", priceCurrency: "INR" } });
  }
  if (seo.schema !== "homepage") return { "@context": "https://schema.org", ...application };
  return {
    "@context": "https://schema.org",
    "@graph": [
      { "@type": "Organization", "@id": `${DOMAIN}/#organization`, name: "InfoBridgeIndia", url: `${DOMAIN}/`, logo: `${DOMAIN}/logo/infobridgeindia-brand-logo.png` },
      { "@type": "WebSite", "@id": `${DOMAIN}/#website`, name: "InfoBridgeIndia", url: `${DOMAIN}/`, publisher: { "@id": `${DOMAIN}/#organization` } },
      { ...application, "@id": `${DOMAIN}/#software`, publisher: { "@id": `${DOMAIN}/#organization` } },
    ],
  };
}

export function seoForRoute(route) {
  const seo = SEO_PAGES[route];
  if (!seo) return null;
  return { ...seo, canonical: canonicalUrl(route), structuredData: structuredData(route, seo) };
}

export function renderSeoTags(seo) {
  if (!seo) return "";
  const jsonLd = seo.structuredData
    ? `\n  <script type="application/ld+json">${JSON.stringify(seo.structuredData).replace(/</g, "\\u003c")}</script>`
    : "";
  return `
  <link rel="canonical" href="${seo.canonical}" />
  <meta property="og:title" content="${seo.title}" />
  <meta property="og:description" content="${seo.description}" />
  <meta property="og:url" content="${seo.canonical}" />
  <meta property="og:type" content="website" />
  <meta property="og:site_name" content="InfoBridgeIndia" />
  <meta property="og:locale" content="en_IN" />
  <meta property="og:image" content="${DOMAIN}/logo/infobridgeindia-brand-logo.png" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${seo.title}" />
  <meta name="twitter:description" content="${seo.description}" />
  <meta name="twitter:image" content="${DOMAIN}/logo/infobridgeindia-brand-logo.png" />${jsonLd}`;
}
