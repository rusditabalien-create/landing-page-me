import "dotenv/config";
import {
  createHmac,
  randomBytes,
  randomUUID,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import express, {
  type NextFunction,
  type Request,
  type Response,
} from "express";
import helmet from "helmet";
import multer from "multer";
import { rateLimit } from "express-rate-limit";
import sharp from "sharp";
import { convertDocument } from "./docxConverter.js";

type PortfolioEntry = {
  id: string;
  title: string;
  category: string;
  description: string;
  pages: number;
  origin: "Sample Work" | "Portofolio";
  createdAt: string;
  updatedAt: string;
  fileName: string | null;
  mediaNames: string[];
};
type AdminAuthFile = { salt: string; hash: string; createdAt: string };
type AdminSession = { expiresAt: number };

const ROOT = process.cwd();
const PRIVATE_ROOT = path.join(ROOT, "private_storage");
const UPLOADS_ROOT = path.join(PRIVATE_ROOT, "uploads");
const PREVIEWS_ROOT = path.join(PRIVATE_ROOT, "previews");
const PORTFOLIO_FILE = path.join(PRIVATE_ROOT, "portfolio.json");
const ADMIN_AUTH_FILE = path.join(PRIVATE_ROOT, "admin-auth.json");
const configuredPort = Number.parseInt(process.env.PORT ?? "", 10);
const PORT =
  Number.isInteger(configuredPort) &&
  configuredPort > 0 &&
  configuredPort <= 65535
    ? configuredPort
    : 3000;
const HOST = process.env.HOST || "0.0.0.0";
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD ?? "";
const SESSION_SECRET =
  process.env.SESSION_SECRET || randomBytes(32).toString("hex");
const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;
const PREVIEW_TTL_MS = 10 * 60 * 1000;
const ADMIN_TTL_MS = 8 * 60 * 60 * 1000;
const adminSessions = new Map<string, AdminSession>();
const previewCategories = [
  "Makalah",
  "Skripsi",
  "Laporan",
  "Surat",
  "Dokumen Lainnya",
];
let portfolio: PortfolioEntry[] = [];
let writeQueue = Promise.resolve();

class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function equalConstantTime(left: string, right: string): boolean {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);
  return (
    leftBuffer.length === rightBuffer.length &&
    timingSafeEqual(leftBuffer, rightBuffer)
  );
}

function sign(value: string): string {
  return createHmac("sha256", SESSION_SECRET).update(value).digest("base64url");
}

function safeId(value: string): boolean {
  return /^[a-zA-Z0-9_-]{1,80}$/.test(value);
}

function publicEntry(entry: PortfolioEntry) {
  return {
    id: entry.id,
    title: entry.title,
    category: entry.category,
    description: entry.description,
    pages: entry.pages,
    origin: entry.origin,
    updatedAt: entry.updatedAt,
    hasPreview: entry.pages > 0,
  };
}

async function persistPortfolio(): Promise<void> {
  writeQueue = writeQueue.then(async () => {
    const temporary = `${PORTFOLIO_FILE}.${randomUUID()}.tmp`;
    await fs.writeFile(temporary, JSON.stringify(portfolio, null, 2), {
      mode: 0o600,
    });
    await fs.rename(temporary, PORTFOLIO_FILE);
  });
  await writeQueue;
}

function safeSvgText(value: string): string {
  return value.replace(
    /[&<>"']/g,
    (char) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&apos;",
      })[char] ?? char,
  );
}

