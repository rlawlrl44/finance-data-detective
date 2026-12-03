import { missingText } from "./data.mjs";

const integer = new Intl.NumberFormat("ko-KR");
const decimal = new Intl.NumberFormat("ko-KR", { maximumFractionDigits: 4 });
const percent = new Intl.NumberFormat("ko-KR", { style: "percent", maximumFractionDigits: 1 });
const rowsText = n => `${integer.format(n)}행`;
const clipped = (value, length = 110) => {
  const s = String(value ?? "").replace(/\s+/gu, " ").trim();
  return s.length > length ? s.slice(0, length - 1).replace(/[\uD800-\uDBFF]$/, "") + "…" : s;
};
const rate = (n, total) => total ? percent.format(n / total) : "해당 없음";
const section = (heading, ...paragraphs) => ({ heading, paragraphs });

export async function buildEdaReport(dataset) {
  if (!dataset || !Array.isArray(dataset.columns) || !Number.isSafeInteger(dataset.rowCount)) {
    throw new Error("먼저 분석할 데이터를 불러와 주세요.");
  }
  const [profiles, quality, duplicates] = await Promise.all([
    dataset.columnProfiles(),
    dataset.inspectQuality(),
    Promise.resolve().then(() => dataset.inspectDuplicates?.()).catch(() => null),
  ]);
  const rowCount = dataset.rowCount;
  const report = {
    title: "탐색적 데이터 분석(EDA) 보고서",
    datasetName: clipped(dataset.name) || "이름 없는 데이터",
    sections: [],
  };
  const fieldCount = dataset.columns.length;
  const columns = dataset.columns.map((name, index) => {
    const count = quality.columns[index];
    return { name: clipped(name), index, profile: profiles[index], missing: count.blank + count.marker, unknown: count.unknown };
  });
  const missingTotal = quality.totals.blank + quality.totals.marker;

  report.sections.push(section("1. 데이터 개요",
    `분석 대상: ${report.datasetName}`,
    `크기: ${rowsText(rowCount)} × ${integer.format(fieldCount)}열. 첫 행은 열 이름으로 사용하며 데이터 행 수에 포함하지 않았습니다.`,
    "목적: 데이터의 구조와 품질, 값의 분포를 파악하고 다음 분석 질문을 정합니다."));

  const missingColumns = columns.filter(c => c.missing > 0).sort((a, b) => b.missing - a.missing || a.index - b.index);
  const missingLines = missingColumns.slice(0, 12).map(c => `${c.name}: ${integer.format(c.missing)}개 (${rate(c.missing, rowCount)}).`);
  if (missingColumns.length > 12) missingLines.push(`그 외 결측이 있는 열 ${integer.format(missingColumns.length - 12)}개는 생략했습니다.`);
  report.sections.push(section("2. 결측값과 중복행",
    `결측값 총 ${integer.format(missingTotal)}개 (${rate(missingTotal, rowCount * fieldCount)}). 빈 셀과 NA 등 결측 표식을 포함합니다.`,
    ...missingLines,
    `미확인 표식 ${integer.format(quality.totals.unknown)}개, 숫자 형식 의심값 ${integer.format(quality.totals.suspect)}개는 결측값과 별도로 집계했습니다.`,
    Number.isFinite(duplicates?.redundantRowCount)
      ? `완전 중복: ${integer.format(duplicates.groupCount)}그룹. 각 그룹의 첫 행을 제외한 중복은 ${rowsText(duplicates.redundantRowCount)}입니다.`
      : "완전 중복 집계 결과를 불러오지 못했습니다. 중복이 없다는 뜻은 아닙니다.",
    missingTotal || duplicates?.redundantRowCount
      ? "해석: 빈 값의 의미와 같은 내용이 반복된 이유를 원본 기록 규칙과 대조한 뒤, 제외하거나 유지할 기준을 정하세요."
      : "해석: 결측이나 중복이 집계되지 않아도 값의 입력 오류까지 없다고 판단할 수는 없습니다."));

  const types = columns.slice(0, 25).map(({ name, profile }) =>
    `${name}: ${profile.type}${profile.date ? ` (${profile.date})` : ""}.`);
  if (fieldCount > 25) types.push(`나머지 ${integer.format(fieldCount - 25)}개 열의 유형 표시는 생략했습니다.`);
  const numeric = columns.filter(({ profile }) => Number.isFinite(profile.min) && Number.isFinite(profile.max));
  const ranges = numeric.slice(0, 12).map(({ name, profile, missing }) =>
    `${name}: 최솟값 ${decimal.format(profile.min)}, 최댓값 ${decimal.format(profile.max)} (결측 ${integer.format(missing)}개).`);
  if (numeric.length > 12) ranges.push(`나머지 수치형 열 ${integer.format(numeric.length - 12)}개의 범위 표시는 생략했습니다.`);
  report.sections.push(section("3. 열의 유형과 수치 범위",
    ...(types.length ? types : ["표시할 열이 없습니다."]),
    ...(ranges.length ? ranges : ["수치 범위를 표시할 열이 없습니다."]),
    "해석: 최솟값과 최댓값은 범위만 보여줍니다. 측정 단위와 입력 기준을 확인하고, 값이 몰린 구간은 분포 그래프에서 확인하세요."));

  const categorical = columns.filter(({ profile }) => profile.type === "범주형");
  const selected = categorical.slice(0, 8);
  const counts = selected.map(() => new Map());
  // Count only already-profiled low-cardinality columns; do not export individual rows or identifiers.
  if (selected.length) {
    for (let start = 0; start < rowCount; start += 2000) {
      const end = Math.min(rowCount, start + 2000);
      const rows = await dataset.readRows(start, end);
      if (!Array.isArray(rows) || rows.length !== end - start) throw new Error("범주 분포를 계산하는 중 일부 행을 읽지 못했어요. 다시 시도해 주세요.");
      for (const row of rows) {
        selected.forEach(({ index }, i) => {
          const value = row[index];
          if (value == null || missingText.test(value)) return;
          const key = String(value);
          counts[i].set(key, (counts[i].get(key) || 0) + 1);
        });
      }
    }
  }
  const distributions = selected.map(({ name }, i) => {
    const sorted = [...counts[i]].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "ko"));
    const valid = sorted.reduce((n, [, count]) => n + count, 0);
    const visible = sorted.slice(0, 5).map(([value, count]) =>
      `${clipped(value, 50)} ${rowsText(count)} (${rate(count, valid)})`).join(", ");
    return `${name}: ${visible || "유효한 관측값 없음"}${sorted.length > 5 ? ` 외 ${sorted.length - 5}개 범주` : ""}.`;
  });
  if (categorical.length > selected.length) distributions.push(`그 외 범주형 열 ${integer.format(categorical.length - selected.length)}개는 생략했습니다.`);
  report.sections.push(section("4. 범주별 분포",
    ...(distributions.length ? distributions : ["범주별 분포를 간단히 요약할 열이 없습니다."]),
    "범주별 비율은 각 열의 결측을 제외한 행 수를 기준으로 계산했습니다. 원본에서 더 많이 관측됐다는 뜻이며, 전체 모집단의 비중이나 위험이 더 높다는 뜻은 아닙니다."));

  const nextQuestion = selected.length && numeric.length
    ? `다음 질문: ${selected[0].name}에 따라 ${numeric[0].name}의 분포도 달라질까요? 그룹별 관측 건수와 적절한 분모를 먼저 확인하세요.`
    : "다음 질문: 데이터가 어떤 기간과 대상을 담고 있나요? 누락되거나 한쪽으로 몰린 집단이 있는지 비교하세요.";
  report.sections.push(section("5. 해석의 한계와 다음 질문",
    nextQuestion,
    "현재 파일의 기초 집계입니다. 파일의 대표성, 측정 기준 또는 인과관계를 확인하지 않았으며 이상값도 자동으로 삭제하지 않았습니다.",
    "보고서는 브라우저에서 계산했습니다. 공유하기 전에 파일명, 열 이름 및 범주 값에 개인정보가 포함되어 있는지 확인하세요."));
  return report;
}

