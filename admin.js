let adminToken = null;
let setupMode = false;
let editingId = null;
let pendingDeleteId = null;

const authPanel = document.querySelector("#auth-panel");
const authForm = document.querySelector("#auth-form");
const authMessage = document.querySelector("#auth-message");
const dashboard = document.querySelector("#dashboard");
const logoutButton = document.querySelector("#logout-button");
const portfolioForm = document.querySelector("#portfolio-form");
const portfolioList = document.querySelector("#record-list");
const categorySelect = document.querySelector("#portfolio-category");
const customCategory = document.querySelector("#custom-category");
const fileInput = document.querySelector("#portfolio-file");
const deleteDialog = document.querySelector("#delete-dialog");
const formMessage = document.querySelector("#form-message");

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function setMessage(node, text, isError = false) {
  node.textContent = text;
  node.classList.toggle("is-error", isError);
}

async function api(url, options = {}) {
  const headers = new Headers(options.headers ?? {});
  if (adminToken) headers.set("Authorization", `Bearer ${adminToken}`);
  const response = await fetch(url, { ...options, headers, cache: "no-store" });
  if (response.status === 204) return null;
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401 && adminToken) expireSession();
    throw new Error(payload.error || "Permintaan tidak berhasil.");
  }
  return payload;
}

function expireSession() {
  adminToken = null;
  dashboard.hidden = true;
  logoutButton.hidden = true;
  authPanel.hidden = false;
  setMessage(authMessage, "Sesi berakhir. Silakan masuk kembali.", true);
}

function showDashboard() {
  authPanel.hidden = true;
  dashboard.hidden = false;
  logoutButton.hidden = false;
  loadPortfolio();
}

async function initializeAuth() {
  try {
    const state = await api("/api/admin/status");
    setupMode = Boolean(state.setupRequired);
    document.querySelector("#auth-kicker").textContent = setupMode
      ? "FIRST-TIME SETUP"
      : "ADMIN ACCESS";
    document.querySelector("#auth-title").textContent = setupMode
      ? "Buat password admin"
      : "Masuk ke dashboard";
    document.querySelector("#auth-description").textContent = setupMode
      ? "Password baru disimpan sebagai hash scrypt di server. Gunakan minimal 12 karakter."
      : "Gunakan password admin untuk melanjutkan.";
    document.querySelector("#password-requirement").textContent = setupMode
      ? "MIN. 12 KARAKTER"
      : "";
    document.querySelector("#admin-password").autocomplete = setupMode
      ? "new-password"
      : "current-password";
    document
      .querySelector("#auth-submit")
      .replaceChildren(
        document.createTextNode(setupMode ? "Simpan password " : "Masuk "),
        element("span", "", "→"),
      );
  } catch (error) {
    setMessage(authMessage, error.message, true);
  }
}

authForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const passwordInput = document.querySelector("#admin-password");
  const password = passwordInput.value;
  if (setupMode && password.length < 12) {
    setMessage(authMessage, "Password setup minimal 12 karakter.", true);
    return;
  }
  const submit = document.querySelector("#auth-submit");
  submit.disabled = true;
  setMessage(
    authMessage,
    setupMode ? "Menyimpan password..." : "Memverifikasi...",
  );
  try {
    const result = await api(
      setupMode ? "/api/admin/setup" : "/api/admin/login",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      },
    );
    adminToken = result.token;
    passwordInput.value = "";
    showDashboard();
  } catch (error) {
    setMessage(authMessage, error.message, true);
  } finally {
    submit.disabled = false;
  }
});

logoutButton.addEventListener("click", async () => {
  try {
    if (adminToken) await api("/api/admin/logout", { method: "POST" });
  } catch {
    // Token dihapus di browser walaupun sesi server sudah kedaluwarsa.
  }
  expireSession();
});

function buildRecord(entry) {
  const card = element("article", "record-card");
  const main = element("div", "record-main");
  const meta = element("div", "record-meta");
  meta.append(element("span", "record-category", entry.category.toUpperCase()));
  meta.append(element("span", "record-origin", entry.origin));
  main.append(
    meta,
    element("h3", "", entry.title),
    element("p", "", entry.description),
  );
  const details = element("div", "record-details");
  details.append(element("span", "", `${entry.pages} HALAMAN`));
  details.append(
    element(
      "span",
      "",
      `DIPERBARUI ${new Date(entry.updatedAt).toLocaleDateString("id-ID")}`,
    ),
  );
  main.append(details);
  const actions = element("div", "record-actions");
  const edit = element("button", "", "Edit");
  edit.type = "button";
  edit.setAttribute("aria-label", `Edit ${entry.title}`);
  edit.addEventListener("click", () => beginEdit(entry));
  const remove = element("button", "delete-record", "Hapus");
  remove.type = "button";
  remove.setAttribute("aria-label", `Hapus ${entry.title}`);
  remove.addEventListener("click", () => beginDelete(entry));
  actions.append(edit, remove);
  card.append(main, actions);
  return card;
}

async function loadPortfolio() {
  const refresh = document.querySelector("#refresh-button");
  refresh.disabled = true;
  try {
    const entries = await api("/api/admin/portfolio");
    portfolioList.replaceChildren();
    entries.forEach((entry) => portfolioList.append(buildRecord(entry)));
    document.querySelector("#record-count").textContent = String(
      entries.length,
    ).padStart(2, "0");
    document.querySelector("#empty-state").hidden = entries.length !== 0;
  } catch (error) {
    setMessage(formMessage, error.message, true);
  } finally {
    refresh.disabled = false;
  }
}

