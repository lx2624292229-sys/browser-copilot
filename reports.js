"use strict";
const fs = require("node:fs"),
  path = require("node:path");
const { pipeline } = require("node:stream/promises");
const { Readable } = require("node:stream");
const { randomUUID, createHash } = require("node:crypto");
const { home } = require("./local");
const root = path.join(home, "artifacts", "reports");
function xml(text) {
  return String(text)
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g, "�")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\r/g, "&#13;");
}
function col(n) {
  let out = "";
  for (n++; n; n = Math.floor((n - 1) / 26))
    out = String.fromCharCode(65 + ((n - 1) % 26)) + out;
  return out;
}
function* sheet(pages, stats) {
  yield '<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" state="frozen"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="18" defaultColWidth="22"/><sheetData>';
  for (const page of pages)
    for (const row of page) {
      const i = ++stats.rows;
      yield '<row r="' +
        i +
        '">' +
        row
          .map((v, j) => {
            const text = String(v ?? "");
            if (text.length > 32767)
              throw Error("单元格超出 Excel 限制，请改用 CSV");
            return (
              '<c r="' +
              col(j) +
              i +
              '" t="inlineStr"><is><t xml:space="preserve">' +
              xml(text) +
              "</t></is></c>"
            );
          })
          .join("") +
        "</row>";
    }
  yield "</sheetData></worksheet>";
}
function* csv(pages, stats) {
  yield "\ufeff";
  for (const page of pages)
    for (const row of page) {
      stats.rows++;
      yield row
        .map((v) => {
          const s = String(v ?? "");
          return (
            '"' +
            (/^\s*[=+@-]/.test(s) ? "'" : "") +
            s.replaceAll('"', '""') +
            '"'
          );
        })
        .join(",") + "\r\n";
    }
}
function xlsx(pages, stats) {
  const { yazl } = require("./vendor/playwright-core/lib/zipBundle.js"),
    zip = new yazl.ZipFile();
  const add = (name, text) => zip.addBuffer(Buffer.from(text), name);
  const schemas = "http://schemas.openxmlformats.org/",
    main = schemas + "spreadsheetml/2006/main",
    rel = schemas + "officeDocument/2006/relationships";
  const link = (type, target) =>
    '<Relationships xmlns="' +
    schemas +
    'package/2006/relationships"><Relationship Id="rId1" Type="' +
    rel +
    "/" +
    type +
    '" Target="' +
    target +
    '"/></Relationships>';
  add(
    "[Content_Types].xml",
    '<Types xmlns="' +
      schemas +
      'package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
  );
  add("_rels/.rels", link("officeDocument", "xl/workbook.xml"));
  add(
    "xl/workbook.xml",
    '<workbook xmlns="' +
      main +
      '" xmlns:r="' +
      rel +
      '"><sheets><sheet name="采集结果" sheetId="1" r:id="rId1"/></sheets></workbook>',
  );
  add("xl/_rels/workbook.xml.rels", link("worksheet", "worksheets/sheet1.xml"));
  const rows = Readable.from(sheet(pages, stats), { objectMode: false });
  rows.on("error", (e) => zip.outputStream.destroy(e));
  zip.on("error", (e) => zip.outputStream.destroy(e));
  zip.addReadStream(rows, "xl/worksheets/sheet1.xml");
  zip.end();
  return zip.outputStream;
}
async function report(data, format, recovered) {
  fs.mkdirSync(root, { recursive: true });
  const name = randomUUID(),
    file = path.join(root, name + "." + format),
    tmp = file + ".part";
  const stats = {
    rows: 0,
    duplicates: data.duplicates || 0,
    truncated: !!data.truncated,
    warnings: data.warnings || [],
  };
  try {
    const source =
      format === "xlsx"
        ? xlsx(data.pages, stats)
        : Readable.from(csv(data.pages, stats));
    await pipeline(
      source,
      fs.createWriteStream(tmp, { flags: "wx", mode: 0o600 }),
    );
    const sha = createHash("sha256");
    for await (const chunk of fs.createReadStream(tmp)) sha.update(chunk);
    if (!stats.rows && data.pages.some((p) => p.length))
      throw Error("没有写入数据");
    const bytes = fs.statSync(tmp).size;
    fs.renameSync(tmp, file);
    return { file, ...stats, bytes, sha256: sha.digest("hex") };
  } catch (e) {
    if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    if (!recovered)
      fs.writeFileSync(
        path.join(root, name + ".recovery.json"),
        JSON.stringify(data),
        { flag: "wx", mode: 0o600 },
      );
    throw Error(
      "导出失败，不要重新执行业务。使用 recoverExport=" +
        (recovered || name) +
        " 重导：" +
        e.message,
    );
  }
}
async function recover(id, format) {
  if (typeof id !== "string" || !/^[0-9a-f-]{36}$/.test(id))
    throw Error("导出编号无效");
  const source = path.join(root, id + ".recovery.json");
  const result = await report(
    JSON.parse(fs.readFileSync(source, "utf8")),
    format,
    id,
  );
  fs.unlinkSync(source);
  return result;
}
module.exports = { report, recover };