function escapeMarkup(value) {
  return String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[char]);
}
function xmlText(value) {
  const clean = [...String(value ?? "")].filter(char => {
    const cp = char.codePointAt(0);
    return cp === 9 || cp === 10 || cp === 13 || (cp >= 32 && cp <= 0xd7ff)
      || (cp >= 0xe000 && cp <= 0xfffd) || cp >= 0x10000;
  }).join("");
  return escapeMarkup(clean);
}

export function renderReportHtml(report) {
  const sections = report.sections.map(({ heading, paragraphs }) => `<section><h2>${escapeMarkup(heading)}</h2>${paragraphs.map(text => `<p>${escapeMarkup(text)}</p>`).join("")}</section>`).join("");
  return `<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeMarkup(report.title)}</title>
<style>
@page { size: A4; margin: 18mm 18mm 20mm; }
body { max-width: 46rem; padding: 1.5rem; margin: auto; color: #17212c; background: white; font: 12pt/1.55 "Malgun Gothic", "Apple SD Gothic Neo", "Noto Sans CJK KR", sans-serif; overflow-wrap: anywhere; }
h1 { border-bottom: 2px solid #17212c; padding-bottom: .5em; font-size: 22pt; line-height: 1.25; }
h2 { margin: 1.25em 0 .35em; font-size: 14pt; break-after: avoid; }
p { margin: 0 0 .35em; orphans: 2; widows: 2; }
@media print { body { max-width: none; margin: 0; padding: 0; } }
</style><main><h1>${escapeMarkup(report.title)}</h1>${sections}</main></html>`;
}

