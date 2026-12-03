export const ROW_LIMIT = 100000;
export const COLUMN_LIMIT = 300;
export const SMALL_SAMPLE = 10;
const missingSet = new Set(["", "na","n/a","nan","null","none","-","미상"]);
export const missing = s => missingSet.has(String(s ?? "").trim().toLowerCase());
const key = s => String(s ?? "").trim();
const header = s => key(s).toLowerCase().replace(/[\s_-]+/g, "_");
const yn = s => {
  const v = key(s).toLowerCase();
  if (["y","yes","true","1","예","있음"].includes(v)) return "Y";
  if (["n","no","false","0","아니오","없음"].includes(v)) return "N";
  return "";
};
const numeric = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+|\d{1,3}(?:,\d{3})+(?:\.\d+)?)(?:e[+-]?\d+)?$/i;
const validNum = (s, unit) => {
  const t = key(s);
  const marked = t.endsWith("%");
  const x = marked ? t.slice(0, -1).trim() : t;
  if (!numeric.test(x)) return null;
  const n = Number(x.replaceAll(",","")) * (unit === "fraction" && !marked ? 100 : 1);
  return Number.isFinite(n) && n >= 0 && n <= 100 ? n : null;
};
const validate = table => {
  if (!table?.columns?.length) throw new Error("파일에서 컬럼 이름을 읽지 못했어요.");
  if (table.columns.length > COLUMN_LIMIT) throw new Error(`파일의 컬럼을 ${COLUMN_LIMIT}개 이하로 줄여 주세요.`);
  if (table.rows.length > ROW_LIMIT) throw new Error("한 번에 분석할 수 있는 행은 최대 100,000개예요.");
};
export function quality(table) {
  validate(table);
  const blankByCol = table.columns.map(() => 0);
  const seen = new Set();
  let duplicates = 0;
  for (const row of table.rows) {
    for (let i=0;i<blankByCol.length;i++) if (missing(row[i])) blankByCol[i]++;
    const fingerprint = JSON.stringify(row);
    if (seen.has(fingerprint)) duplicates++;
    else seen.add(fingerprint);
  }
  return { blanks:blankByCol.reduce((a,b)=>a+b,0), blankByCol, duplicates };
}

