import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import path from "node:path";
import JSZip from "jszip";
import sharp from "sharp";

const execFileAsync = promisify(execFile);
const DPI = 144;
const TWIPS_TO_PX = DPI / 1440;
type XmlNode = any;

type ConversionResult = { pageCount: number; mediaNames: string[] };
type TextStyle = { font: string; size: number; bold: boolean; italic: boolean };
type Block =
  | {
      kind: "paragraph";
      text: string;
      style: TextStyle;
      align: string;
      indent: number;
      before: number;
      after: number;
      line: number;
      breakBefore: boolean;
    }
  | { kind: "table"; rows: string[][] }
  | { kind: "image"; data: string; width: number; height: number }
  | { kind: "break" };

function children(node: XmlNode, name?: string): XmlNode[] {
  return (node?.children ?? []).filter(
    (child: XmlNode) => child.type === "tag" && (!name || child.name === name),
  );
}

function descendants(node: XmlNode, name?: string): XmlNode[] {
  const found: XmlNode[] = [];
  for (const child of children(node)) {
    if (!name || child.name === name) found.push(child);
    found.push(...descendants(child, name));
  }
  return found;
}

function first(node: XmlNode, name: string): XmlNode | undefined {
  return children(node, name)[0];
}

function value(
  node: XmlNode | undefined,
  attribute = "w:val",
): string | undefined {
  return node?.attribs?.[attribute];
}

function nodeText(node: XmlNode): string {
  if (!node) return "";
  if (node.type === "text") return node.data ?? "";
  return children(node).map(nodeText).join("");
}

