const whatsappNumber = "6282254006226";
const adminLink = document.querySelector("[data-admin-link]");
if (adminLink) {
  adminLink.href =
    location.protocol === "file:" ? "http://127.0.0.1:3000/admin" : "/admin";
}

let portfolioItems = [
  {
    id: "makalah",
    title: "Makalah Komunikasi Digital",
    category: "Makalah",
    pages: 18,
    description: "Struktur bab, penomoran, dan tabel akademik yang konsisten.",
    kind: "academic",
    origin: "Sample Work",
  },
  {
    id: "skripsi",
    title: "Skripsi Manajemen Pemasaran",
    category: "Skripsi",
    pages: 74,
    description: "Hierarki heading, daftar isi, serta nomor halaman.",
    kind: "thesis",
    origin: "Sample Work",
  },
  {
    id: "laporan",
    title: "Laporan Praktik Lapangan",
    category: "Laporan",
    pages: 32,
    description: "Format laporan formal dengan tabel data terstruktur.",
    kind: "report",
    origin: "Sample Work",
  },
  {
    id: "surat",
    title: "Surat Undangan Resmi",
    category: "Surat",
    pages: 2,
    description: "Tata letak surat resmi yang bersih dan proporsional.",
    kind: "letter",
    origin: "Sample Work",
  },
  {
    id: "proposal",
    title: "Proposal Kegiatan Kampus",
    category: "Dokumen Lainnya",
    pages: 25,
    description: "Dokumen proposal dengan sampul dan format bab.",
    kind: "proposal",
    origin: "Sample Work",
  },
  {
    id: "daftar-pustaka",
    title: "Daftar Pustaka APA",
    category: "Referensi",
    pages: 9,
    description: "Entri referensi ditata rapi dan mudah ditelusuri.",
    kind: "references",
    origin: "Sample Work",
  },
];

const portfolioGrid = document.querySelector("#portfolio-grid");
const filterContainer = document.querySelector("#portfolio-filters");
const previewModal = document.querySelector("#preview-modal");
const previewStage = document.querySelector("#preview-stage");
const previewPaper = document.querySelector("#preview-paper");
const paperWrap = document.querySelector("#preview-paper-wrap");
let activeFilter = "Semua";
let activeItem = portfolioItems[0];
let activePage = 1;
let zoomScale = 1;
let previousFocus = null;
let activePreviewToken = "";

