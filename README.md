# DOKURA

Static frontend plus a private Node.js/Express API for portfolio documents and protected page previews.

## Requirements

- Node.js 20.18.1 LTS or newer (required by the resolved Cheerio version)
- npm
- Optional: LibreOffice (`soffice`) for closer DOCX-to-PDF layout fidelity. Set `LIBREOFFICE_PATH` if it is not on `PATH`.

## Run locally

```powershell
npm install
Copy-Item .env.example .env
npm run dev
```

Open `http://127.0.0.1:3000`. On first visit to `/admin`, create an admin password of at least 12 characters. Alternatively, set `ADMIN_PASSWORD` in `.env` before startup to use an environment-managed password and skip first-time setup.

For a production build, run `npm run build` followed by `npm start`.

## Private document handling

Uploaded DOCX/PDF files and generated page previews are stored under `private_storage/`. The server serves only an explicit allowlist of public site files; it does not expose that directory as static content. Preview page and media endpoints require short-lived HMAC tokens. Admin bearer sessions are held in server memory and browser memory only, and are revoked when logging out or restarting the process.

PDFs are rendered page-by-page at 144 DPI using MuPDF. DOCX conversion uses LibreOffice when available. Without LibreOffice, the OOXML fallback reads document/styles/numbering/relationships, renders paragraphs and tables into paginated pages, and extracts document images. The fallback is an approximation of Word layout; advanced floating shapes, section-specific layout differences, and some complex Word fields may render differently. Use LibreOffice for production conversions that require higher fidelity to Microsoft Word.

Keep `.env` and `private_storage/` out of source control. For public deployment, use HTTPS, set a strong `SESSION_SECRET` and `ADMIN_PASSWORD`, back up private storage securely, and use a single server instance unless session/rate-limit storage is replaced with shared storage.

## Deployment notes

- Set `HOST=0.0.0.0` on container and managed hosting platforms so the process accepts external traffic. The local default remains `127.0.0.1`; use the platform-provided `PORT`.
- Set a persistent, randomly generated `SESSION_SECRET` and a strong `ADMIN_PASSWORD` in the hosting provider's secret manager. Never commit `.env` or paste secret values into source files.
- Mount persistent storage for `private_storage/`; uploads, generated previews, and the admin password hash are lost if the host uses ephemeral disk.
- Use `npm ci`, `npm run build`, and `npm start` for a reproducible production install and launch.