function escapeXml(text: string): string {
  return text.replace(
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

function safeText(node: XmlNode): string {
  const hidden = new Set(["w14:contentPart"]);
  const collect = (current: XmlNode): string => {
    if (hidden.has(current.name)) return "";
    if (
      current.name === "w:r" &&
      descendants(current, "w:vanish").some((item) => value(item) !== "0")
    )
      return "";
    if (
      (current.name === "wps:sp" || current.name === "v:shape") &&
      (current.attribs?.hidden === "1" || current.attribs?.["w:vanish"] === "1")
    )
      return "";
    if (current.name === "w:vanish" || current.name === "w:specVanish")
      return "";
    if (current.type === "text") return current.data ?? "";
    if (
      current.name === "w:t" ||
      current.name === "w:instrText" ||
      current.name === "a:t"
    )
      return nodeText(current);
    if (current.name === "w:tab") return "\t";
    if (current.name === "w:br" || current.name === "w:cr") return "\n";
    if (
      current.attribs?.hidden === "1" ||
      current.attribs?.["w:hidden"] === "1"
    )
      return "";
    return children(current).map(collect).join("");
  };
  return collect(node).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");
}

function readStyle(node: XmlNode, styles: Map<string, TextStyle>): TextStyle {
  const pPr = first(node, "w:pPr");
  const pStyle = value(first(pPr, "w:pStyle"));
  const base = styles.get(pStyle ?? "") ?? {
    font: "Times New Roman",
    size: 12,
    bold: false,
    italic: false,
  };
  const run = descendants(node, "w:r").find(
    (candidate) => descendants(candidate, "w:t").length > 0,
  );
  const rPr = first(run, "w:rPr");
  const fonts = first(rPr, "w:rFonts");
  const halfPoints = Number(value(first(rPr, "w:sz")));
  return {
    font: value(fonts, "w:ascii") ?? value(fonts, "w:hAnsi") ?? base.font,
    size:
      Number.isFinite(halfPoints) && halfPoints > 0
        ? halfPoints / 2
        : base.size,
    bold: Boolean(first(rPr, "w:b")) || base.bold,
    italic: Boolean(first(rPr, "w:i")) || base.italic,
  };
}

async function readStyles(zip: JSZip): Promise<Map<string, TextStyle>> {
  const result = new Map<string, TextStyle>();
  const file = zip.file("word/styles.xml");
  if (!file) return result;
  const xml = await file.async("string");
  const cheerio = await import("cheerio");
  const $ = cheerio.load(xml, { xmlMode: true });
  const root = $.root().get(0) as unknown as XmlNode;
  for (const style of descendants(root, "w:style")) {
    const id = style.attribs?.["w:styleId"];
    if (!id) continue;
    const rPr = first(style, "w:rPr");
    const fonts = first(rPr, "w:rFonts");
    const size = Number(value(first(rPr, "w:sz")));
    result.set(id, {
      font:
        value(fonts, "w:ascii") ?? value(fonts, "w:hAnsi") ?? "Times New Roman",
      size: Number.isFinite(size) && size > 0 ? size / 2 : 12,
      bold: Boolean(first(rPr, "w:b")),
      italic: Boolean(first(rPr, "w:i")),
    });
  }
  return result;
}

function roman(valueToFormat: number): string {
  const numerals: [number, string][] = [
    [1000, "M"],
    [900, "CM"],
    [500, "D"],
    [400, "CD"],
    [100, "C"],
    [90, "XC"],
    [50, "L"],
    [40, "XL"],
    [10, "X"],
    [9, "IX"],
    [5, "V"],
    [4, "IV"],
    [1, "I"],
  ];
  let value = Math.max(1, valueToFormat);
  let output = "";
  for (const [amount, glyph] of numerals)
    while (value >= amount) {
      output += glyph;
      value -= amount;
    }
  return output;
}

function alphabetic(valueToFormat: number): string {
  let value = Math.max(1, valueToFormat);
  let output = "";
  while (value > 0) {
    value -= 1;
    output = String.fromCharCode(65 + (value % 26)) + output;
    value = Math.floor(value / 26);
  }
  return output;
}

async function readNumbering(zip: JSZip): Promise<
  Map<
    string,
    {
      abstractId: string;
      levels: Map<number, { format: string; text: string; start: number }>;
    }
  >
> {
  const file = zip.file("word/numbering.xml");
  const result = new Map<
    string,
    {
      abstractId: string;
      levels: Map<number, { format: string; text: string; start: number }>;
    }
  >();
  if (!file) return result;
  const cheerio = await import("cheerio");
  const $ = cheerio.load(await file.async("string"), { xmlMode: true });
  const root = $.root().get(0) as unknown as XmlNode;
  const abstracts = new Map<
    string,
    Map<number, { format: string; text: string; start: number }>
  >();
  for (const abstract of descendants(root, "w:abstractNum")) {
    const levels = new Map<
      number,
      { format: string; text: string; start: number }
    >();
    for (const level of children(abstract, "w:lvl")) {
      const index = Number(
        value(first(level, "w:ilvl")) ?? level.attribs?.["w:ilvl"] ?? 0,
      );
      levels.set(index, {
        format: value(first(level, "w:numFmt")) ?? "decimal",
        text: value(first(level, "w:lvlText")) ?? `%${index + 1}.`,
        start: Number(value(first(level, "w:start")) ?? 1),
      });
    }
    abstracts.set(abstract.attribs?.["w:abstractNumId"] ?? "", levels);
  }
  for (const num of descendants(root, "w:num")) {
    const id = num.attribs?.["w:numId"];
    const abstractId = value(first(num, "w:abstractNumId")) ?? "";
    if (id)
      result.set(id, {
        abstractId,
        levels: abstracts.get(abstractId) ?? new Map(),
      });
  }
  return result;
}

function listPrefix(
  paragraph: XmlNode,
  numbering: Awaited<ReturnType<typeof readNumbering>>,
  counters: Map<string, number[]>,
): string {
  const pPr = first(paragraph, "w:pPr");
  const numPr = first(pPr, "w:numPr");
  if (!numPr) return "";
  const numId = value(first(numPr, "w:numId"));
  const levelIndex = Number(value(first(numPr, "w:ilvl")) ?? 0);
  const definition = numbering.get(numId ?? "");
  const level = definition?.levels.get(levelIndex);
  if (!level) return "• ";
  const counts = counters.get(numId ?? "") ?? [];
  counts.length = Math.max(counts.length, levelIndex + 1);
  counts[levelIndex] = (counts[levelIndex] ?? level.start - 1) + 1;
  for (let index = levelIndex + 1; index < counts.length; index += 1)
    counts[index] = 0;
  counters.set(numId ?? "", counts);
  const formatted = level.text.replace(/%(\d+)/g, (_, raw: string) => {
    const referencedLevel = Math.max(0, Number(raw) - 1);
    const referencedDefinition = definition?.levels.get(referencedLevel);
    const number = counts[referencedLevel] || referencedDefinition?.start || 1;
    switch (referencedDefinition?.format ?? level.format) {
      case "upperRoman":
        return roman(number);
      case "lowerRoman":
        return roman(number).toLowerCase();
      case "upperLetter":
        return alphabetic(number);
      case "lowerLetter":
        return alphabetic(number).toLowerCase();
      case "bullet":
        return "•";
      default:
        return String(number);
    }
  });
  return `${formatted} `;
}

function paragraphBlock(
  paragraph: XmlNode,
  styles: Map<string, TextStyle>,
  numbering: Awaited<ReturnType<typeof readNumbering>>,
  counters: Map<string, number[]>,
): Extract<Block, { kind: "paragraph" }> {
  const pPr = first(paragraph, "w:pPr");
  const jc = value(first(pPr, "w:jc")) ?? "left";
  const ind = first(pPr, "w:ind");
  const spacing = first(pPr, "w:spacing");
  const tabStops = children(first(pPr, "w:tabs"), "w:tab");
  const dotLeader = tabStops.some((tab) => value(tab, "w:leader") === "dot");
  const pageBreak = value(first(pPr, "w:pageBreakBefore"));
  const text = listPrefix(paragraph, numbering, counters) + safeText(paragraph);
  const fontStyle = readStyle(paragraph, styles);
  return {
    kind: "paragraph",
    text: text.replace(/\t/g, dotLeader ? "...................." : "    "),
    style: fontStyle,
    align: jc === "both" ? "justify" : jc,
    indent: Number(ind?.attribs?.["w:left"] ?? 0) * TWIPS_TO_PX,
    before: Number(spacing?.attribs?.["w:before"] ?? 0) * TWIPS_TO_PX,
    after: Number(spacing?.attribs?.["w:after"] ?? 90) * TWIPS_TO_PX,
    line:
      Number(spacing?.attribs?.["w:line"] ?? 0) > 0
        ? Number(spacing?.attribs?.["w:line"]) / 240
        : 1.35,
    breakBefore: pageBreak === "1" || pageBreak === "true",
  };
}

function tableBlock(table: XmlNode): Block {
  const rows = children(table, "w:tr").map((row) =>
    children(row, "w:tc").map((cell) =>
      descendants(cell, "w:p").map(safeText).join(" ").trim(),
    ),
  );
  return { kind: "table", rows };
}

async function collectImages(
  zip: JSZip,
  outputDirectory: string,
): Promise<Map<string, { data: string; name: string }>> {
  const result = new Map<string, { data: string; name: string }>();
  const relsFile = zip.file("word/_rels/document.xml.rels");
  if (!relsFile) return result;
  const cheerio = await import("cheerio");
  const $ = cheerio.load(await relsFile.async("string"), { xmlMode: true });
  const relsRoot = $.root().get(0) as unknown as XmlNode;
  const mediaDir = path.join(outputDirectory, "media");
  await fs.mkdir(mediaDir, { recursive: true });
  for (const relation of descendants(relsRoot, "Relationship")) {
    const type = relation.attribs?.Type ?? "";
    const target = relation.attribs?.Target ?? "";
    const id = relation.attribs?.Id;
    if (
      !id ||
      !type.endsWith("/image") ||
      target.startsWith("/") ||
      target.includes("..")
    )
      continue;
    const zipPath = path.posix.normalize(path.posix.join("word", target));
    const mediaFile = zip.file(zipPath);
    if (!mediaFile) continue;
    const bytes = await mediaFile.async("nodebuffer");
    const name = path.basename(target).replace(/[^a-zA-Z0-9._-]/g, "_");
    const extension = path.extname(name).toLowerCase();
    const mime =
      extension === ".png"
        ? "image/png"
        : extension === ".gif"
          ? "image/gif"
          : extension === ".svg"
            ? "image/svg+xml"
            : "image/jpeg";
    await fs.writeFile(path.join(mediaDir, name), bytes, { flag: "w" });
    result.set(id, {
      data: `data:${mime};base64,${bytes.toString("base64")}`,
      name,
    });
  }
  return result;
}

function imageBlocks(
  paragraph: XmlNode,
  images: Map<string, { data: string; name: string }>,
): Block[] {
  return descendants(paragraph, "a:blip").flatMap((blip) => {
    const relationId = blip.attribs?.["r:embed"];
    const image = images.get(relationId ?? "");
    if (!image) return [];
    const extent = descendants(paragraph, "wp:extent")[0];
    const width = Math.max(
      80,
      Math.min(700, Number(extent?.attribs?.cx ?? 2200000) / 9525),
    );
    const height = Math.max(
      40,
      Math.min(900, Number(extent?.attribs?.cy ?? 1400000) / 9525),
    );
    return [{ kind: "image" as const, data: image.data, width, height }];
  });
}

function wrap(text: string, width: number, fontSize: number): string[] {
  const maxChars = Math.max(
    12,
    Math.floor(width / Math.max(4, fontSize * 0.53)),
  );
  const lines: string[] = [];
  for (const rawLine of text.split(/\n/)) {
    const words = rawLine.split(/\s+/).filter(Boolean);
    let line = "";
    for (const word of words) {
      if (line && `${line} ${word}`.length > maxChars) {
        lines.push(line);
        line = word;
      } else line = line ? `${line} ${word}` : word;
    }
    lines.push(line);
  }
  return lines.length ? lines : [""];
}

function formatPageNumber(page: number, format: string, start: number): string {
  const value = page + start - 1;
  if (format === "upperRoman") return roman(value);
  if (format === "lowerRoman") return roman(value).toLowerCase();
  if (format === "upperLetter") return alphabetic(value);
  if (format === "lowerLetter") return alphabetic(value).toLowerCase();
  return String(value);
}

function svgPage(
  width: number,
  height: number,
  content: string[],
  header: string,
  footer: string,
  pageNumber: string,
): string {
  const headerText = header
    ? `<text x="72" y="46" font-family="Times New Roman" font-size="10" fill="#1e293b">${escapeXml(header)}</text>`
    : "";
  const footerText = footer
    ? `<text x="72" y="${height - 38}" font-family="Times New Roman" font-size="10" fill="#1e293b">${escapeXml(footer)}</text>`
    : "";
  const pageNumberText = pageNumber
    ? `<text x="${width - 72}" y="${height - 38}" text-anchor="end" font-family="Times New Roman" font-size="11" fill="#334155">${escapeXml(pageNumber)}</text>`
    : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="100%" height="100%" fill="#fff"/>${headerText}${content.join("")}${footerText}${pageNumberText}</svg>`;
}

async function renderOoxmlFallback(
  inputPath: string,
  outputDirectory: string,
): Promise<ConversionResult> {
  const zip = await JSZip.loadAsync(await fs.readFile(inputPath), {
    checkCRC32: true,
  });
  const documentFile = zip.file("word/document.xml");
  if (!documentFile)
    throw new Error("DOCX tidak memiliki word/document.xml yang valid.");
  const cheerio = await import("cheerio");
  const $ = cheerio.load(await documentFile.async("string"), { xmlMode: true });
  const root = $.root().get(0) as unknown as XmlNode;
  const body = descendants(root, "w:body")[0];
  if (!body) throw new Error("Bagian body dokumen tidak ditemukan.");
  const styles = await readStyles(zip);
  const numbering = await readNumbering(zip);
  const images = await collectImages(zip, outputDirectory);
  const section = descendants(body, "w:sectPr")[0];
  const pageNumbering = first(section, "w:pgNumType");
  const pageNumberFormat = value(pageNumbering, "w:fmt") ?? "decimal";
  const pageNumberStart = Number(value(pageNumbering, "w:start") ?? 1);
  const hideFirstPageNumber = Boolean(first(section, "w:titlePg"));
  const pageSize = first(section, "w:pgSz");
  const margins = first(section, "w:pgMar");
  const pageWidth = Math.max(
    720,
    Math.min(2200, Number(pageSize?.attribs?.["w:w"] ?? 12240) * TWIPS_TO_PX),
  );
  const pageHeight = Math.max(
    900,
    Math.min(3000, Number(pageSize?.attribs?.["w:h"] ?? 15840) * TWIPS_TO_PX),
  );
  const marginLeft = Number(margins?.attribs?.["w:left"] ?? 1440) * TWIPS_TO_PX;
  const marginRight =
    Number(margins?.attribs?.["w:right"] ?? 1440) * TWIPS_TO_PX;
  const marginTop = Number(margins?.attribs?.["w:top"] ?? 1440) * TWIPS_TO_PX;
  const marginBottom =
    Number(margins?.attribs?.["w:bottom"] ?? 1440) * TWIPS_TO_PX;
  const blocks: Block[] = [];
  const counters = new Map<string, number[]>();
  for (const node of children(body)) {
    if (node.name === "w:p") {
      const paragraph = paragraphBlock(node, styles, numbering, counters);
      if (paragraph.text.trim() || paragraph.breakBefore)
        blocks.push(paragraph);
      blocks.push(...imageBlocks(node, images));
      if (
        descendants(node, "w:br").some(
          (br) => br.attribs?.["w:type"] === "page",
        )
      )
        blocks.push({ kind: "break" });
    } else if (node.name === "w:tbl") {
      blocks.push(tableBlock(node));
    } else if (node.name === "w:sectPr") {
      blocks.push({ kind: "break" });
    }
  }
  const headerTexts: string[] = [];
  const footerTexts: string[] = [];
  for (const fileName of Object.keys(zip.files)) {
    if (!/^word\/(header|footer)\d*\.xml$/.test(fileName)) continue;
    const part = zip.file(fileName);
    if (!part) continue;
    const partXml = cheerio.load(await part.async("string"), { xmlMode: true });
    const text = safeText(partXml.root().get(0) as unknown as XmlNode).trim();
    if (fileName.includes("/header")) headerTexts.push(text);
    else footerTexts.push(text);
  }
  const header = headerTexts.join(" ").trim();
  const footer = footerTexts.join(" ").trim();
  const pages: string[][] = [[]];
  let y = marginTop;
  const contentBottom = pageHeight - marginBottom;
  const contentWidth = pageWidth - marginLeft - marginRight;
  const newPage = () => {
    if (pages[pages.length - 1].length) pages.push([]);
    y = marginTop;
  };
  for (const block of blocks) {
    if (block.kind === "break") {
      newPage();
      continue;
    }
    if (block.kind === "paragraph") {
      if (block.breakBefore) newPage();
      y += block.before;
      const fontSize = Math.max(6, Math.min(48, (block.style.size * DPI) / 72));
      const lineHeight = fontSize * Math.max(1, Math.min(3, block.line));
      const lines = wrap(block.text, contentWidth - block.indent, fontSize);
      if (y + lines.length * lineHeight + block.after > contentBottom)
        newPage();
      const x = marginLeft + block.indent;
      for (const line of lines) {
        const anchor =
          block.align === "center"
            ? "middle"
            : block.align === "right"
              ? "end"
              : "start";
        const textX =
          block.align === "center"
            ? pageWidth / 2
            : block.align === "right"
              ? pageWidth - marginRight
              : x;
        const style = `${block.style.bold ? "font-weight:bold;" : ""}${block.style.italic ? "font-style:italic;" : ""}`;
        pages[pages.length - 1].push(
          `<text x="${textX}" y="${y + fontSize}" text-anchor="${anchor}" font-family="${escapeXml(block.style.font)}" font-size="${fontSize}" style="${style}" fill="#1e293b">${escapeXml(line)}</text>`,
        );
        y += lineHeight;
      }
      y += block.after;
    } else if (block.kind === "table") {
      const rowHeight = 24;
      for (let rowIndex = 0; rowIndex < block.rows.length; rowIndex += 1) {
        if (y + rowHeight > contentBottom) newPage();
        const row = block.rows[rowIndex];
        const colWidth = contentWidth / Math.max(1, row.length);
        const border =
          rowIndex === 0 || rowIndex === block.rows.length - 1
            ? `<line x1="${marginLeft}" y1="${y}" x2="${pageWidth - marginRight}" y2="${y}" stroke="#334155" stroke-width="1"/>`
            : "";
        pages[pages.length - 1].push(border);
        row.forEach((cell, index) =>
          pages[pages.length - 1].push(
            `<text x="${marginLeft + colWidth * index + 5}" y="${y + 16}" font-family="Times New Roman" font-size="11" fill="#1e293b">${escapeXml(wrap(cell, colWidth - 10, 11)[0] ?? "")}</text>`,
          ),
        );
        y += rowHeight;
      }
      pages[pages.length - 1].push(
        `<line x1="${marginLeft}" y1="${y}" x2="${pageWidth - marginRight}" y2="${y}" stroke="#334155" stroke-width="1"/>`,
      );
      y += 14;
    } else if (block.kind === "image") {
      if (y + block.height > contentBottom) newPage();
      const width = Math.min(contentWidth, block.width);
      pages[pages.length - 1].push(
        `<image href="${block.data}" x="${marginLeft}" y="${y}" width="${width}" height="${block.height}" preserveAspectRatio="xMidYMid meet"/>`,
      );
      y += block.height + 12;
    }
  }
  await fs.mkdir(outputDirectory, { recursive: true });
  for (let index = 0; index < pages.length; index += 1) {
    const svg = svgPage(
      pageWidth,
      pageHeight,
      pages[index],
      header,
      footer,
      hideFirstPageNumber && index === 0
        ? ""
        : formatPageNumber(index + 1, pageNumberFormat, pageNumberStart),
    );
    await sharp(Buffer.from(svg))
      .png()
      .toFile(path.join(outputDirectory, `${index + 1}.png`));
  }
  return {
    pageCount: pages.length,
    mediaNames: [...new Set([...images.values()].map((image) => image.name))],
  };
}

async function renderPdf(
  inputPath: string,
  outputDirectory: string,
): Promise<ConversionResult> {
  const loaded = (await import("mupdf")) as unknown as Record<string, any>;
  const mupdf = loaded.default ?? loaded;
  const document = mupdf.Document.openDocument(
    await fs.readFile(inputPath),
    "application/pdf",
  );
  const pageCount = document.countPages();
  if (!Number.isInteger(pageCount) || pageCount < 1)
    throw new Error("PDF tidak memiliki halaman yang dapat dirender.");
  await fs.mkdir(outputDirectory, { recursive: true });
  for (let index = 0; index < pageCount; index += 1) {
    const page = document.loadPage(index);
    const pixmap = page.toPixmap(
      mupdf.Matrix.scale(2, 2),
      mupdf.ColorSpace.DeviceRGB,
      false,
      true,
    );
    await fs.writeFile(
      path.join(outputDirectory, `${index + 1}.png`),
      pixmap.asPNG(),
    );
    pixmap.destroy?.();
    page.destroy?.();
  }
  document.destroy?.();
  return { pageCount, mediaNames: [] };
}

async function tryLibreOffice(
  inputPath: string,
  outputDirectory: string,
): Promise<string | null> {
  const executable =
    process.env.LIBREOFFICE_PATH ||
    (process.platform === "win32" ? "soffice.exe" : "soffice");
  try {
    await execFileAsync(
      executable,
      [
        "--headless",
        "--convert-to",
        "pdf",
        "--outdir",
        outputDirectory,
        inputPath,
      ],
      { timeout: 120_000, windowsHide: true, maxBuffer: 8 * 1024 * 1024 },
    );
    const output = path.join(
      outputDirectory,
      `${path.basename(inputPath, path.extname(inputPath))}.pdf`,
    );
    await fs.access(output);
    return output;
  } catch {
    return null;
  }
}

export async function convertDocument(
  inputPath: string,
  outputDirectory: string,
): Promise<ConversionResult> {
  const extension = path.extname(inputPath).toLowerCase();
  await fs.mkdir(outputDirectory, { recursive: true });
  if (extension === ".pdf") return renderPdf(inputPath, outputDirectory);
  if (extension !== ".docx") throw new Error("Format dokumen tidak didukung.");
  const convertedPdf = await tryLibreOffice(inputPath, outputDirectory);
  if (convertedPdf) {
    try {
      const result = await renderPdf(convertedPdf, outputDirectory);
      await fs.rm(convertedPdf, { force: true });
      return result;
    } catch {
      await fs.rm(convertedPdf, { force: true });
    }
  }
  return renderOoxmlFallback(inputPath, outputDirectory);
}
