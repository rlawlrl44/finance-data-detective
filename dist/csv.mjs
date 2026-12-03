import { numberFrom, missingText } from "./data.mjs";

class EncodingError extends Error {}

function* records(text) {
  const boundaries = /["\r\n]/g;
  let start = 0;
  let quoted = false;
  for (let match; (match = boundaries.exec(text));) {
    if (match[0] === '"') {
      quoted = !quoted;
    } else if (!quoted) {
      const end = match.index + 1;
      if (match.index > start) yield [text.slice(start, match.index), end];
      start = end;
    }
  }
  if (start < text.length) yield [text.slice(start), text.length];
}

function readFields(text, delimiter, rowNumber) {
  if (!text.includes('"')) return text.split(delimiter).map(field => field.trim());
  const row = [];
  let field = "";
  let quoted = false;
  let closed = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (char === '"') {
        quoted = false;
        closed = true;
      } else field += char;
    } else if (char === delimiter) {
      row.push(field.trim());
      field = "";
      closed = false;
    } else if (char === '"' && !field.trim() && !closed) {
      field = "";
      quoted = true;
    } else if (char === '"' || (closed && char !== " " && char !== "\t")) {
      throw new Error(`${rowNumber}번째 레코드의 따옴표를 확인해 주세요.`);
    } else if (!closed) field += char;
  }
  if (quoted) throw new Error("닫히지 않은 따옴표가 있어요. CSV를 확인해 주세요.");
  row.push(field.trim());
  return row;
}

function delimiterFrom(record) {
  const counts = new Map([[",", 0], ["\t", 0], [";", 0]]);
  let quoted = false;
  for (const char of record) {
    if (char === '"') quoted = !quoted;
    if (!quoted && counts.has(char)) counts.set(char, counts.get(char) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1])[0][0];
}

function hasValue(row) {
  return row.some(field => field !== "");
}

class CsvRows {
  constructor(blocks, delimiter, length) {
    this.blocks = blocks;
    this.delimiter = delimiter;
    this.length = length;
  }

  *entries(start = 0, end = this.length) {
    let first = 0;
    let last = this.blocks.length;
    while (first < last) {
      const middle = (first + last) >>> 1;
      if (this.blocks[middle].end <= start) first = middle + 1;
      else last = middle;
    }
    for (let i = first; i < this.blocks.length; i++) {
      const block = this.blocks[i];
      let rowIndex = block.start;
      for (const [record] of records(block.text)) {
        const row = readFields(record, this.delimiter, rowIndex + 2);
        if (!hasValue(row)) continue;
        if (rowIndex >= end) return;
        if (rowIndex >= start) yield [rowIndex, row];
        rowIndex++;
      }
    }
  }

  *[Symbol.iterator]() {
    for (const [, row] of this.entries()) yield row;
  }

  slice(start, end) {
    return Array.from(this.entries(start, end), ([, row]) => row);
  }
}

async function parseFile(file, encoding, progress) {
  const reader = file.stream().getReader();
  const decoder = new TextDecoder(encoding, { fatal: true });
  const boundaries = /["\r\n]/g;
  const blocks = [];
  const preview = [];
  let columns;
  let numeric;
  let seen;
  let delimiter;
  let rowCount = 0;
  let carry = "";
  let scanned = 0;
  let quoted = false;
  let bytesRead = 0;

  function publishBlock(text) {
    if (!text) return;
    const start = rowCount;
    let bodyStart = 0;
    for (const [record, end] of records(text)) {
      if (!columns) {
        if (!record.trim()) continue;
        delimiter = delimiterFrom(record);
        columns = readFields(record, delimiter, 1);
        if (columns.some(column => !column)) throw new Error("첫 행의 빈 열 이름을 채워 주세요.");
        if (new Set(columns).size !== columns.length) throw new Error("첫 행에 같은 이름이 있어요. 열 이름을 서로 다르게 바꿔 주세요.");
        numeric = columns.map(() => true);
        seen = columns.map(() => false);
        bodyStart = end;
        continue;
      }
      const row = readFields(record, delimiter, rowCount + 2);
      if (!hasValue(row)) continue;
      if (row.length !== columns.length) throw new Error(`${rowCount + 2}번째 레코드의 열 개수가 첫 행과 달라요.`);
      for (let index = 0; index < columns.length; index++) {
        if (!numeric[index] || missingText.test(row[index])) continue;
        seen[index] = true;
        if (numberFrom(row[index]) === null) numeric[index] = false;
      }
      if (preview.length < 8) preview.push(row);
      rowCount++;
    }
    if (rowCount > start) blocks.push({ text: text.slice(bodyStart), start, end: rowCount });
  }

  function decode(bytes, stream) {
    try {
      return decoder.decode(bytes, { stream });
    } catch {
      throw new EncodingError();
    }
  }

  try {
    for (;;) {
      const { value, done } = await reader.read();
      carry += decode(value, !done);
      let complete = 0;
      boundaries.lastIndex = scanned;
      for (let match; (match = boundaries.exec(carry));) {
        if (match[0] === '"') quoted = !quoted;
        else if (!quoted) complete = match.index + 1;
      }
      scanned = carry.length;
      if (complete) {
        publishBlock(carry.slice(0, complete));
        carry = carry.slice(complete);
        scanned -= complete;
      }
      if (done) break;
      bytesRead += value.byteLength;
      progress(Math.min(99, Math.floor(bytesRead / file.size * 100)));
    }
    if (quoted) throw new Error("닫히지 않은 따옴표가 있어요. CSV를 확인해 주세요.");
    publishBlock(carry);
  } finally {
    await reader.cancel().catch(() => {});
  }
  if (!columns || !rowCount) throw new Error("첫 행에 열 이름이 있고 그 아래에 데이터가 있는 CSV를 불러와 주세요.");
  return {
    name: file.name,
    columns,
    numeric: columns.filter((_, index) => numeric[index] && seen[index]),
    preview,
    rowCount,
    rows: new CsvRows(blocks, delimiter, rowCount),
    example: false,
  };
}

export async function openCsv(file, progress = () => {}) {
  const bytes = new Uint8Array(await file.slice(0, 2).arrayBuffer());
  const utf16 = bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le" : bytes[0] === 0xfe && bytes[1] === 0xff ? "utf-16be" : "";
  try {
    return await parseFile(file, utf16 || "utf-8", progress);
  } catch (error) {
    if (!(error instanceof EncodingError)) throw error;
    if (!utf16) {
      try {
        return await parseFile(file, "euc-kr", progress);
      } catch (fallback) {
        if (!(fallback instanceof EncodingError)) throw fallback;
      }
    }
    throw new Error("파일 글자를 읽을 수 없어요. UTF-8 CSV로 저장해서 다시 불러와 주세요.");
  }
}
