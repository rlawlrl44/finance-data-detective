// Browser-only, bounded reader for the worksheet subset needed by the CSV pipeline.
// No external dependencies, formula execution, or network access.
const MiB = 1024 * 1024;
const MAX_ZIP = 32 * MiB;
const MAX_EXPANDED = 48 * MiB;
const MAX_XML = 24 * MiB;
const MAX_CELLS = 1_000_000;
const decoder = new TextDecoder("utf-8", { fatal: true });
const fail = message => { throw new Error(message); };
const invalid = () => fail("올바른 .xlsx 파일이 아니거나 지원하지 않는 형식이에요.");
const large = () => fail("엑셀 파일 또는 시트가 데모의 분석 한도를 넘었어요. 행·열을 줄이거나 CSV로 저장해 주세요.");

function zipIndex(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = p => view.getUint16(p, true);
  const u32 = p => view.getUint32(p, true);
  let end = bytes.length - 22;
  const min = Math.max(0, end - 65535);
  for (; end >= min; end--) {
    if (u32(end) === 0x06054b50 && end + 22 + u16(end + 20) === bytes.length) break;
  }
  if (end < min || end < 0 || u16(end + 4) || u16(end + 6)) invalid();
  const count = u16(end + 10), size = u32(end + 12), start = u32(end + 16);
  if (count !== u16(end + 8) || !count || count > 2048 || start + size > end) invalid();
  const index = new Map();
  let p = start;
  for (let n = 0; n < count; n++) {
    if (p + 46 > start + size || u32(p) !== 0x02014b50) invalid();
    const flags = u16(p + 8), method = u16(p + 10), compressed = u32(p + 20), expanded = u32(p + 24);
    const nameLength = u16(p + 28), extraLength = u16(p + 30), commentLength = u16(p + 32), offset = u32(p + 42);
    const next = p + 46 + nameLength + extraLength + commentLength;
    if (next > start + size || !nameLength || offset + 30 > start || (flags & 1)) invalid();
    const name = decoder.decode(bytes.subarray(p + 46, p + 46 + nameLength));
    if (index.has(name)) invalid();
    index.set(name, { method, compressed, expanded, offset });
    p = next;
  }
  let budget = MAX_EXPANDED;
  return async (name, optional = false) => {
    const meta = index.get(name);
    if (!meta) { if (optional) return null; invalid(); }
    const { method, compressed, expanded, offset } = meta;
    if (expanded > MAX_XML || expanded > budget) large();
    budget -= expanded;
    if (u32(offset) !== 0x04034b50 || u16(offset + 8) !== method || (u16(offset + 6) & 1)) invalid();
    const content = offset + 30 + u16(offset + 26) + u16(offset + 28);
    if (content + compressed > start) invalid();
    const raw = bytes.subarray(content, content + compressed);
    if (method === 0) {
      if (compressed !== expanded) invalid();
      return raw;
    }
    if (method !== 8 || typeof DecompressionStream !== "function") invalid();
    let stream;
    try { stream = new DecompressionStream("deflate-raw"); }
    catch { fail("이 브라우저는 .xlsx 압축 해제를 지원하지 않아요. 최신 브라우저를 쓰거나 CSV로 저장해 주세요."); }
    const reader = new Blob([raw]).stream().pipeThrough(stream).getReader();
    const output = new Uint8Array(expanded);
    let written = 0;
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        if (written + value.length > expanded) { await reader.cancel(); invalid(); }
        output.set(value, written);
        written += value.length;
      }
    } finally { reader.releaseLock(); }
    if (written !== expanded) invalid();
    return output;
  };
}

function xml(bytes) {
  if (!bytes) return null;
  const text = decoder.decode(bytes);
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) invalid();
  const doc = new DOMParser().parseFromString(text, "application/xml");
  if (doc.getElementsByTagNameNS("*", "parsererror").length) invalid();
  return doc;
}
const all = (node, name) => node?.getElementsByTagNameNS("*", name) ?? [];
const child = (node, name) => Array.from(node?.children ?? []).find(n => n.localName === name);
const str = node => Array.from(all(node, "t"))
  .filter(n => n.parentElement?.localName !== "rPh")
  .map(n => n.textContent).join("");