function makeElement(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function buildFilters() {
  filterContainer.replaceChildren();
  const categories = [
    "Semua",
    "Makalah",
    "Skripsi",
    "Laporan",
    "Surat",
    "Dokumen Lainnya",
  ];
  portfolioItems.forEach((item) => {
    if (!categories.includes(item.category)) categories.push(item.category);
  });
  categories.forEach((category) => {
    const button = makeElement(
      "button",
      `filter-button${category === activeFilter ? " is-active" : ""}`,
      category,
    );
    button.type = "button";
    button.dataset.category = category;
    button.setAttribute("aria-pressed", String(category === activeFilter));
    button.addEventListener("click", () => {
      activeFilter = category;
      filterContainer.querySelectorAll(".filter-button").forEach((filter) => {
        const selected = filter.dataset.category === activeFilter;
        filter.classList.toggle("is-active", selected);
        filter.setAttribute("aria-pressed", String(selected));
      });
      renderPortfolio();
    });
    filterContainer.append(button);
  });
}

function createThumbnail(item) {
  const wrapper = makeElement("div", "portfolio-thumb");
  const category = makeElement("span", "thumb-category", item.category);
  const paper = makeElement("div", "thumb-paper");
  paper.setAttribute("aria-hidden", "true");
  paper.append(makeElement("div", "thumb-brand", "DOKURA"));
  paper.append(makeElement("div", "thumb-title", item.title));
  paper.append(makeElement("div", "thumb-lines mid"));
  paper.append(makeElement("div", "thumb-lines"));
  paper.append(makeElement("div", "thumb-lines short"));
  paper.append(makeElement("div", "thumb-subtitle", "1. Pendahuluan"));
  paper.append(makeElement("div", "thumb-lines"));
  paper.append(makeElement("div", "thumb-lines mid"));
  paper.append(makeElement("div", "thumb-table"));
  paper.append(makeElement("div", "thumb-lines"));
  paper.append(makeElement("div", "thumb-lines short"));
  paper.append(makeElement("div", "thumb-watermark", ""));
  wrapper.append(
    category,
    paper,
    makeElement("span", "thumb-origin", item.origin),
  );
  return wrapper;
}

function renderPortfolio() {
  portfolioGrid.replaceChildren();
  const visibleItems =
    activeFilter === "Semua"
      ? portfolioItems
      : portfolioItems.filter((item) => item.category === activeFilter);
  visibleItems.forEach((item) => {
    const card = makeElement("article", "portfolio-card");
    card.append(createThumbnail(item));
    const body = makeElement("div", "portfolio-card-body");
    const meta = makeElement("div", "card-meta");
    meta.append(
      makeElement("span", "card-category", item.category.toUpperCase()),
    );
    meta.append(
      makeElement(
        "span",
        "card-pages",
        `${String(item.pages).padStart(2, "0")} HALAMAN`,
      ),
    );
    body.append(
      meta,
      makeElement("h3", "", item.title),
      makeElement("p", "", item.description),
    );
    const previewButton = makeElement(
      "button",
      "preview-trigger",
      "Lihat Preview",
    );
    previewButton.type = "button";
    previewButton.addEventListener("click", () => openPreview(item));
    body.append(previewButton);
    card.append(body);
    portfolioGrid.append(card);
  });
  document.querySelector("#portfolio-count").textContent = String(
    visibleItems.length,
  ).padStart(2, "0");
}

function documentParagraph(text) {
  return makeElement("p", "doc-paragraph", text);
}

function appendDocumentTable(container, item) {
  container.append(
    makeElement("p", "doc-caption", `Tabel 1.1  Ringkasan ${item.category}`),
  );
  const table = document.createElement("table");
  const head = document.createElement("thead");
  const headRow = document.createElement("tr");
  ["No.", "Aspek", "Keterangan"].forEach((label) =>
    headRow.append(makeElement("th", "", label)),
  );
  head.append(headRow);
  const body = document.createElement("tbody");
  [
    ["1", "Kelengkapan data", "Memadai"],
    ["2", "Konsistensi format", "Terstruktur"],
  ].forEach((row) => {
    const tableRow = document.createElement("tr");
    row.forEach((cell) => tableRow.append(makeElement("td", "", cell)));
    body.append(tableRow);
  });
  table.append(head, body);
  container.append(
    table,
    makeElement("p", "doc-source", "Sumber: Data ilustratif, 2025"),
  );
}

function renderPreviewPage() {
  previewPaper.replaceChildren();
  const watermark = makeElement("div", "preview-watermark");
  watermark.setAttribute("aria-hidden", "true");
  for (let index = 0; index < 5; index += 1) {
    watermark.append(makeElement("span", "", "DOKURA PORTFOLIO – SAMPLE ONLY"));
  }
  previewPaper.append(watermark);
  const content = makeElement("div", "preview-page-content");
  if (activeItem.kind === "letter") {
    content.append(makeElement("p", "doc-kicker", "DOKURA STUDIO"));
    content.append(makeElement("h3", "doc-title", "Surat Undangan"));
    content.append(
      documentParagraph(
        "Dengan hormat, kami mengundang Bapak dan Ibu untuk menghadiri kegiatan yang akan diselenggarakan sesuai rincian berikut.",
      ),
    );
    content.append(
      makeElement(
        "p",
        "doc-section",
        "Hari / Tanggal : Senin, 15 Desember 2025",
      ),
    );
    content.append(
      makeElement("p", "doc-section", "Waktu : 09.00 WIB – selesai"),
    );
    content.append(
      makeElement("p", "doc-section", "Tempat : Ruang Pertemuan Utama"),
    );
    content.append(
      documentParagraph(
        "Demikian undangan ini kami sampaikan. Atas perhatian dan kehadiran Bapak dan Ibu, kami ucapkan terima kasih.",
      ),
    );
    content.append(makeElement("p", "doc-section", "Hormat kami,"));
    content.append(makeElement("p", "doc-section", "Panitia Pelaksana"));
  } else if (activePage === 1 && activeItem.kind !== "references") {
    content.append(makeElement("p", "doc-kicker", "BAB I"));
    content.append(makeElement("h3", "doc-title", "Pendahuluan"));
    content.append(makeElement("h4", "doc-section", "1.1 Latar Belakang"));
    content.append(
      documentParagraph(
        `Dokumen ${activeItem.category.toLowerCase()} yang disusun dengan baik membantu pembaca memahami informasi secara terarah. Konsistensi struktur dan format mencerminkan ketelitian dalam penyampaian gagasan.`,
      ),
    );
    content.append(
      documentParagraph(
        "Penataan dokumen yang sistematis juga memudahkan pembaruan, peninjauan, dan penggunaan kembali informasi. Setiap bagian disusun dengan memperhatikan keterbacaan serta hubungan antarbab.",
      ),
    );
    content.append(makeElement("h4", "doc-section", "1.2 Rumusan Masalah"));
    content.append(
      documentParagraph(
        "Berdasarkan uraian tersebut, pembahasan ini diarahkan untuk mengidentifikasi unsur utama, menyusun informasi secara konsisten, dan merumuskan hasil dengan jelas.",
      ),
    );
    appendDocumentTable(content, activeItem);
    content.append(makeElement("h4", "doc-section", "1.3 Tujuan"));
    content.append(
      documentParagraph(
        "Contoh ini menunjukkan penerapan heading, paragraf, tabel, dan jarak yang konsisten dalam sebuah dokumen Microsoft Word.",
      ),
    );
  } else if (activeItem.kind === "references") {
    content.append(makeElement("p", "doc-kicker", "DAFTAR PUSTAKA"));
    content.append(makeElement("h3", "doc-title", "Referensi"));
    [
      "Arikunto, S. (2020). Prosedur penelitian: Suatu pendekatan praktik. Rineka Cipta.",
      "Creswell, J. W., & Creswell, J. D. (2018). Research design (5th ed.). SAGE Publications.",
      "Sugiyono. (2021). Metode penelitian kuantitatif, kualitatif, dan R&D. Alfabeta.",
    ].forEach((entry) => {
      const paragraph = documentParagraph(entry);
      paragraph.style.paddingLeft = "30px";
      paragraph.style.textIndent = "-30px";
      paragraph.style.marginBottom = "20px";
      content.append(paragraph);
    });
  } else {
    content.append(
      makeElement("p", "doc-kicker", activeItem.category.toUpperCase()),
    );
    content.append(makeElement("h3", "doc-title", activeItem.title));
    content.append(makeElement("h4", "doc-section", "Ringkasan"));
    content.append(
      documentParagraph(
        "Dokumen ini disusun untuk menyampaikan informasi secara ringkas, terstruktur, dan mudah dipahami. Setiap bagian mengikuti format yang konsisten agar pembaca dapat menemukan informasi dengan cepat.",
      ),
    );
    content.append(makeElement("h4", "doc-section", "Rincian"));
    content.append(
      documentParagraph(
        "Isi dokumen mencakup latar belakang, tujuan, metode pelaksanaan, hasil, serta catatan yang relevan dengan kebutuhan. Susunan bagian dapat disesuaikan dengan pedoman yang berlaku.",
      ),
    );
    appendDocumentTable(content, activeItem);
  }
  content.append(makeElement("span", "doc-page-number", String(activePage)));
  previewPaper.append(content);
  document.querySelector("#preview-page-number").textContent =
    String(activePage);
}

function renderRemotePreviewPage() {
  document.querySelector("#preview-page-number").textContent =
    String(activePage);
  previewPaper.replaceChildren();
  const image = makeElement("img", "preview-rendered-page");
  image.alt = `${activeItem.title}, halaman ${activePage}`;
  image.draggable = false;
  image.addEventListener(
    "error",
    () => {
      previewPaper.append(
        makeElement(
          "p",
          "preview-load-error",
          "Halaman preview tidak tersedia.",
        ),
      );
    },
    { once: true },
  );
  const watermark = makeElement("div", "preview-watermark");
  watermark.setAttribute("aria-hidden", "true");
  for (let index = 0; index < 5; index += 1) {
    watermark.append(makeElement("span", "", "DOKURA PORTFOLIO – SAMPLE ONLY"));
  }
  previewPaper.append(image, watermark);
  if (!activePreviewToken) {
    previewPaper.append(
      makeElement("p", "preview-load-error", "Membuka preview aman…"),
    );
    return;
  }
  image.src = `/api/preview/${encodeURIComponent(activeItem.id)}/page/${activePage}?token=${encodeURIComponent(activePreviewToken)}`;
}

async function loadServerPortfolio() {
  try {
    const response = await fetch("/api/portfolio", { cache: "no-store" });
    if (!response.ok) return;
    const entries = await response.json();
    if (!Array.isArray(entries) || entries.length === 0) return;
    portfolioItems = entries.map((entry) => ({ ...entry, remote: true }));
    if (
      activeFilter !== "Semua" &&
      !portfolioItems.some((item) => item.category === activeFilter)
    ) {
      activeFilter = "Semua";
    }
    activeItem = portfolioItems[0];
    buildFilters();
    renderPortfolio();
  } catch {
    // Keep the built-in sample cards when the static page is opened without Express.
  }
}

function setZoom(value, fitToViewport = false) {
  zoomScale = Math.min(2.2, Math.max(fitToViewport ? 0.3 : 0.5, value));
  previewPaper.style.transform = `scale(${zoomScale})`;
  previewPaper.style.transformOrigin = "top left";
  paperWrap.style.width = `${794 * zoomScale}px`;
  paperWrap.style.height = `${1123 * zoomScale}px`;
  document.querySelector("#zoom-value").textContent =
    `${Math.round(zoomScale * 100)}%`;
}

function fitPreview() {
  const stageStyles = getComputedStyle(previewStage);
  const availableWidth =
    previewStage.clientWidth -
    parseFloat(stageStyles.paddingLeft) -
    parseFloat(stageStyles.paddingRight);
  const availableHeight =
    previewStage.clientHeight -
    parseFloat(stageStyles.paddingTop) -
    parseFloat(stageStyles.paddingBottom);
  setZoom(Math.min(availableWidth / 794, availableHeight / 1123, 2.2), true);
  previewStage.scrollTo({ top: 0, left: 0, behavior: "instant" });
}

async function openPreview(item) {
  activeItem = item;
  activePage = 1;
  activePreviewToken = "";
  previousFocus = document.activeElement;
  document.querySelector("#preview-title").textContent = item.title;
  document.querySelector("#preview-meta").textContent =
    `${item.category} / ${item.origin} · ${item.pages} halaman`;
  document.querySelector("#preview-page-total").textContent = String(
    item.pages,
  );
  document.querySelector("#preview-order").href =
    `https://wa.me/${whatsappNumber}?text=${encodeURIComponent(`Halo Dokura, saya tertarik dengan format serupa untuk dokumen ${item.title}.`)}`;
  previewModal.classList.add("is-open");
  previewModal.setAttribute("aria-hidden", "false");
  document.body.classList.add("modal-open");
  if (item.remote) {
    renderRemotePreviewPage();
    try {
      const response = await fetch(
        `/api/portfolio/${encodeURIComponent(item.id)}/preview-session`,
        { method: "POST", cache: "no-store" },
      );
      if (!response.ok) throw new Error("Sesi preview tidak dapat dibuat.");
      const session = await response.json();
      if (
        !previewModal.classList.contains("is-open") ||
        activeItem.id !== item.id
      )
        return;
      activePreviewToken = session.token;
      renderRemotePreviewPage();
    } catch {
      if (
        previewModal.classList.contains("is-open") &&
        activeItem.id === item.id
      ) {
        previewPaper.replaceChildren(
          makeElement(
            "p",
            "preview-load-error",
            "Preview tidak dapat dimuat. Coba buka kembali.",
          ),
        );
      }
    }
  } else {
    renderPreviewPage();
  }
  requestAnimationFrame(() => {
    fitPreview();
    document.querySelector(".top-close").focus();
  });
}

function closePreview() {
  if (!previewModal.classList.contains("is-open")) return;
  previewModal.classList.remove("is-open");
  previewModal.setAttribute("aria-hidden", "true");
  document.body.classList.remove("modal-open");
  if (previousFocus && typeof previousFocus.focus === "function")
    previousFocus.focus();
}

function changePage(direction) {
  const pageCount = activeItem.pages;
  activePage = Math.min(pageCount, Math.max(1, activePage + direction));
  if (activeItem.remote) renderRemotePreviewPage();
  else renderPreviewPage();
  previewStage.scrollTo({ top: 0, behavior: "instant" });
}

function setCustomInput(select, input) {
  const showCustom = select.value === "custom";
  input.hidden = !showCustom;
  input.required = showCustom;
  if (showCustom) input.focus();
  else input.value = "";
}

buildFilters();
renderPortfolio();
loadServerPortfolio();
document.querySelector("#current-year").textContent = String(
  new Date().getFullYear(),
);

const observer = new IntersectionObserver(
  (entries, currentObserver) => {
    entries.forEach((entry) => {
      if (entry.isIntersecting) {
        entry.target.classList.add("is-visible");
        currentObserver.unobserve(entry.target);
      }
    });
  },
  { threshold: 0.12 },
);
document
  .querySelectorAll(".reveal")
  .forEach((element) => observer.observe(element));

const siteHeader = document.querySelector(".site-header");
const updateHeader = () =>
  siteHeader.classList.toggle("scrolled", window.scrollY > 12);
window.addEventListener("scroll", updateHeader, { passive: true });
updateHeader();

const menuToggle = document.querySelector(".menu-toggle");
const navLinks = document.querySelector("#nav-links");
const navItems = [...navLinks.querySelectorAll(".nav-link")];
menuToggle.addEventListener("click", () => {
  const isExpanded = menuToggle.getAttribute("aria-expanded") === "true";
  menuToggle.setAttribute("aria-expanded", String(!isExpanded));
  menuToggle.setAttribute(
    "aria-label",
    isExpanded ? "Buka menu" : "Tutup menu",
  );
  navLinks.classList.toggle("is-open", !isExpanded);
});
navItems.forEach((link) =>
  link.addEventListener("click", () => {
    navItems.forEach((item) => {
      const isActive = item === link;
      item.classList.toggle("active", isActive);
      if (isActive) item.setAttribute("aria-current", "page");
      else item.removeAttribute("aria-current");
    });
    navLinks.classList.remove("is-open");
    menuToggle.setAttribute("aria-expanded", "false");
    menuToggle.setAttribute("aria-label", "Buka menu");
  }),
);

const wordPaper = document.querySelector("#word-paper");
document.querySelectorAll(".mockup-tab").forEach((tab) =>
  tab.addEventListener("click", () => {
    const isRaw = tab.dataset.mockup === "raw";
    wordPaper.classList.toggle("is-raw", isRaw);
    document
      .querySelectorAll(".mockup-tab")
      .forEach((button) =>
        button.classList.toggle("is-active", button === tab),
      );
    wordPaper
      .querySelector(".polished-content")
      .setAttribute("aria-hidden", String(isRaw));
    wordPaper
      .querySelector(".raw-content")
      .setAttribute("aria-hidden", String(!isRaw));
  }),
);

document.querySelectorAll(".faq-question").forEach((question) =>
  question.addEventListener("click", () => {
    const selectedItem = question.closest(".faq-item");
    const shouldOpen = !selectedItem.classList.contains("is-open");
    document.querySelectorAll(".faq-item").forEach((item) => {
      item.classList.remove("is-open");
      item
        .querySelector(".faq-question")
        .setAttribute("aria-expanded", "false");
      item.querySelector(".faq-answer").hidden = true;
    });
    if (shouldOpen) {
      selectedItem.classList.add("is-open");
      question.setAttribute("aria-expanded", "true");
      selectedItem.querySelector(".faq-answer").hidden = false;
    }
  }),
);

const serviceSelect = document.querySelector("#service-choice");
const serviceCustom = document.querySelector("#service-custom");
const documentSelect = document.querySelector("#document-choice");
const documentCustom = document.querySelector("#document-custom");
serviceSelect.addEventListener("change", () =>
  setCustomInput(serviceSelect, serviceCustom),
);
documentSelect.addEventListener("change", () =>
  setCustomInput(documentSelect, documentCustom),
);
document.querySelector("#quick-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const name = document.querySelector("#customer-name").value.trim();
  const service =
    serviceSelect.value === "custom"
      ? serviceCustom.value.trim()
      : serviceSelect.value;
  const documentType =
    documentSelect.value === "custom"
      ? documentCustom.value.trim()
      : documentSelect.value;
  const note = document.querySelector("#customer-note").value.trim();
  const message = [
    `Halo Dokura, saya ${name}.`,
    `Saya ingin konsultasi: ${service}.`,
    `Jenis dokumen: ${documentType}.`,
    note ? `Catatan: ${note}` : "",
  ]
    .filter(Boolean)
    .join("\n");
  window.open(
    `https://wa.me/${whatsappNumber}?text=${encodeURIComponent(message)}`,
    "_blank",
    "noopener,noreferrer",
  );
});

