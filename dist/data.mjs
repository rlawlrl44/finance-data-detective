const sampleGroups = [
  ["5인 미만", [75, 68, 89, 51, 63, 74], [4200, 3800, 4800, 3100, 3600, 4500], [11000, 10200, 12400, 8000, 9500, 12700]],
  ["5~29인", [49, 53, 66, 43, 47, 62], [780, 760, 990, 620, 700, 950], [6600, 6200, 8600, 5600, 6200, 8800]],
  ["30~99인", [43, 39, 53, 32, 40, 53], [240, 230, 320, 200, 230, 280], [9400, 8800, 12300, 8100, 9000, 11400]],
  ["100인 이상", [22, 18, 34, 12, 19, 25], [43, 37, 63, 27, 39, 51], [12600, 10800, 18600, 8000, 11300, 14700]],
];
const sampleRegions = ["동부", "서부", "남부", "북부", "중부", "해안"];
export const accident = "재해발생건수";
export const workplaces = "사업장 수";
export const workers = "근로자 수";
export const sampleData = {
  name: "사업장 규모별 재해",
  columns: ["사업장 규모", "지역", accident, workplaces, workers],
  rows: sampleGroups.flatMap(([size, events, sites, people]) =>
    sampleRegions.map((region, index) => [size, region, events[index], sites[index], people[index]])),
  example: true,
};

const numericText = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+|\d{1,3}(?:,\d{3})+(?:\.\d+)?)(?:e[+-]?\d+)?$/i;
export const missingText = /^(?:|NA|N\/A|NULL|NaN|-)$/i;

export function numberFrom(value) {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (!numericText.test(value)) return null;
  const number = Number(value.replaceAll(",", ""));
  return Number.isFinite(number) ? number : null;
}

export function numericColumns({ columns, rows }) {
  return columns.filter((_, index) => {
    const filled = rows.map(row => row[index]).filter(cell => !missingText.test(cell));
    return filled.length > 0 && filled.every(value => numberFrom(value) !== null);
  });
}

export const maxGroups = 100000;
export const groupLimitMessage = "그룹이 너무 많아요. 값의 종류가 적은 변수를 고르거나 데이터 행의 범위를 좁혀 주세요.";

export function compareGroups(data, { group, value, denominator }) {
  const groupIndex = data.columns.indexOf(group);
  const valueIndex = value ? data.columns.indexOf(value) : -1;
  const denominatorIndex = denominator ? data.columns.indexOf(denominator) : -1;
  const groups = new Map();
  let blankGroup = 0;
  for (const row of data.rows) {
    const label = String(row[groupIndex]);
    if (!label) {
      blankGroup++;
      continue;
    }
    if (!groups.has(label)) {
      if (groups.size >= maxGroups) throw new Error(groupLimitMessage);
      groups.set(label, { label, sum: 0, base: 0, rawSum: 0, rawCount: 0, count: 0, skipped: 0 });
    }
    const entry = groups.get(label);
    const amount = valueIndex < 0 ? 1 : numberFrom(row[valueIndex]);
    if (amount !== null) {
      entry.rawSum += amount;
      entry.rawCount++;
    }
    const base = denominatorIndex < 0 ? 1 : numberFrom(row[denominatorIndex]);
    if (amount === null || base === null || base <= 0) {
      entry.skipped++;
      continue;
    }
    entry.sum += amount;
    entry.base += base;
    entry.count++;
  }
  const entries = [...groups.values()].map(entry => {
    let amount = entry.count ? entry.sum : null;
    if (denominatorIndex >= 0) {
      amount = entry.skipped ? null : (entry.sum / entry.base) * 1000;
    }
    return { ...entry, value: Number.isFinite(amount) ? amount : null };
  });
  entries.sort((a, b) => (b.value ?? -Infinity) - (a.value ?? -Infinity) || a.label.localeCompare(b.label, "ko"));
  return { entries, blankGroup };
}

export function frequencies(rows, index) {
  const counts = new Map();
  let missing = 0;
  for (const row of rows) {
    const label = String(row[index]);
    if (!label) {
      missing++;
      continue;
    }
    if (!counts.has(label) && counts.size >= maxGroups) throw new Error(groupLimitMessage);
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  const entries = [...counts].map(([label, value]) => ({ label, value }));
  entries.sort((a, b) => b.value - a.value || a.label.localeCompare(b.label, "ko"));
  return { entries, missing };
}

export function histogram(rows, index, requestedBins) {
  let minimum = Infinity;
  let maximum = -Infinity;
  let count = 0;
  let missing = 0;
  for (const row of rows) {
    const value = numberFrom(row[index]);
    if (value === null) {
      missing++;
      continue;
    }
    minimum = Math.min(minimum, value);
    maximum = Math.max(maximum, value);
    count++;
  }
  if (!count) return { entries: [], missing };
  const span = maximum - minimum;
  if (!span) return { entries: [{ lower: minimum, upper: maximum, value: count }], missing };
  const binCount = requestedBins || Math.min(8, Math.max(2, Math.ceil(Math.sqrt(count))));
  const magnitude = Math.max(Math.abs(minimum), Math.abs(maximum));
  const scale = !Number.isFinite(span) || magnitude < 1e-250 ? magnitude : 1;
  const low = minimum / scale;
  const width = (maximum / scale - low) / binCount;
  if (!width) return { entries: [{ lower: minimum, upper: maximum, value: count }], missing };
  const entries = Array.from({ length: binCount }, (_, index) => ({
    lower: index === 0 ? minimum : (low + index * width) * scale,
    upper: index === binCount - 1 ? maximum : (low + (index + 1) * width) * scale,
    value: 0,
  }));
  for (const row of rows) {
    const value = numberFrom(row[index]);
    if (value === null) continue;
    let candidate = Math.floor((value / scale - low) / width);
    candidate = Math.min(binCount - 1, Math.max(0, candidate));
    if (candidate + 1 < binCount && value >= entries[candidate + 1].lower) candidate++;
    else if (candidate > 0 && value < entries[candidate].lower) candidate--;
    entries[candidate].value++;
  }
  return { entries, missing };
}