export function combine(tables, config) {
  if (!tables.length) throw new Error("먼저 파일을 불러와 주세요.");
  tables.forEach(validate);
  const [left,right] = tables;
  if (config.mode === "single") return {
    ...left,
    audit:["선택한 파일 한 개만 분석합니다."],
  };
  if (tables.length < 2) throw new Error("파일을 두 개 이상 불러와 주세요.");
  if (config.mode === "append") {
    const expected = left.columns.map(header);
    if (new Set(expected).size !== expected.length) throw new Error("기준 파일에 같은 이름으로 해석되는 컬럼이 있어요. 컬럼명을 구분해 주세요.");
    if (tables.reduce((a,t)=>a+t.rows.length,0) > ROW_LIMIT) throw new Error("이어 붙인 결과가 100,000행을 넘어 분석을 중단했어요.");
    const rows = tables.flatMap(t => {
      const names = t.columns.map(header);
      if (names.length !== expected.length || new Set(names).size !== names.length || expected.some(n=>!names.includes(n))) {
        throw new Error(`‘${t.name}’의 컬럼 구성이 기준 파일과 달라요. 컬럼 이름을 맞춘 뒤 다시 시도해 주세요.`);
      }
      const indices = expected.map(n=>names.indexOf(n));
      return t.rows.map(row=>indices.map(i=>row[i]??""));
    });
    return {name:tables.map(t=>t.name).join(" + "), columns:left.columns, rows,
      audit:[`같은 컬럼을 확인하고 ${tables.length}개 파일의 행을 이어 붙였어요.`, `결합 전 총 행 수와 결합 후 행 수 모두 ${rows.length}행이에요.`, "완전 중복행은 표시만 하고 자동으로 삭제하지 않아요."]};
  }
  if (config.mode !== "join" || tables.length !== 2) throw new Error("키 연결은 파일 두 개일 때만 분석할 수 있어요.");
  const li = left.columns.indexOf(config.leftKey), ri = right.columns.indexOf(config.rightKey);
  if (li < 0 || ri < 0) throw new Error("두 파일에서 연결할 기준 컬럼을 각각 선택해 주세요.");
  const index = new Map();
  let skippedRight = 0, rightDuplicates = 0;
  for (const row of right.rows) {
    const id = key(row[ri]);
    if (missing(id)) { skippedRight++; continue; }
    if(index.has(id)) rightDuplicates++;
    else index.set(id,row);
  }
  if (rightDuplicates) throw new Error(`보조 파일의 기준값에 중복이 ${rightDuplicates}행 있어요. 연결하면 행이 늘어날 수 있어 중단했어요. 기준값당 한 행만 남기거나 고유한 기준을 고르세요.`);
  const extra = right.columns.map((name,i)=>({name,i})).filter(x=>x.i!==ri);
  const names = new Set(left.columns);
  const added = extra.map(({name})=>{
    const base="보조 · "+name;
    let label=base, i=2;
    while(names.has(label)) label=base+" ("+i+++ ")";
    names.add(label);return label;
  });
  let matched=0, missingLeft=0;
  const rows=left.rows.map(row=>{
    const id=key(row[li]);
    if (missing(id)) missingLeft++;
    const other = !missing(id) ? index.get(id) : undefined;
    if(other) matched++;
    return [...row,...extra.map(({i})=>other?.[i]??"")];
  });
  return {name:left.name+" + "+right.name, columns:[...left.columns,...added], rows, 
    audit:[`기준 ‘${config.leftKey}’ ↔ 보조 ‘${config.rightKey}’ · 앞뒤 공백을 제외하고 값이 같은 경우만 연결했어요.`,
      `기준 ${left.rows.length}행 → 연결 후 ${rows.length}행 · 일치 ${matched}행 · 불일치 ${rows.length-matched}행(빈 기준값 ${missingLeft}행 포함).`,
      `보조 ${right.rows.length}행 · 빈 기준값 ${skippedRight}행 제외. 불일치 행은 남기고 보조 값만 비웠어요.`],
    unmatched:rows.length-matched, matched};
}
export function quantile(sorted,p) {
  if (!sorted.length) return null;
  const x=(sorted.length-1)*p,i=Math.floor(x);
  return sorted[i]+(sorted[Math.ceil(x)]-sorted[i])*(x-i);
}
function stats(values) {
  values.sort((a,b)=>a-b);
  return {n:values.length, median:quantile(values,.5),q1:quantile(values,.25),q3:quantile(values,.75),mean:values.length?values.reduce((a,b)=>a+b,0)/values.length:null};
}
export function compare(table, config) {
  const gi = table.columns.indexOf(config.group), ri=table.columns.indexOf(config.rate), ci=table.columns.indexOf(config.grade);
  if (gi < 0 || ri < 0 || gi===ri || gi===ci || ri===ci) throw new Error("과거 기록, 금리, 대출 등급에는 서로 다른 컬럼을 골라 주세요.");
  if (!["percent","fraction"].includes(config.unit)) throw new Error("금리 단위를 선택해 주세요.");
  const defaultStatus=/^(loan[_ -]?status|default[_ -]?status|current[_ -]?default|대출상태|현재채무불이행)$/i.test(config.group);
  if (defaultStatus) throw new Error("현재 대출 상태는 과거 기록과 달라요. 과거 채무불이행 기록 컬럼을 선택해 주세요.");
  const series = {Y:[],N:[]}, groups = new Map(), gradeCounts = new Map();
  const audit = {badGroup:0,missingRate:0,invalidRate:0,missingGrade:0};
  for (const row of table.rows) {
    const group=yn(row[gi]);
    if (!group) {audit.badGroup++;continue;}
    const grade=ci>=0&&!missing(row[ci])?key(row[ci]):"";
    if (ci>=0 && !grade) audit.missingGrade++;
    if (ci>=0) {
      const display=grade || "등급 없음";
      if (!gradeCounts.has(display)) gradeCounts.set(display,{Y:0,N:0});
      gradeCounts.get(display)[group]++;
    }
    if (missing(row[ri])) {audit.missingRate++;continue;}
    const value=validNum(row[ri],config.unit);
    if (value===null) {audit.invalidRate++;continue;}
    series[group].push(value);
    if (grade) {
      if (!groups.has(grade)) groups.set(grade,{Y:[],N:[]});
      groups.get(grade)[group].push(value);
    }
  }
  const Y=stats(series.Y), N=stats(series.N);
  const gap=Y.n&&N.n?Y.median-N.median:null;
  const max = Math.max(series.Y.at(-1)??-Infinity,series.N.at(-1)??-Infinity);
  const min = Math.min(series.Y[0]??Infinity,series.N[0]??Infinity);
  const histogram = [];
  if (max>=min) {
    const width=max===min?1:(max-min)/12;
    const count=max===min?1:12;
    for(let i=0;i<count;i++) histogram.push({min:min+i*width,max:max===min?max:min+(i+1)*width,Y:0,N:0});
    for(const g of ["Y","N"]) for(const x of series[g]) histogram[Math.min(count-1,Math.floor((x-min)/width))][g]++;
  }
  const byGrade=[...groups].sort(([a],[b])=>a.localeCompare(b,"ko",{numeric:true})).map(([name,g])=>{
    const y=stats(g.Y),n=stats(g.N);return {name,Y:y,N:n,gap:y.n&&n.n?y.median-n.median:null,small:Math.min(y.n,n.n)<SMALL_SAMPLE};
  });
  return {Y,N,gap,audit,histogram,byGrade,gradeCounts:[...gradeCounts].sort(([a],[b])=>a.localeCompare(b,"ko",{numeric:true})),
    small:Math.min(Y.n,N.n)<SMALL_SAMPLE,used:Y.n+N.n,total:table.rows.length};
}
export function suggested(columns, words) {
  const found = words.map(header).map(word=>columns.find(col=>header(col)===word)).find(Boolean);
  return found || "";
}