export function printReportPdf(report, popup = window.open("", "_blank")) {
  if (!popup || popup.closed) throw new Error("PDF 인쇄 창을 열 수 없어요. 팝업을 허용하거나 Word로 저장해 주세요.");
  popup.opener = null;
  popup.document.open();
  popup.document.write(renderReportHtml(report));
  popup.document.close();
  popup.focus();
  if (popup.document.readyState === "complete") popup.print();
  else popup.addEventListener("load", () => popup.print(), { once: true });
}

const encoder = new TextEncoder();
const byte = (n, shift) => (n >>> shift) & 255;
const u16 = n => [byte(n, 0), byte(n, 8)];
const u32 = n => [byte(n, 0), byte(n, 8), byte(n, 16), byte(n, 24)];
const crcTable = Array.from({ length: 256 }, (_, n) => {
  for (let i = 0; i < 8; i++) n = (n >>> 1) ^ (n & 1 ? 0xedb88320 : 0);
  return n >>> 0;
});
function crc32(bytes) {
  let crc = 0xffffffff;
  for (const value of bytes) crc = (crc >>> 8) ^ crcTable[(crc ^ value) & 255];
  return (crc ^ 0xffffffff) >>> 0;
}

function zipStore(entries) {
  let offset = 0;
  let centralLength = 0;
  const local = [];
  const central = [];
  for (const [label, value] of entries) {
    const name = encoder.encode(label);
    const content = encoder.encode(value);
    const crc = u32(crc32(content));
    const size = u32(content.length);
    const nameLength = u16(name.length);
    // Stored entries. DOS date 1980-01-01, UTF-8 flag.
    const shared = [...u16(20), ...u16(0x800), ...u16(0), ...u16(0), ...u16(33), ...crc, ...size, ...size, ...nameLength, ...u16(0)];
    const header = Uint8Array.of(...u32(0x04034b50), ...shared, ...name);
    const directory = Uint8Array.of(...u32(0x02014b50), ...u16(20), ...shared, ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(offset), ...name);
    local.push(header, content);
    central.push(directory);
    offset += header.length + content.length;
    centralLength += directory.length;
  }
  const count = u16(entries.length);
  const end = Uint8Array.of(...u32(0x06054b50), ...u16(0), ...u16(0), ...count, ...count, ...u32(centralLength), ...u32(offset), ...u16(0));
  return new Blob([...local, ...central, end], { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" });
}

const xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const w = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const relationships = "http://schemas.openxmlformats.org/package/2006/relationships";
const relationshipOffice = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const contentType = "application/vnd.openxmlformats-officedocument.wordprocessingml.";

function wordParagraph(text, style = "Normal") {
  return `<w:p><w:pPr><w:pStyle w:val="${style}"/></w:pPr><w:r><w:t xml:space="preserve">${xmlText(text)}</w:t></w:r></w:p>`;
}

export function createReportDocx(report) {
  const document = xml + `<w:document xmlns:w="${w}"><w:body>${wordParagraph(report.title, "Title")}` +
    report.sections.map(({ heading, paragraphs }) => wordParagraph(heading, "Heading1") +
      paragraphs.map(text => wordParagraph(text)).join("")).join("") +
    '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1000" w:right="1000" w:bottom="1100" w:left="1000" w:header="450" w:footer="450" w:gutter="0"/></w:sectPr></w:body></w:document>';
  const styles = xml + `<w:styles xmlns:w="${w}">
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:pPr><w:spacing w:after="95" w:line="276" w:lineRule="auto"/></w:pPr><w:rPr><w:rFonts w:ascii="Malgun Gothic" w:hAnsi="Malgun Gothic" w:eastAsia="Malgun Gothic"/><w:sz w:val="22"/><w:lang w:val="ko-KR" w:eastAsia="ko-KR"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:after="250"/></w:pPr><w:rPr><w:b/><w:sz w:val="38"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:keepLines/><w:spacing w:before="205" w:after="115"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:sz w:val="29"/></w:rPr></w:style>
</w:styles>`;
  return zipStore([
    ["[Content_Types].xml", xml + `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="${contentType}document.main+xml"/><Override PartName="/word/styles.xml" ContentType="${contentType}styles+xml"/></Types>`],
    ["_rels/.rels", xml + `<Relationships xmlns="${relationships}"><Relationship Id="rId1" Type="${relationshipOffice}/officeDocument" Target="word/document.xml"/></Relationships>`],
    ["word/_rels/document.xml.rels", xml + `<Relationships xmlns="${relationships}"><Relationship Id="rId1" Type="${relationshipOffice}/styles" Target="styles.xml"/></Relationships>`],
    ["word/document.xml", document],
    ["word/styles.xml", styles],
  ]);
}

export function downloadReportDocx(report) {
  const safeName = clipped(report.datasetName, 80).replace(/[<>:"/\\|?*\u0000-\u001F]/g, "_").replace(/\.+$/u, "") || "데이터";
  const href = URL.createObjectURL(createReportDocx(report));
  const anchor = document.createElement("a");
  anchor.href = href;
  anchor.download = `${safeName.replace(/\.(csv|xlsx)$/i, "")}_EDA_보고서.docx`;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(href), 5000);
}
