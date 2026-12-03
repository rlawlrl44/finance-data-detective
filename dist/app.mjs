import {suggested,SMALL_SAMPLE} from "./analysis.mjs";
import {xlsxToCsv} from "./xlsx.mjs";
import {automaticDefinition} from "./column-guide.mjs";
import {loadColumnDictionary} from "./local-column-dictionary.mjs";
import {downloadReportDocx} from "./report.mjs";
const $=id=>document.getElementById(id);
const node=(tag,val,cls)=>{const el=document.createElement(tag);if(val!==undefined)el.textContent=val;if(cls)el.className=cls;return el};
const fmt=new Intl.NumberFormat("ko-KR",{maximumFractionDigits:2});
const num=v=>v===null||v===undefined?"—":fmt.format(v);
const pct=v=>v===null?"—":num(v)+"%";
const point=v=>v===null?"—":(v>0?"+":"")+num(v)+"%p";
const localeDate = new Intl.DateTimeFormat("ko-KR",{timeZone:"Asia/Seoul",dateStyle:"medium"});
const worker=new Worker(new URL("./worker.mjs",import.meta.url),{type:"module"});
let requestId=0, seq=0, runId=0, fileSeq=0;
const pending=new Map();
worker.onmessage=({data:{id,result,error}})=>{const op=pending.get(id);if(!op)return;pending.delete(id);if(error)op.reject(new Error(error));else op.resolve(result)};
worker.onerror=()=>{for(const op of pending.values())op.reject(new Error("브라우저 작업이 멈췄어요. 페이지를 새로고침해 주세요."));pending.clear()};
function call(type,payload){return new Promise((resolve,reject)=>{const id=++requestId;pending.set(id,{resolve,reject});worker.postMessage({id,type,payload})})}
let sources=[],current=null,currentReport=null,busy=false;
function status(el,line="",error=false){el.textContent=line;el.hidden=!line;el.classList.toggle("error",error)}
function options(el,columns,placeholder,value){
  el.replaceChildren(new Option(placeholder,""),...columns.map(x=>new Option(x,x)));
  if(columns.includes(value))el.value=value;
}
const terms={
  "cb_person_default_on_file":"과거 채무불이행 기록: 이전에 채무를 약속대로 갚지 못한 것으로 기록된 적이 있는지",
  "loan_status":"현재 대출 상태: 코드의 정확한 뜻은 원본 자료에서 확인",
  "loan_grade":"대출 등급",
  "loan_int_rate":"대출 금리",
  "loan_interest_rate":"대출 금리",
  "person_age":"신청자 나이",
  "person_income":"신청자 소득",
  "person_home_ownership":"신청자의 주거 소유 형태",
  "person_emp_length":"현재 직장에서 일한 기간",
  "loan_intent":"대출 목적",
  "loan_amnt":"대출 금액",
  "loan_percent_income":"소득 대비 대출 관련 비율",
  "cb_person_cred_hist_length":"신용 거래 이력 기간",
};
const aliases={
  group:["cb_person_default_on_file","historical_default","past_default","prior_default","default_history","과거 채무불이행 기록"],
  rate:["loan_int_rate","loan_interest_rate","interest_rate","loan_rate","금리","대출 금리"],
  grade:["loan_grade","credit_grade","grade","대출 등급","등급"]
};
function readTable(holder,head,rows){
  const t=node("table"),thead=node("thead"),tbody=node("tbody"),hr=node("tr");
  for(const title of head){const th=node("th",title);th.scope="col";hr.append(th)}
  thead.append(hr);t.append(thead,tbody);
  for(const row of rows){const tr=node("tr");row.forEach(v=>tr.append(node("td",String(v??"—"))));tbody.append(tr)}
  holder.replaceChildren(t);
}
function invalidateResult(){
  runId++;$("results").hidden=true;currentReport=null;status($("analysis-status"));
}
function showFiles(){
  $("file-list").replaceChildren();
  for(const [i,f] of sources.entries()){
    const li=node("li");li.append(node("span",`${i+1}. ${f.name} · ${num(f.count)}행 · ${f.columns.length}컬럼`));
    const del=node("button","빼기","remove");del.type="button";del.setAttribute("aria-label",f.name+" 빼기");
    del.disabled=busy;
    del.onclick=async()=>{sources=sources.filter(x=>x.id!==f.id);await call("remove",{fileId:f.id});setSources()};
    li.append(del);$("file-list").append(li);
  }
}
function busyFiles(value){busy=value;$("files").disabled=value;$("start-demo").disabled=value;showFiles()}
function setSources(){
  showFiles();
  const old=$("single").value;
  $("single").replaceChildren(...sources.map(f=>new Option(f.name,f.id)));
  if(sources.some(f=>f.id===old))$("single").value=old;
  if(sources.length===1)$("single").value=sources[0].id;
  $("combine-controls").disabled=!sources.length;
  $("mode").querySelector('[value=append]').disabled=sources.length<2;
  $("mode").querySelector('[value=join]').disabled=sources.length!==2;
  if($("mode").selectedOptions[0]?.disabled)$("mode").value="single";
  const [a,b]=sources;
  const existing=($("left-key").value && $("right-key").value)?[$("left-key").value,$("right-key").value]:[];
  const common=a?.columns.find(c=>b?.columns.some(x=>x.trim().toLowerCase()===c.trim().toLowerCase()) && /(^id$|date|월|일자|키|날짜|month|_id$)/i.test(c));
  options($("left-key"),a?.columns??[],"기준 컬럼 선택",existing[0]||common);
  options($("right-key"),b?.columns??[],"보조 컬럼 선택",existing[1]||b?.columns.find(x=>x.trim().toLowerCase()===common?.trim().toLowerCase()));
  refresh();
}
async function addFiles(list){
  if(busy)return;
  const files=Array.from(list??[]);
  if(!files.length)return;
  if(files.length+sources.length>3){status($("file-status"),"최대 3개까지 올릴 수 있어요. 먼저 필요 없는 파일을 빼 주세요.",true);return}
  busyFiles(true);const messages=[];
  for(const file of files){
    try{
      const extension=file.name.split(".").at(-1).toLowerCase();
      if(!["csv","xlsx"].includes(extension))throw new Error("CSV 또는 XLSX 파일만 지원해요.");
      const max=extension==="xlsx"?12:20;
      if(file.size>max*1024*1024)throw new Error(`${extension.toUpperCase()} 파일 크기 한도는 ${max}MB예요.`);
      status($("file-status"),file.name+" 읽는 중…");
      const input=extension==="xlsx"?await xlsxToCsv(file):file;
      const id=String(++fileSeq);
      const meta=await call("load",{fileId:id,file:input,name:file.name});
      sources.push({...meta,id});
    }catch(error){messages.push(file.name+": "+error.message)}
  }
  busyFiles(false);
  status($("file-status"),messages.length?messages.join("\n"):"파일을 읽었어요. 검증할 컬럼을 확인해 주세요.",!!messages.length);
  setSources();
}
$("files").addEventListener("change",e=>{const list=Array.from(e.target.files);e.target.value="";addFiles(list)});
const drop=$("drop");
for(const event of ["dragenter","dragover"]){drop.addEventListener(event,e=>{e.preventDefault();drop.classList.add("over")})}
for(const event of ["dragleave","drop"]){drop.addEventListener(event,e=>{e.preventDefault();drop.classList.remove("over");if(event==="drop")addFiles(e.dataTransfer.files)})}
$("start-demo").addEventListener("click",async()=>{
  if(busy)return;
  if(sources.some(f=>!f.demo)&&!window.confirm("현재 목록의 파일을 빼고 가상 예제로 바꿀까요? 원본 파일은 변경되지 않아요."))return;
  busyFiles(true);
  try{
    const id=String(++fileSeq);
    const meta=await call("example",{fileId:id});
    sources=[{...meta,id,demo:true}];$("mode").value="single";$("unit").value="percent";
    status($("file-status"),"가상 데이터예요. 실제 대출 고객이나 실적을 나타내지 않습니다.");
    setSources();
    $("sources").scrollIntoView({block:"start"});
  }catch(e){status($("file-status"),e.message,true)}finally{busyFiles(false)}
});
for(const id of ["mode","single","left-key","right-key"])$(id).addEventListener("change",refresh);
for(const id of ["group","rate","grade","unit"])$(id).addEventListener("change",invalidateResult);
async function refresh(){
  const own=++seq;
  const preserve=Object.fromEntries(["group","rate","grade"].map(x=>[x,$(x).value]));
  invalidateResult();current=null;$("settings").disabled=true;$("dictionary").hidden=true;
  const mode=$("mode").value;
  $("single-wrap").hidden=mode!=="single";$("keys").hidden=mode!=="join";
  if(!sources.length){status($("audit-status"));return}
  if(mode==="join"&&(!$("left-key").value||!$("right-key").value)){
    status($("audit-status"),"기준 파일과 보조 파일에서 연결할 컬럼을 하나씩 골라 주세요.");return;
  }
  status($("audit-status"),"파일 기준과 행 수 확인 중…");
  try{
    const ids=mode==="single"?[$("single").value||sources[0].id]:sources.map(s=>s.id);
    const t=await call("combine",{mode,ids,leftKey:$("left-key").value,rightKey:$("right-key").value});
    if(own!==seq)return;
    current=t;
    for(const id of ["group","rate","grade"]){
      options($(id),t.columns,id==="grade"?"사용하지 않음":"컬럼을 선택해 주세요",t.columns.includes(preserve[id])?preserve[id]:suggested(t.columns,aliases[id]));
    }
    if(t.unmatched!==undefined&&t.matched===0){status($("audit-status"),"일치 행이 0개예요. 기준값이나 날짜 형식을 확인해 주세요.\n"+t.notes.join("\n"),true)}
    else status($("audit-status"),`분석 대상 ${num(t.count)}행 · 완전 중복 ${num(t.inspection.duplicates)}행 · 결측 셀 ${num(t.inspection.blanks)}개\n`+t.notes.join("\n"));
    $("dictionary").hidden=false;
    $("settings").disabled=t.matched===0;
    if($("dictionary").open) paintDictionary();
  }catch(error){if(own===seq)status($("audit-status"),error.message,true)}
}
let dictionarySeq=0;
async function paintDictionary(){
  if(!current)return;
  const t=current,m=++dictionarySeq,holder=$("dictionary-table");
  const normalizeName=n=>n.replace(/^보조 · /,"");
  const base=(n,d)=>{const label=normalizeName(n).trim(), canon=label.toLowerCase().replace(/[\s-]+/g,"_"); return Object.hasOwn(terms,canon)?terms[canon]:automaticDefinition(label,d).meaning;};
  const render=d=>readTable(holder,["원본 컬럼","한국어 뜻","결측값"],t.columns.map((n,i)=>[n,base(n,d),num(t.inspection.blankByCol[i])]));
  render();
  try{const local=await loadColumnDictionary(t.columns.map(n=>normalizeName(n).replace(/([a-z])([A-Z])/g,"$1 $2").toLowerCase()));
    if(current===t&&m===dictionarySeq)render(local);
  }catch{}
}
$("dictionary").addEventListener("toggle",()=>{if($("dictionary").open)paintDictionary()});
function buildHistogram(result){
  const host=$("histogram");host.replaceChildren(node("p","■ 기록 있음(Y)　■ 기록 없음(N)","chart-key"));
  const keyEl=host.firstChild;
  keyEl.replaceChildren(node("b","● 기록 있음(Y)"),node("b","● 기록 없음(N)"));keyEl.firstChild.style.color="#8b4e68";keyEl.lastChild.style.color="#2c7460";
  const rows=result.histogram;
  if(!rows.length){host.append(node("p","유효한 금리가 없어요."));return}
  const maxPart=Math.max(...rows.flatMap(b=>[result.Y.n?b.Y/result.Y.n:0,result.N.n?b.N/result.N.n:0]));
  for(const b of rows){
    const row=node("div",undefined,"hist-row");
    row.append(node("span",b.min===b.max?pct(b.min):`${num(b.min)}–${num(b.max)}%`));
    const bars=node("div");
    for(const g of ["Y","N"]){
      const n=result[g].n,share=n?b[g]/n:0;
      const bar=node("div",undefined,"hist-bar"),v=node("span",undefined,g.toLowerCase());
      bar.setAttribute("role","img");bar.setAttribute("aria-label",`${g}: ${b[g]}행, ${pct(share*100)}`);bar.title=bar.getAttribute("aria-label");
      v.style.width=(maxPart?share/maxPart*100:0)+"%";bar.append(v);bars.append(bar);
    }
    row.append(bars);host.append(row);
  }
}
function showResults(t,config,result){
  const {Y,N,gap,audit,small}=result;
  $("result-caption").textContent=t.name+" · 금리 비교에 사용한 행 "+num(result.used)+" / "+num(t.count);
  let finding;
  if(gap===null)finding="두 그룹 모두에 유효한 금리가 있어야 비교할 수 있어요.";
  else if(Math.round(Math.abs(gap)*100)===0)finding="소수점 둘째 자리까지 두 그룹의 금리 중앙값이 같아요.";
  else finding=`이 자료에서는 과거 기록이 있는 그룹의 금리 중앙값이 ${num(Math.abs(gap))}%p ${gap>0?"높아요":"낮아요"}.`;
  if(small&&gap!==null)finding+=" 한쪽이 "+SMALL_SAMPLE+"행 미만이라 숫자는 참고용이에요.";
  $("result-message").textContent=finding;
  $("metrics").replaceChildren(...[["기록 있음 (Y)",Y],["기록 없음 (N)",N]].map(([label,s])=>{
    const box=node("div",undefined,"metric");
    box.append(node("span",label),node("strong",pct(s.median)),node("small",`중앙값 · ${num(s.n)}행 · 평균 ${pct(s.mean)} · 가운데 50% ${pct(s.q1)}–${pct(s.q3)}`));
    return box;
  }));
  buildHistogram(result);
  if(!config.grade)$("grades").replaceChildren(node("p","등급 컬럼을 선택하면 등급별 비교를 볼 수 있어요."));
  else readTable($("grades"),["등급","Y 인원","N 인원"],result.gradeCounts.map(([k,v])=>[k,num(v.Y),num(v.N)]));
  if(!result.byGrade.length)$("stratified").replaceChildren(node("p","비교할 등급별 유효 금리가 없어요."));
  else readTable($("stratified"),["등급","Y 중앙값 (행)","N 중앙값 (행)","차이 (Y−N)","읽는 법"],result.byGrade.map(x=>[
    x.name,`${pct(x.Y.median)} (${x.Y.n})`,`${pct(x.N.median)} (${x.N.n})`,point(x.gap),x.gap===null?"비교 불가":x.small?"소표본 · 참고용":"이 자료 안의 차이"
  ]));
  const basis=[
    ...t.notes,
    `전체 ${num(t.count)}행 → 금리 비교 ${num(result.used)}행. 순서대로 제외: 과거 기록 확인 불가 ${num(audit.badGroup)}행, 금리 결측 ${num(audit.missingRate)}행, 숫자 형식·범위 오류 ${num(audit.invalidRate)}행.`,
    `선택한 컬럼: 과거 기록 ‘${config.group}’, 금리 ‘${config.rate}’${config.grade?", 등급 ‘"+config.grade+"’":""}. 숫자 금리 해석: ${config.unit==="percent"?"12.5 = 12.5%":"0.125 = 12.5%"}. % 기호가 붙은 값은 항상 그대로 읽습니다.`,
    `완전 중복 추가 행 ${num(t.inspection.duplicates)}개는 자동으로 지우지 않았어요.${config.grade?" 등급 결측 "+num(audit.missingGrade)+"행은 등급별 비교에서 제외돼요.":""}`,
    `중앙값은 금리를 크기순으로 놓았을 때 가운데 값이에요. 가운데 50%의 경계(25·75백분위)는 값 사이를 선형 보간해 계산했습니다. ${SMALL_SAMPLE}행 미만 기준은 통계 검정 기준이 아니라 해석 주의 표시예요.`,
    "두 그룹에 차이가 있더라도 과거 기록이 금리 차이를 일으켰다고 볼 수는 없어요. 등급을 맞춘 뒤에도 다른 요인이 남을 수 있어요."
  ];
  $("basis").replaceChildren(...basis.map(x=>node("p",x)));
  currentReport={title:"금융 데이터 탐정 · 대출 검증 보고서",datasetName:"금융 데이터 탐정",sections:[
    {heading:"1. 검증 질문",paragraphs:["과거 채무불이행 기록이 있는 그룹과 없는 그룹의 대출 금리·등급은 어떻게 다른가?",`작성일: ${localeDate.format(new Date())}`,`분석 파일: ${t.name}`,...(sources.some(f=>f.demo)?["가상 데이터 예제이며 실제 고객·실적이 아닙니다."]:[])]},
    {heading:"2. 전체 비교",paragraphs:[finding,...[["Y",Y],["N",N]].map(([g,s])=>`${g}: ${s.n}행, 중앙값 ${pct(s.median)}, 평균 ${pct(s.mean)}, 가운데 50% ${pct(s.q1)}–${pct(s.q3)}.`)]},
    {heading:"3. 등급별 비교",paragraphs:result.byGrade.length?result.byGrade.slice(0,100).map(x=>`${x.name} · Y ${pct(x.Y.median)} (${x.Y.n}행), N ${pct(x.N.median)} (${x.N.n}행), 차이 ${point(x.gap)}${x.small?" · 소표본 또는 비교 불가":""}`):["등급별 결과가 없습니다."]},
    {heading:"4. 계산 근거와 해석 한계",paragraphs:basis}
  ]};
  $("results").hidden=false;
  $("result-heading").focus();
}
$("analysis-form").addEventListener("submit",async event=>{
  event.preventDefault();if(!current)return;
  const t=current,id=++runId;
  const config={group:$("group").value,rate:$("rate").value,grade:$("grade").value,unit:$("unit").value,token:t.token};
  currentReport=null;$("results").hidden=true;
  status($("analysis-status"),"두 그룹의 금리와 등급을 비교하고 있어요.");
  try{const result=await call("analyze",config);if(id===runId&&current===t){status($("analysis-status"));showResults(t,config,result)}}
  catch(error){if(id===runId)status($("analysis-status"),error.message,true)}
});
$("word").onclick=()=>{if(currentReport){try{downloadReportDocx(currentReport);$("export-status").textContent="Word 다운로드를 시작했어요."}catch(e){$("export-status").textContent=e.message}}};
$("pdf").onclick=()=>{if(currentReport){$("export-status").textContent="인쇄 창에서 PDF로 저장을 선택해 주세요.";window.print()}};
