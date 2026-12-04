import {openCsv} from "./csv.mjs";
import {compare,combine,quality,ROW_LIMIT,COLUMN_LIMIT} from "./analysis.mjs";
import {profileColumns,compareFile} from "./questions.mjs";
import {groupLevels,runWelch} from "./ttest.mjs";
const files = new Map();
let current;
const meta=t=>({columns:t.columns,count:t.rows.length,name:t.name});
self.onmessage = async ({data:{id,type,payload}})=>{
  try {
    let result;
    if (type==="load") {
      const raw=await openCsv(payload.file);
      if(raw.rowCount>ROW_LIMIT || raw.columns.length>COLUMN_LIMIT) throw new Error("100,000행 · 300컬럼 이하 파일만 지원해요.");
      const t={name:payload.name,columns:raw.columns,rows:raw.rows.slice(0,raw.rowCount)};
      files.set(payload.fileId,t);result=meta(t);
    } else if(type==="example"){
      files.clear();
      const t={name:"가상 대출 데이터",columns:["cb_person_default_on_file","loan_int_rate","loan_grade","person_age"],rows:[]};
      for (let i=0;i<72;i++){
        const grade=i<24?"A":i<48?"B":"C";
        const j=i%24;
        const y=j<(grade==="A"?7:grade==="B"?11:17);
        const rate=6+(grade==="A"?0:grade==="B"?3:6)+(i*13%11)*.4+(y?.9:0);
        t.rows.push([y?"Y":"N",rate.toFixed(2),grade,String(23+(i*11%36))]);
      }
      t.rows.push(["Y","","B","44"],["미상","9","A","29"],["N","-2","C","38"],[...t.rows[2]]);
      files.set(payload.fileId,t);result=meta(t);
    } else if(type==="remove"){files.delete(payload.fileId);current=undefined;result=true;
    } else if(type==="combine"){
      current=undefined;
      const tables=payload.ids.map(k=>files.get(k)).filter(Boolean);
      const t=combine(tables,payload);const inspection=quality(t);
      current={t,inspection,token:id};
      result={...meta(t),inspection,profiles:profileColumns(t),notes:t.audit,matched:t.matched,unmatched:t.unmatched,token:id};
    } else if(type==="test-levels"||type==="welch"){
      if(!current || current.token!==payload.token) throw new Error("현재 선택한 파일을 다시 확인해 주세요.");
      result=type==="test-levels"?groupLevels(current.t,payload.group):runWelch(current.t,payload);
    } else if(type==="analyze"){
      if(!current || current.token!==payload.token) throw new Error("현재 선택한 파일을 다시 확인해 주세요.");
      result=payload.mode==="loan"?compare(current.t,payload):compareFile(current.t,payload);
    } else throw new Error("지원하지 않는 분석이에요.");
    self.postMessage({id,result});
  } catch(error){ self.postMessage({id,error:error.message || "파일을 처리하지 못했어요."}); }
};