document
  .querySelector("#refresh-button")
  .addEventListener("click", loadPortfolio);

function setCustomCategoryState() {
  const isCustom = categorySelect.value === "__other__";
  customCategory.hidden = !isCustom;
  customCategory.required = isCustom;
  if (!isCustom) customCategory.value = "";
}
categorySelect.addEventListener("change", setCustomCategoryState);

function resetEditor() {
  editingId = null;
  portfolioForm.reset();
  customCategory.hidden = true;
  customCategory.required = false;
  fileInput.required = false;
  document.querySelector("#editor-title").textContent = "Tambah portofolio";
  document
    .querySelector("#save-button")
    .replaceChildren(
      document.createTextNode("Simpan portofolio "),
      element("span", "", "→"),
    );
  document.querySelector("#file-requirement").textContent = "*";
  document.querySelector("#file-note").textContent =
    "DOCX atau PDF, maksimal 15 MB. File disimpan privat.";
  document.querySelector("#cancel-edit").hidden = true;
  setMessage(formMessage, "");
}

function beginEdit(entry) {
  editingId = entry.id;
  document.querySelector("#portfolio-title").value = entry.title;
  document.querySelector("#portfolio-description").value = entry.description;
  const optionExists = [...categorySelect.options].some(
    (option) =>
      option.value === entry.category || option.textContent === entry.category,
  );
  if (optionExists) {
    categorySelect.value = entry.category;
    customCategory.hidden = true;
    customCategory.required = false;
  } else {
    categorySelect.value = "__other__";
    customCategory.hidden = false;
    customCategory.required = true;
    customCategory.value = entry.category;
  }
  fileInput.value = "";
  fileInput.required = false;
  document.querySelector("#editor-title").textContent = "Edit portofolio";
  document
    .querySelector("#save-button")
    .replaceChildren(
      document.createTextNode("Simpan perubahan "),
      element("span", "", "→"),
    );
  document.querySelector("#file-requirement").textContent = "OPSIONAL";
  document.querySelector("#file-note").textContent =
    "Pilih file baru hanya jika ingin mengganti dokumen.";
  document.querySelector("#cancel-edit").hidden = false;
  setMessage(formMessage, "");
  document
    .querySelector("#editor-title")
    .scrollIntoView({ behavior: "smooth", block: "start" });
}

document.querySelector("#cancel-edit").addEventListener("click", resetEditor);

function validateSelectedFile(file) {
  if (!file) return true;
  const extension = file.name.split(".").pop().toLowerCase();
  if (extension !== "docx" && extension !== "pdf")
    throw new Error("Pilih file dengan ekstensi .docx atau .pdf.");
  if (file.size > 15 * 1024 * 1024)
    throw new Error("Ukuran file maksimal 15 MB.");
  return true;
}

portfolioForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  setMessage(formMessage, "");
  const title = document.querySelector("#portfolio-title").value.trim();
  const description = document
    .querySelector("#portfolio-description")
    .value.trim();
  const category =
    categorySelect.value === "__other__"
      ? customCategory.value.trim()
      : categorySelect.value;
  const file = fileInput.files[0];
  try {
    if (title.length < 2 || title.length > 120)
      throw new Error("Judul wajib diisi (2–120 karakter).");
    if (category.length < 2 || category.length > 50)
      throw new Error("Kategori wajib diisi (2–50 karakter).");
    if (description.length < 2 || description.length > 240)
      throw new Error("Deskripsi wajib diisi (2–240 karakter).");
    validateSelectedFile(file);
    if (!editingId && !file)
      throw new Error("Pilih file DOCX atau PDF untuk portofolio baru.");
  } catch (error) {
    setMessage(formMessage, error.message, true);
    return;
  }
  const data = new FormData();
  data.set("title", title);
  data.set("category", category);
  data.set("description", description);
  if (file) data.set("file", file);
  const saveButton = document.querySelector("#save-button");
  saveButton.disabled = true;
  setMessage(
    formMessage,
    file
      ? "Mengunggah dan membuat preview halaman..."
      : "Menyimpan perubahan...",
  );
  try {
    await api(
      editingId
        ? `/api/admin/portfolio/${encodeURIComponent(editingId)}`
        : "/api/admin/portfolio",
      {
        method: editingId ? "PUT" : "POST",
        body: data,
      },
    );
    resetEditor();
    setMessage(formMessage, "Portofolio berhasil disimpan.");
    await loadPortfolio();
  } catch (error) {
    setMessage(formMessage, error.message, true);
  } finally {
    saveButton.disabled = false;
  }
});

function beginDelete(entry) {
  pendingDeleteId = entry.id;
  document.querySelector("#delete-copy").textContent =
    `“${entry.title}” beserta file privat dan preview halamannya akan dihapus permanen.`;
  deleteDialog.showModal();
}

document
  .querySelector("#confirm-delete")
  .addEventListener("click", async () => {
    if (!pendingDeleteId) return;
    const confirmButton = document.querySelector("#confirm-delete");
    confirmButton.disabled = true;
    try {
      await api(`/api/admin/portfolio/${encodeURIComponent(pendingDeleteId)}`, {
        method: "DELETE",
      });
      deleteDialog.close();
      pendingDeleteId = null;
      if (editingId) resetEditor();
      setMessage(formMessage, "Portofolio dan file privat berhasil dihapus.");
      await loadPortfolio();
    } catch (error) {
      document.querySelector("#delete-copy").textContent = error.message;
    } finally {
      confirmButton.disabled = false;
    }
  });

deleteDialog.addEventListener("close", () => {
  pendingDeleteId = null;
});
initializeAuth();