document
  .querySelectorAll(".preview-close")
  .forEach((button) => button.addEventListener("click", closePreview));
document
  .querySelector("#preview-prev")
  .addEventListener("click", () => changePage(-1));
document
  .querySelector("#preview-next")
  .addEventListener("click", () => changePage(1));
document
  .querySelector("#zoom-out")
  .addEventListener("click", () => setZoom(zoomScale - 0.1));
document
  .querySelector("#zoom-in")
  .addEventListener("click", () => setZoom(zoomScale + 0.1));
document.querySelector("#zoom-fit").addEventListener("click", fitPreview);
window.addEventListener("resize", () => {
  if (previewModal.classList.contains("is-open")) fitPreview();
});
previewModal.addEventListener("click", (event) => {
  if (event.target === previewModal) closePreview();
});

previewModal.addEventListener("contextmenu", (event) => event.preventDefault());
previewModal.addEventListener("dragstart", (event) => event.preventDefault());
previewModal.addEventListener("copy", (event) => event.preventDefault());
previewModal.addEventListener("selectstart", (event) => event.preventDefault());
previewModal.addEventListener("keydown", (event) => {
  if (
    (event.ctrlKey || event.metaKey) &&
    ["s", "p", "c", "u"].includes(event.key.toLowerCase())
  ) {
    event.preventDefault();
    return;
  }
  if (event.key === "Escape") closePreview();
  if (event.key === "ArrowLeft") changePage(-1);
  if (event.key === "ArrowRight") changePage(1);
  if (event.key === "+" || event.key === "=") setZoom(zoomScale + 0.1);
  if (event.key === "-") setZoom(zoomScale - 0.1);
});
