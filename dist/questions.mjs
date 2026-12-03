import {missing,quantile,suggested} from "./analysis.mjs";

export const loanAliases = {
  group:["cb_person_default_on_file","historical_default","past_default","prior_default","default_history","과거 채무불이행 기록"],
  rate:["loan_int_rate","loan_interest_rate","interest_rate","loan_rate","금리","대출 금리"],
  grade:["loan_grade","credit_grade","grade","대출 등급","등급"]
};
const binaryYes = new Set(["y","yes","true","1","예","있음"]);
const binaryNo = new Set(["n","no","false","0","아니오","없음"]);
const numberPattern=/^[+-]?(?:\d+(?:\.\d*)?|\.\d+|\d{1,3}(?:,\d{3})+(?:\.\d+)?)(?:e[+-]?\d+)?$/i;
const key=s=>String(s??"").trim();
export function measurement(s) {
  const raw=key(s), percent=raw.endsWith("%"), plain=percent?raw.slice(0,-1).trim():raw;
  if(!numberPattern.test(plain))return null;
  const value=Number(plain.replaceAll(",",""));
  return Number.isFinite(value)?{value,unit:percent?"percent":"plain"}:null;
}
const identifier=name=>/(^|[ _-])(id|code|zip|postal|phone|ssn)([ _-]|$)|식별자|고객번호|계좌번호|우편번호|(?:^|\s)코드$|(?:ID|Id)$/.test(name);
const dateLike=s=>/^\d{4}[-/.년]\s?\d{1,2}(?:[-/.월]\s?\d{1,2})?/.test(s);
export function profileColumns({columns,rows}) {
  // Evenly sample across the active dataset; the actual analysis checks every row.
  const count=Math.min(rows.length,2400);
  const sample=Array.from({length:count},(_,i)=>rows[Math.floor(i*rows.length/count)]);
  return columns.map((name,i)=>{
    let filled=0,numeric=0,dates=0,plain=0,percent=0,yes=0,no=0;
    const distinct=new Set(), knownId=identifier(name.replace(/^보조 · /,""));
    for(const row of sample){
      const s=key(row[i]); if(missing(s))continue;
      filled++; if(distinct.size<51)distinct.add(s);
      const x=measurement(s); if(x){numeric++;if(x.unit==="percent")percent++;else plain++;}
      if(dateLike(s)) dates++;
      if(binaryYes.has(s.toLowerCase())) yes++;
      if(binaryNo.has(s.toLowerCase())) no++;
    }
    const size=distinct.size, repeated=size<filled;
    const numericLike=filled>0&&numeric/filled>=.9;
    return {name,size,filled,numeric:!knownId&&numericLike,percent:percent>0&&plain===0,
      mixed:percent>0&&plain>0,binary:yes>0&&no>0&&(yes+no)/filled>=.9,
      category:!knownId&&filled>0&&size<=30&&dates/filled<.5&&(!numericLike||size<=8)&&(repeated||!numericLike&&size<=8)};
  });
}
function named(cols,aliases){
  return suggested(cols,aliases)||cols.find(c=>suggested([c.replace(/^보조 · /,"")],aliases))||"";
}
export function proposeQuestions(profiles) {
  const nums=profiles.filter(x=>x.numeric&&!x.mixed), cats=profiles.filter(x=>x.category);
  const group=named(profiles.filter(x=>x.binary).map(x=>x.name),loanAliases.group);
  const rate=named(nums.map(x=>x.name),loanAliases.rate);
  const grade=named(cats.map(x=>x.name),loanAliases.grade);
  const questions=[];
  if(group&&rate)questions.push({mode:"loan",group,rate,grade});
  for(const cat of cats.filter(c=>c.size>=2).slice(0,4)){
    const metric=nums.find(n=>n.name!==cat.name&&!n.binary);
    if(metric)questions.push({mode:"grouped",group:cat.name,value:metric.name});
  }
  if(cats.length)questions.push({mode:"frequency",group:cats[0].name});
  if(nums.length)questions.push({mode:"summary",value:(nums.find(n=>!n.binary)||nums[0]).name});
  return questions;
}
const summarize=values=>{
  values.sort((a,b)=>a-b);
  return {n:values.length,min:values[0]??null,max:values.at(-1)??null,mean:values.length?values.reduce((sum,x)=>sum+x/values.length,0):null,median:quantile(values,.5),q1:quantile(values,.25),q3:quantile(values,.75)};
};
export function compareFile(table,{mode,group,value}){
  if(!["grouped","frequency","summary"].includes(mode))throw new Error("비교 방식을 선택해 주세요.");
  const byGroup=mode!=="summary", needsValue=mode!=="frequency";
  const gi=table.columns.indexOf(group), vi=table.columns.indexOf(value);
  if((byGroup&&gi<0)||(needsValue&&vi<0)||(mode==="grouped"&&gi===vi))throw new Error("비교 기준과 숫자 컬럼을 확인해 주세요.");
  const audit={missingGroup:0,missingValue:0,invalidValue:0};
  let total=0,unit;
  const groups=new Map();
  for(const row of table.rows){
    const label=byGroup?key(row[gi]):"전체";
    if(byGroup&&missing(label)){audit.missingGroup++;continue;}
    if(!groups.has(label)){
      if(groups.size===50)throw new Error("그룹이 50개를 넘어요. 값의 종류가 적은 컬럼을 선택해 주세요.");
      groups.set(label,{n:0,values:[]});
    }
    const bucket=groups.get(label);
    if(needsValue){
      if(missing(row[vi])){audit.missingValue++;continue;}
      const parsed=measurement(row[vi]);
      if(!parsed){audit.invalidValue++;continue;}
      if(unit&&unit!==parsed.unit)throw new Error("숫자와 % 값이 섞여 있어요. 같은 단위로 정리한 파일을 사용해 주세요.");
      unit=parsed.unit;bucket.values.push(parsed.value);
    }
    bucket.n++;total++;
  }
  return {total,unit:unit||"plain",audit,groups:[...groups].map(([label,b])=>({label,n:b.n,...(needsValue?summarize(b.values):{})})).sort((a,b)=>b.n-a.n||a.label.localeCompare(b.label,"ko"))};
}