async function createSamplePreview(
  id: string,
  title: string,
  category: string,
): Promise<void> {
  const directory = path.join(PREVIEWS_ROOT, id);
  await fs.mkdir(directory, { recursive: true });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="794" height="1123"><rect width="794" height="1123" fill="#fff"/><g fill="#142b4a" font-family="Georgia,serif"><text x="397" y="180" text-anchor="middle" font-size="18" font-weight="bold">DOKURA PORTFOLIO — SAMPLE ONLY</text><text x="397" y="250" text-anchor="middle" font-size="25" font-weight="bold">${safeSvgText(category.toUpperCase())}</text><text x="397" y="295" text-anchor="middle" font-size="18">${safeSvgText(title)}</text><text x="92" y="385" font-size="15" font-weight="bold">BAB I — PENDAHULUAN</text><text x="92" y="430" font-size="14">Dokumen contoh dengan tata letak akademik yang rapi dan terstruktur.</text><text x="92" y="458" font-size="14">Contoh ini memperlihatkan margin, hierarki judul, dan jarak paragraf.</text><text x="92" y="520" font-size="15" font-weight="bold">Tabel 1.1 Ringkasan Data</text><line x1="92" y1="540" x2="702" y2="540" stroke="#142b4a"/><text x="105" y="570" font-size="13" font-weight="bold">No.</text><text x="220" y="570" font-size="13" font-weight="bold">Aspek</text><text x="530" y="570" font-size="13" font-weight="bold">Keterangan</text><line x1="92" y1="583" x2="702" y2="583" stroke="#142b4a"/><text x="105" y="615" font-size="13">1</text><text x="220" y="615" font-size="13">Kelengkapan data</text><text x="530" y="615" font-size="13">Memadai</text><text x="105" y="650" font-size="13">2</text><text x="220" y="650" font-size="13">Konsistensi format</text><text x="530" y="650" font-size="13">Terstruktur</text><line x1="92" y1="667" x2="702" y2="667" stroke="#142b4a"/><text x="397" y="570" text-anchor="middle" transform="rotate(-35 397 570)" font-family="monospace" font-size="35" fill="#3478f6" opacity=".1">DOKURA PORTFOLIO — SAMPLE ONLY</text></g></svg>`;
  await sharp(Buffer.from(svg)).png().toFile(path.join(directory, "1.png"));
}

async function initializeStorage(): Promise<void> {
  await fs.mkdir(UPLOADS_ROOT, { recursive: true, mode: 0o700 });
  await fs.mkdir(PREVIEWS_ROOT, { recursive: true, mode: 0o700 });
  try {
    const data = JSON.parse(
      await fs.readFile(PORTFOLIO_FILE, "utf8"),
    ) as PortfolioEntry[];
    if (!Array.isArray(data))
      throw new Error("portfolio.json must contain an array");
    portfolio = data;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    const samples = [
      [
        "sample-makalah",
        "Makalah Komunikasi Digital",
        "Makalah",
        "Struktur bab dan tabel akademik yang konsisten.",
      ],
      [
        "sample-skripsi",
        "Skripsi Manajemen Pemasaran",
        "Skripsi",
        "Hierarki heading dan penomoran halaman.",
      ],
      [
        "sample-laporan",
        "Laporan Praktik Lapangan",
        "Laporan",
        "Format laporan formal dengan tabel data.",
      ],
      [
        "sample-surat",
        "Surat Undangan Resmi",
        "Surat",
        "Tata letak surat resmi yang bersih dan proporsional.",
      ],
    ];
    const now = new Date().toISOString();
    portfolio = samples.map(([id, title, category, description]) => ({
      id,
      title,
      category,
      description,
      pages: 1,
      origin: "Sample Work",
      createdAt: now,
      updatedAt: now,
      fileName: null,
      mediaNames: [],
    }));
    for (const entry of portfolio)
      await createSamplePreview(entry.id, entry.title, entry.category);
    await persistPortfolio();
  }
  for (const entry of portfolio) {
    if (!safeId(entry.id))
      throw new Error("portfolio.json contains an invalid id");
  }
}

function readAdminAuth(): Promise<AdminAuthFile | null> {
  return fs
    .readFile(ADMIN_AUTH_FILE, "utf8")
    .then((value) => JSON.parse(value) as AdminAuthFile)
    .catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
}

function createAdminToken(): string {
  const id = randomBytes(18).toString("base64url");
  const expiresAt = Date.now() + ADMIN_TTL_MS;
  adminSessions.set(id, { expiresAt });
  const payload = `${id}.${expiresAt}`;
  return `${payload}.${sign(`admin:${payload}`)}`;
}

function verifyAdminToken(request: Request): string | null {
  const header = request.header("authorization") ?? "";
  const match = /^Bearer ([A-Za-z0-9_.-]+)$/.exec(header);
  if (!match) return null;
  const pieces = match[1].split(".");
  if (pieces.length !== 3) return null;
  const [id, rawExpiry, signature] = pieces;
  const expiresAt = Number(rawExpiry);
  const session = adminSessions.get(id);
  const payload = `${id}.${rawExpiry}`;
  if (
    !session ||
    session.expiresAt !== expiresAt ||
    expiresAt <= Date.now() ||
    !equalConstantTime(signature, sign(`admin:${payload}`))
  ) {
    adminSessions.delete(id);
    return null;
  }
  return id;
}

function requireAdmin(
  request: Request,
  response: Response,
  next: NextFunction,
): void {
  const sessionId = verifyAdminToken(request);
  if (!sessionId) {
    response
      .status(401)
      .json({ error: "Sesi admin tidak valid atau telah berakhir." });
    return;
  }
  response.locals.adminSessionId = sessionId;
  next();
}

function previewToken(id: string): string {
  const expiresAt = Date.now() + PREVIEW_TTL_MS;
  const nonce = randomBytes(12).toString("base64url");
  const payload = `${id}.${expiresAt}.${nonce}`;
  return `${payload}.${sign(`preview:${payload}`)}`;
}

function verifyPreviewToken(token: string, id: string): boolean {
  const pieces = token.split(".");
  if (pieces.length !== 4) return false;
  const [tokenId, rawExpiry, nonce, signature] = pieces;
  const expiresAt = Number(rawExpiry);
  if (
    tokenId !== id ||
    !Number.isSafeInteger(expiresAt) ||
    expiresAt <= Date.now() ||
    expiresAt > Date.now() + PREVIEW_TTL_MS + 5_000
  )
    return false;
  return equalConstantTime(
    signature,
    sign(`preview:${tokenId}.${rawExpiry}.${nonce}`),
  );
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 1, fields: 12 },
});
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 8,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { error: "Terlalu banyak percobaan. Coba lagi beberapa saat." },
});
const setupLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 5,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { error: "Batas setup tercapai. Coba lagi nanti." },
});

function validateUpload(file: Express.Multer.File): ".docx" | ".pdf" {
  const extension = path.extname(file.originalname).toLowerCase();
  if (extension !== ".docx" && extension !== ".pdf")
    throw new ApiError(400, "File harus berformat .docx atau .pdf.");
  if (file.size < 8 || file.size > MAX_UPLOAD_BYTES)
    throw new ApiError(400, "Ukuran file maksimal 15 MB.");
  if (extension === ".pdf") {
    if (file.buffer.subarray(0, 5).toString("ascii") !== "%PDF-")
      throw new ApiError(400, "Isi file tidak sesuai dengan format PDF.");
  } else {
    if (file.buffer.subarray(0, 4).toString("hex") !== "504b0304")
      throw new ApiError(400, "Isi file tidak sesuai dengan format DOCX.");
  }
  return extension;
}

async function validateDocxArchive(file: Express.Multer.File): Promise<void> {
  if (path.extname(file.originalname).toLowerCase() !== ".docx") return;
  try {
    const zip = await (
      await import("jszip")
    ).default.loadAsync(file.buffer, { checkCRC32: false });
    if (!zip.file("[Content_Types].xml") || !zip.file("word/document.xml"))
      throw new Error("missing core parts");
    const parts = Object.values(zip.files) as Array<{
      _data?: { uncompressedSize?: number };
    }>;
    const expandedSize = parts.reduce(
      (total, part) => total + (part._data?.uncompressedSize ?? 0),
      0,
    );
    if (parts.length > 5000 || expandedSize > 250 * 1024 * 1024)
      throw new Error("archive limits exceeded");
  } catch {
    throw new ApiError(400, "Struktur DOCX tidak valid atau rusak.");
  }
}

function validateFields(body: Record<string, unknown>): {
  title: string;
  category: string;
  description: string;
} {
  const title = String(body.title ?? "").trim();
  const category = String(body.category ?? "").trim();
  const description = String(body.description ?? "").trim();
  if (title.length < 2 || title.length > 120)
    throw new ApiError(400, "Judul wajib diisi (2–120 karakter).");
  if (category.length < 2 || category.length > 50)
    throw new ApiError(400, "Kategori wajib diisi (2–50 karakter).");
  if (description.length < 2 || description.length > 240)
    throw new ApiError(400, "Deskripsi wajib diisi (2–240 karakter).");
  return { title, category, description };
}

function within(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate);
  return (
    relative !== "" &&
    !relative.startsWith(`..${path.sep}`) &&
    relative !== ".." &&
    !path.isAbsolute(relative)
  );
}

async function removeStoredEntry(entry: PortfolioEntry): Promise<void> {
  if (entry.fileName && /^[a-f0-9-]+\.(docx|pdf)$/.test(entry.fileName)) {
    await fs.rm(path.join(UPLOADS_ROOT, entry.fileName), { force: true });
  }
  if (safeId(entry.id))
    await fs.rm(path.join(PREVIEWS_ROOT, entry.id), {
      recursive: true,
      force: true,
    });
}

async function convertUploadedFile(
  id: string,
  file: Express.Multer.File,
): Promise<{
  fileName: string;
  pageCount: number;
  mediaNames: string[];
  temporaryPreviewDirectory: string;
}> {
  const extension = validateUpload(file);
  await validateDocxArchive(file);
  const fileName = `${randomUUID()}${extension}`;
  const uploadPath = path.join(UPLOADS_ROOT, fileName);
  const temporaryPreviewDirectory = path.join(
    PREVIEWS_ROOT,
    `.tmp-${id}-${randomUUID()}`,
  );
  await fs.writeFile(uploadPath, file.buffer, { flag: "wx", mode: 0o600 });
  try {
    const converted = await convertDocument(
      uploadPath,
      temporaryPreviewDirectory,
    );
    if (converted.pageCount < 1)
      throw new ApiError(422, "Dokumen tidak menghasilkan halaman preview.");
    return {
      fileName,
      pageCount: converted.pageCount,
      mediaNames: converted.mediaNames,
      temporaryPreviewDirectory,
    };
  } catch (error) {
    await fs.rm(uploadPath, { force: true });
    await fs.rm(temporaryPreviewDirectory, { recursive: true, force: true });
    throw new ApiError(
      422,
      error instanceof Error
        ? `Konversi dokumen gagal: ${error.message}`
        : "Konversi dokumen gagal.",
    );
  }
}

async function installPreviewDirectory(
  id: string,
  temporaryDirectory: string,
): Promise<string | null> {
  const finalDirectory = path.join(PREVIEWS_ROOT, id);
  const backupDirectory = path.join(
    PREVIEWS_ROOT,
    `.old-${id}-${randomUUID()}`,
  );
  let hadPrevious = false;
  try {
    await fs.rename(finalDirectory, backupDirectory);
    hadPrevious = true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  try {
    await fs.rename(temporaryDirectory, finalDirectory);
  } catch (error) {
    if (hadPrevious)
      await fs.rename(backupDirectory, finalDirectory).catch(() => undefined);
    throw error;
  }
  return hadPrevious ? backupDirectory : null;
}

const app = express();
app.disable("x-powered-by");
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        baseUri: ["'self'"],
        objectSrc: ["'none'"],
        frameAncestors: ["'none'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
        fontSrc: ["'self'", "https://fonts.gstatic.com", "data:"],
        imgSrc: ["'self'", "data:", "blob:"],
        connectSrc: ["'self'"],
      },
    },
  }),
);
app.use(express.json({ limit: "100kb" }));
app.use(express.urlencoded({ extended: false, limit: "100kb" }));

const frontendFiles: Record<string, string> = {
  "/": "index.html",
  "/index.html": "index.html",
  "/style.css": "style.css",
  "/script.js": "script.js",
  "/admin.html": "admin.html",
  "/admin.css": "admin.css",
  "/admin.js": "admin.js",
};
for (const [route, fileName] of Object.entries(frontendFiles)) {
  app.get(route, (_request, response) =>
    response.sendFile(path.join(ROOT, fileName)),
  );
}
app.get("/admin", (_request, response) =>
  response.sendFile(path.join(ROOT, "admin.html")),
);
app.use(
  "/image",
  express.static(path.join(ROOT, "image"), {
    dotfiles: "deny",
    index: false,
    fallthrough: false,
    maxAge: "1h",
  }),
);

app.get("/api/portfolio", (_request, response) => {
  response.setHeader("Cache-Control", "no-store, private");
  response.json(portfolio.map(publicEntry));
});

app.get("/api/admin/status", async (_request, response, next) => {
  try {
    const auth = await readAdminAuth();
    response.setHeader("Cache-Control", "no-store, private");
    response.json({ setupRequired: !ADMIN_PASSWORD && !auth });
  } catch (error) {
    next(error);
  }
});

app.post("/api/admin/setup", setupLimiter, async (request, response, next) => {
  try {
    if (ADMIN_PASSWORD || (await readAdminAuth()))
      throw new ApiError(409, "Password admin sudah dikonfigurasi.");
    const password = String(request.body.password ?? "");
    if (password.length < 12 || password.length > 256)
      throw new ApiError(
        400,
        "Password setup harus terdiri dari 12–256 karakter.",
      );
    const salt = randomBytes(16).toString("hex");
    const hash = scryptSync(password, salt, 64).toString("hex");
    const temporary = `${ADMIN_AUTH_FILE}.${randomUUID()}.tmp`;
    await fs.writeFile(
      temporary,
      JSON.stringify({
        salt,
        hash,
        createdAt: new Date().toISOString(),
      } satisfies AdminAuthFile),
      { mode: 0o600, flag: "wx" },
    );
    try {
      await fs.rename(temporary, ADMIN_AUTH_FILE);
    } catch (error) {
      await fs.rm(temporary, { force: true });
      throw error;
    }
    response
      .status(201)
      .json({ token: createAdminToken(), expiresIn: ADMIN_TTL_MS });
  } catch (error) {
    next(error);
  }
});

app.post("/api/admin/login", loginLimiter, async (request, response, next) => {
  try {
    const password = String(request.body.password ?? "");
    let valid = false;
    if (ADMIN_PASSWORD) valid = equalConstantTime(password, ADMIN_PASSWORD);
    else {
      const auth = await readAdminAuth();
      if (auth)
        valid = equalConstantTime(
          scryptSync(password, auth.salt, 64).toString("hex"),
          auth.hash,
        );
    }
    if (!valid) throw new ApiError(401, "Password tidak cocok.");
    response.setHeader("Cache-Control", "no-store, private");
    response.json({ token: createAdminToken(), expiresIn: ADMIN_TTL_MS });
  } catch (error) {
    next(error);
  }
});

app.post("/api/admin/logout", requireAdmin, (request, response) => {
  const token = request.header("authorization")?.slice("Bearer ".length) ?? "";
  const id = token.split(".")[0];
  adminSessions.delete(id);
  response.status(204).end();
});

app.get("/api/admin/portfolio", requireAdmin, (_request, response) => {
  response.setHeader("Cache-Control", "no-store, private");
  response.json(portfolio.map(publicEntry));
});

app.post(
  "/api/admin/portfolio",
  requireAdmin,
  upload.single("file"),
  async (request, response, next) => {
    let stored: Awaited<ReturnType<typeof convertUploadedFile>> | null = null;
    try {
      const fields = validateFields(request.body as Record<string, unknown>);
      if (!request.file)
        throw new ApiError(400, "File DOCX atau PDF wajib dipilih.");
      const id = randomUUID();
      stored = await convertUploadedFile(id, request.file);
      await installPreviewDirectory(id, stored.temporaryPreviewDirectory);
      const now = new Date().toISOString();
      const entry: PortfolioEntry = {
        id,
        ...fields,
        pages: stored.pageCount,
        origin: "Portofolio",
        createdAt: now,
        updatedAt: now,
        fileName: stored.fileName,
        mediaNames: stored.mediaNames,
      };
      portfolio.unshift(entry);
      await persistPortfolio();
      response.status(201).json(publicEntry(entry));
    } catch (error) {
      if (stored) {
        await fs.rm(path.join(UPLOADS_ROOT, stored.fileName), { force: true });
        await fs.rm(stored.temporaryPreviewDirectory, {
          recursive: true,
          force: true,
        });
      }
      next(error);
    }
  },
);

app.put(
  "/api/admin/portfolio/:id",
  requireAdmin,
  upload.single("file"),
  async (request, response, next) => {
    let stored: Awaited<ReturnType<typeof convertUploadedFile>> | null = null;
    let backupDirectory: string | null = null;
    try {
      const entry = portfolio.find((item) => item.id === request.params.id);
      if (!entry || !safeId(entry.id))
        throw new ApiError(404, "Portofolio tidak ditemukan.");
      const fields = validateFields(request.body as Record<string, unknown>);
      const oldFileName = entry.fileName;
      if (request.file) {
        stored = await convertUploadedFile(entry.id, request.file);
        backupDirectory = await installPreviewDirectory(
          entry.id,
          stored.temporaryPreviewDirectory,
        );
        entry.fileName = stored.fileName;
        entry.pages = stored.pageCount;
        entry.mediaNames = stored.mediaNames;
      }
      Object.assign(entry, fields, {
        origin: "Portofolio",
        updatedAt: new Date().toISOString(),
      });
      await persistPortfolio();
      if (oldFileName && oldFileName !== entry.fileName)
        await fs.rm(path.join(UPLOADS_ROOT, oldFileName), { force: true });
      if (backupDirectory)
        await fs.rm(backupDirectory, { recursive: true, force: true });
      response.json(publicEntry(entry));
    } catch (error) {
      if (stored) {
        await fs.rm(path.join(UPLOADS_ROOT, stored.fileName), { force: true });
        await fs.rm(stored.temporaryPreviewDirectory, {
          recursive: true,
          force: true,
        });
        if (backupDirectory) {
          const finalDirectory = path.join(PREVIEWS_ROOT, request.params.id);
          await fs.rm(finalDirectory, { recursive: true, force: true });
          await fs
            .rename(backupDirectory, finalDirectory)
            .catch(() => undefined);
        }
      }
      next(error);
    }
  },
);

app.delete(
  "/api/admin/portfolio/:id",
  requireAdmin,
  async (request, response, next) => {
    try {
      const index = portfolio.findIndex(
        (entry) => entry.id === request.params.id,
      );
      if (index < 0) throw new ApiError(404, "Portofolio tidak ditemukan.");
      const [entry] = portfolio.splice(index, 1);
      await persistPortfolio();
      await removeStoredEntry(entry);
      response.status(204).end();
    } catch (error) {
      next(error);
    }
  },
);

app.post("/api/portfolio/:id/preview-session", (request, response) => {
  const entry = portfolio.find((item) => item.id === request.params.id);
  if (!entry || !safeId(entry.id) || entry.pages < 1)
    throw new ApiError(404, "Preview tidak ditemukan.");
  response.setHeader("Cache-Control", "no-store, private");
  response.json({
    token: previewToken(entry.id),
    expiresIn: PREVIEW_TTL_MS,
    pageCount: entry.pages,
  });
});

app.get("/api/preview/:id/page/:pageNum", async (request, response, next) => {
  try {
    const entry = portfolio.find((item) => item.id === request.params.id);
    const pageNum = Number(request.params.pageNum);
    const token = String(request.query.token ?? "");
    if (!entry || !safeId(entry.id) || !verifyPreviewToken(token, entry.id))
      throw new ApiError(403, "Token preview tidak valid atau kedaluwarsa.");
    if (!Number.isSafeInteger(pageNum) || pageNum < 1 || pageNum > entry.pages)
      throw new ApiError(404, "Halaman tidak ditemukan.");
    const previewRoot = path.resolve(PREVIEWS_ROOT, entry.id);
    const filePath = path.resolve(previewRoot, `${pageNum}.png`);
    if (!within(previewRoot, filePath))
      throw new ApiError(400, "Path preview tidak valid.");
    await fs.access(filePath);
    response.set({
      "Cache-Control": "no-store, private",
      Pragma: "no-cache",
      "X-Content-Type-Options": "nosniff",
    });
    response.type("png").sendFile(filePath);
  } catch (error) {
    next(error);
  }
});

app.get("/api/preview/:id/media/:name", async (request, response, next) => {
  try {
    const entry = portfolio.find((item) => item.id === request.params.id);
    const token = String(request.query.token ?? "");
    const name = request.params.name;
    if (!entry || !safeId(entry.id) || !verifyPreviewToken(token, entry.id))
      throw new ApiError(403, "Token preview tidak valid atau kedaluwarsa.");
    if (
      !/^[a-zA-Z0-9._-]{1,120}$/.test(name) ||
      !entry.mediaNames.includes(name)
    )
      throw new ApiError(404, "Media tidak ditemukan.");
    const mediaRoot = path.resolve(PREVIEWS_ROOT, entry.id, "media");
    const filePath = path.resolve(mediaRoot, name);
    if (!within(mediaRoot, filePath))
      throw new ApiError(400, "Path media tidak valid.");
    await fs.access(filePath);
    const extension = path.extname(name).toLowerCase();
    const type =
      extension === ".png"
        ? "image/png"
        : extension === ".gif"
          ? "image/gif"
          : extension === ".svg"
            ? "image/svg+xml"
            : "image/jpeg";
    response.set({
      "Cache-Control": "no-store, private",
      Pragma: "no-cache",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
    });
    response.type(type).sendFile(filePath);
  } catch (error) {
    next(error);
  }
});

app.use("/api", (_request, _response, next) =>
  next(new ApiError(404, "Endpoint API tidak ditemukan.")),
);
app.use(
  (
    error: unknown,
    _request: Request,
    response: Response,
    _next: NextFunction,
  ) => {
    if (error instanceof multer.MulterError) {
      response.status(error.code === "LIMIT_FILE_SIZE" ? 413 : 400).json({
        error:
          error.code === "LIMIT_FILE_SIZE"
            ? "Ukuran file maksimal 15 MB."
            : "Upload tidak valid.",
      });
      return;
    }
    const status = error instanceof ApiError ? error.status : 500;
    const message =
      error instanceof Error ? error.message : "Terjadi kesalahan server.";
    if (status >= 500) console.error("Server error:", error);
    response
      .status(status)
      .json({ error: status >= 500 ? "Terjadi kesalahan server." : message });
  },
);

await initializeStorage();
app.listen(PORT, HOST, () =>
  console.log(`DOKURA server running at http://${HOST}:${PORT}`),
);