const attrLocal = (node, name) => Array.from(node.attributes).find(a => a.localName === name)?.value;
function resolvePart(base, target) {
  if (!target || /[?#\\]/.test(target) || /^[a-z][a-z0-9+.-]*:/i.test(target)) invalid();
  const parts = target.startsWith("/") ? [] : base.split("/").slice(0, -1);
  for (const item of target.split("/").filter(Boolean)) {
    if (item === "..") { if (!parts.length) invalid(); parts.pop(); }
    else if (item !== ".") parts.push(item);
  }
  return parts.join("/");
}
function relationships(doc, source) {
  return Array.from(all(doc, "Relationship")).filter(rel => rel.getAttribute("TargetMode") !== "External").map(rel => ({
    id: rel.getAttribute("Id"), type: rel.getAttribute("Type") ?? "",
    path: () => resolvePart(source, rel.getAttribute("Target")),
  }));
}
const builtInDateIds = new Set([14,15,16,17,18,19,20,21,22,27,28,29,30,31,32,33,34,35,36,45,46,47,50,51,52,53,54,55,56,57,58]);
const builtInTimeIds = new Set([18,19,20,21,32,33,45,46,47]);
function styleKinds(styleDoc) {
  const custom = new Map(Array.from(all(styleDoc, "numFmt"), n => [
    Number(n.getAttribute("numFmtId")), n.getAttribute("formatCode") ?? "",
  ]));
  return Array.from(all(styleDoc, "cellXfs")[0]?.children ?? [], xf => {
    const id = Number(xf.getAttribute("numFmtId") ?? 0);
    if (builtInDateIds.has(id)) return id === 22 ? "datetime" : builtInTimeIds.has(id) ? "time" : "date";
    const format = (custom.get(id) ?? "").toLowerCase()
      .replace(/"[^"]*"|\\.|_[^;]|\*[^;]/g, "")
      .replace(/\[([^\]]*)\]/g, (_, term) => /^[hms]+$/.test(term) ? term : "");
    if (!/[ymdhs]/.test(format)) return "";
    const time = /[hs]|am\/pm/.test(format);
    const date = /[yd]/.test(format) || /m/.test(format) && !time;
    return date && time ? "datetime" : date ? "date" : "time";
  });
}
function excelDate(raw, kind, epoch1904) {
  const serial = Number(raw);
  if (!Number.isFinite(serial) || serial < 0 || serial > 2958465) return raw;
  let day = Math.floor(serial);
  let time = Math.round((serial - day) * 86400000);
  const pad = n => String(n).padStart(2, "0");
  if (time >= 86400000) { day++; time = 0; }
  const timeText = `${pad(Math.floor(time / 3600000))}:${pad(Math.floor(time / 60000) % 60)}:${pad(Math.floor(time / 1000) % 60)}`;
  if (kind === "time") return timeText;
  // Excel's fictitious 1900-02-29 has no Gregorian date; keep its semantic label.
  const epoch = Date.UTC(epoch1904 ? 1904 : 1899, epoch1904 ? 0 : 11, epoch1904 ? 1 : 31);
  const dateText = !epoch1904 && day === 60
    ? "1900-02-29"
    : new Date(epoch + (day - (!epoch1904 && day > 60 ? 1 : 0)) * 86400000).toISOString().slice(0, 10);
  return kind === "datetime" ? `${dateText}T${timeText}` : dateText;
}
function columnNumber(address) {
  const letters = /^([A-Z]{1,3})[1-9][0-9]{0,6}$/i.exec(address)?.[1].toUpperCase();
  if (!letters) invalid();
  let col = 0;
  for (const c of letters) col = col * 26 + c.charCodeAt(0) - 64;
  if (col > 16384) invalid();
  return col;
}
function cellValue(cell, shared, styles, epoch1904) {
  const type = cell.getAttribute("t");
  if (type === "inlineStr") return str(child(cell, "is"));
  const raw = child(cell, "v")?.textContent ?? "";
  if (!raw) return "";
  if (type === "s") {
    if (!/^\d+$/.test(raw) || shared[Number(raw)] === undefined) invalid();
    return shared[Number(raw)];
  }
  if (type === "b") return raw === "1" ? "TRUE" : "FALSE";
  if (type === "e") return "";
  if (type === "d") return raw.replace(/T00:00:00(?:\.000)?Z?$/, "");
  const kind = styles[Number(cell.getAttribute("s") ?? 0)];
  if ((!type || type === "n") && kind) return excelDate(raw, kind, epoch1904);
  return raw;
}
const csvField = value => /[",\r\n]/.test(value) ? '"' + value.replaceAll('"', '""') + '"' : value;

/** Read the first normal worksheet and hand its values to the existing CSV pipeline. */
export async function xlsxToCsv(file) {
  if (!file || typeof file.arrayBuffer !== "function" || file.size < 22) invalid();
  if (file.size > MAX_ZIP) large();
  const read = zipIndex(new Uint8Array(await file.arrayBuffer()));
  const root = relationships(xml(await read("_rels/.rels")), "");
  const workbookPath = root.find(r => r.type.endsWith("/officeDocument"))?.path() ?? "xl/workbook.xml";
  const workbook = xml(await read(workbookPath));
  const slash = workbookPath.lastIndexOf("/");
  const relPath = workbookPath.slice(0, slash + 1) + "_rels/" + workbookPath.slice(slash + 1) + ".rels";
  const relations = relationships(xml(await read(relPath)), workbookPath);
  const sheetRel = Array.from(all(workbook, "sheet"), s => relations.find(rel => rel.id === attrLocal(s, "id")))
    .find(rel => rel?.type.endsWith("/worksheet"));
  if (!sheetRel) fail("엑셀 파일에서 분석할 워크시트를 찾지 못했어요.");
  const special = async type => {
    const rel = relations.find(r => r.type.endsWith("/" + type));
    return rel ? xml(await read(rel.path(), true)) : null;
  };
  const sheets = xml(await read(sheetRel.path()));
  const sharedDoc = await special("sharedStrings");
  const sharedNodes = all(sharedDoc, "si");
  if (sharedNodes.length > MAX_CELLS) large();
  const shared = Array.from(sharedNodes, str);
  const styles = styleKinds(await special("styles"));
  const epoch1904 = /^(?:1|true)$/i.test(all(workbook, "workbookPr")[0]?.getAttribute("date1904") ?? "");
  const rawRows = all(sheets, "row");
  if (rawRows.length > MAX_CELLS) large();
  const rows = [];
  let cellCount = 0, width = 0;
  for (const row of rawRows) {
    const cells = new Map();
    let col = 0;
    for (const cell of row.children) {
      if (cell.localName !== "c") continue;
      if (++cellCount > MAX_CELLS) large();
      const address = cell.getAttribute("r");
      col = address ? columnNumber(address) : col + 1;
      const value = cellValue(cell, shared, styles, epoch1904);
      if (value !== "") cells.set(col, value);
    }
    if (cells.size) {
      rows.push(cells);
      for (const number of cells.keys()) width = Math.max(width, number);
      if (width * rows.length > MAX_CELLS) large();
    }
  }
  if (!rows.length || !width) fail("첫 워크시트에 분석할 값이 없어요.");
  const lines = [];
  let chars = 0;
  for (const row of rows) {
    const line = Array.from({ length: width }, (_, i) => csvField(row.get(i + 1) ?? "")).join(",") + "\r\n";
    chars += line.length;
    if (chars > MAX_XML) large();
    lines.push(line);
  }
  return new File(lines, (file.name ?? "worksheet.xlsx").replace(/\.xlsx$/i, "") + ".csv", { type: "text/csv;charset=utf-8" });
}
