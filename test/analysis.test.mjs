import {test} from "node:test";
import assert from "node:assert/strict";
import {combine,compare,quality,quantile} from "../dist/analysis.mjs";
import {openCsv} from "../dist/csv.mjs";
import {createReportDocx} from "../dist/report.mjs";
const sample={name:"가상",columns:["id","past_default","rate","grade"],rows:[
  ["1","Y","10","A"],["2","Y","20","A"],["3","N","5","A"],["4","N","15","B"],
  ["5","Y","","A"],["6","N","-1","B"],["7","미상","10","A"],["8","Y","12%",""],
]};
const settings={group:"past_default",rate:"rate",grade:"grade",unit:"percent"};
test("known medians, within-grade difference and distinct exclusion reasons",()=>{
  const x=compare(sample,settings);
  assert.deepEqual([x.Y.n,x.N.n,x.Y.median,x.N.median,x.gap,x.used,x.total],[3,2,12,10,2,5,8]);
  assert.deepEqual(x.audit,{badGroup:1,missingRate:1,invalidRate:1,missingGrade:1});
  assert.equal(x.byGrade[0].gap,10);
  assert.equal(x.byGrade[0].small,true);
  assert.equal(x.histogram.reduce((sum,b)=>sum+b.Y+b.N,0),5);
  assert.equal(quantile([1,5],.25),2);
});
test("fraction unit and explicit percent do not double-scale",()=>{
  const s={...sample,rows:[["1","Y","0.125","A"],["2","N","10%","A"]]};
  const x=compare(s,{...settings,unit:"fraction"});
  assert.equal(x.gap,2.5);
});
test("current status cannot silently stand in for history",()=>{
  assert.throws(()=>compare({...sample,columns:["id","loan_status","rate","grade"]},{...settings,group:"loan_status"}),/현재 대출 상태/);
});
test("append reorders matching headers; inconsistent headers stop",()=>{
  const t={name:"보조",columns:["grade","rate","past_default","id"],rows:[["C","7","N","9"]]};
  assert.deepEqual(combine([sample,t],{mode:"append"}).rows.at(-1),["9","N","7","C"]);
  assert.throws(()=>combine([sample,{...t,columns:["key"]}],{mode:"append"}),/달라요/);
});
test("join keeps left size, reports misses and blocks right multiplicity",()=>{
  const t={name:"보조",columns:["key","label"],rows:[["1","first"],["2","second"]]};
  const j=combine([sample,t],{mode:"join",leftKey:"id",rightKey:"key"});
  assert.equal(j.rows.length,8);assert.equal(j.matched,2);assert.equal(j.unmatched,6);
  assert.deepEqual(j.rows[0],["1","Y","10","A","first"]);
  assert.deepEqual(j.rows.at(-1),["8","Y","12%","",""]);
  assert.throws(()=>combine([sample,{...t,rows:[...t.rows,t.rows[0]]}],{mode:"join",leftKey:"id",rightKey:"key"}),/중복이 1행/);
});
test("CSV text, duplicate count and DOCX ZIP signature",async()=>{
  const f=await openCsv(new File(["구분,금리\nY,12\nY,12\nN,8"],"가상.csv"));
  assert.equal(f.rowCount,3);
  assert.equal(quality({columns:f.columns,rows:f.rows.slice(0,f.rowCount)}).duplicates,1);
  const bytes=new Uint8Array(await createReportDocx({title:"검증 보고서",sections:[{heading:"결과",paragraphs:["금리 중앙값"]}]}).arrayBuffer());
  assert.deepEqual([...bytes.slice(0,4)],[80,75,3,4]);
});
