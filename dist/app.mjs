import {SMALL_SAMPLE} from "./analysis.mjs";
import {testGraphs,fileGraph} from "./stat-charts.mjs";
import {proposeQuestions} from "./questions.mjs";
import {xlsxToCsv} from "./xlsx.mjs";
import {automaticDefinition} from "./column-guide.mjs";
import {loadColumnDictionary} from "./local-column-dictionary.mjs";
import {setupExport} from "./export-files.mjs";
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
let sources=[],current=null,currentReport=null,currentTestReport=null,busy=false;
const resetExport=setupExport($("report-exports"),()=>currentReport);
const resetTestExport=setupExport($("test-exports"),()=>currentTestReport);
function status(el,line="",error=false){el.textContent=line;el.hidden=!line;el.classList.toggle("error",error)}
function options(el,columns,placeholder,value,label=x=>x){
  el.replaceChildren(new Option(placeholder,""),...columns.map(x=>new Option(label(x),x)));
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
let presets=[], questionMode="", localLabels;
const normalizedName=n=>n.replace(/^보조 · /,"").replace(/([a-z])([A-Z])/g,"$1 $2");
const everydayNames={segment:"고객 세그먼트",customer_segment:"고객 세그먼트",customer_type:"고객 유형",deposit_balance:"예금 잔액",exchange_rate:"환율",currency:"통화",currency_pair:"통화쌍",country:"국가",region:"지역",transaction_amount:"거래 금액",balance:"잔액",amount:"금액",branch:"지점"};
function pretty(name){
  if(!name)return "";
  const base=normalizedName(name), canon=base.toLowerCase().replace(/[\s-]+/g,"_");
  if(!/[a-z]/i.test(base))return name;
  const known=everydayNames[canon]||terms[canon]?.split(":")[0];
  const auto=automaticDefinition(base,localLabels);
  const ko=known||(!auto.needsTranslation&&!auto.meaning.includes("확인하기 어려운")&&auto.meaning.length<36?auto.meaning:"");
  return ko?`${name.startsWith("보조 · ")?"보조 · ":""}${ko} (${base})`:name;
}
function questionText({mode,group,value,grade}){
  const g=group?`‘${pretty(group)}’`:"선택한 기준",v=value?`‘${pretty(value)}’`:"선택한 숫자";
  if(mode==="loan")return "과거 채무불이행 기록이 있는 그룹과 없는 그룹의 대출 금리는 어떻게 다를까요?"+(grade?" 같은 대출 등급에서도 비교해요.":"");
  if(mode==="grouped")return `${g}별로 ${v}의 중앙값과 분포는 어떻게 다를까요?`;
  if(mode==="frequency")return `${g}에서 어떤 값이 가장 자주 나오고, 각각 몇 %를 차지할까요?`;
  return `${v}의 중앙값과 범위는 어떻게 될까요?`;
}
const configFromForm=()=>questionMode==="loan"?{mode:"loan",group:$("group").value,rate:$("rate").value,grade:$("grade").value,unit:$("unit").value}:{mode:questionMode,group:questionMode==="summary"?"":$("generic-group").value,value:questionMode==="frequency"?"":$("generic-value").value};
function updateQuestion(){
  const c=configFromForm();
  $("active-question").textContent=questionMode?questionText(c):"이 파일에서 추천할 그룹이나 숫자 컬럼을 찾지 못했어요. 컬럼명과 값을 확인해 주세요.";
  $("analyze").disabled=!questionMode||(questionMode==="loan"?(!c.group||!c.rate||new Set([c.group,c.rate,...(c.grade?[c.grade]:[])]).size!==(c.grade?3:2)):
    questionMode==="grouped"?(!c.group||!c.value||c.group===c.value):questionMode==="frequency"?!c.group:!c.value);
}
function renderPresetList(index=0){
  $("question-preset").replaceChildren(...presets.map((p,i)=>new Option(questionText(p),String(i))));
  if(presets[index])$("question-preset").value=String(index);
}
function showPreset(p,keep){
  questionMode=p?.mode||"";
  $("loan-fields").hidden=questionMode!=="loan";
  $("generic-fields").hidden=!questionMode||questionMode==="loan";
  const profiles=current.profiles;
  if(questionMode==="loan"){
    options($("group"),profiles.filter(x=>x.binary).map(x=>x.name),"과거 기록 컬럼 선택",keep?.group??p.group,pretty);
    options($("rate"),profiles.filter(x=>x.numeric&&!x.mixed).map(x=>x.name),"금리 컬럼 선택",keep?.rate??p.rate,pretty);
    options($("grade"),profiles.filter(x=>x.category).map(x=>x.name),"사용하지 않음",keep?.grade??p.grade,pretty);
  }else if(questionMode){
    $("generic-group-wrap").hidden=questionMode==="summary";
    $("generic-value-wrap").hidden=questionMode==="frequency";
    options($("generic-group"),profiles.filter(x=>x.category).map(x=>x.name),"기준 컬럼 선택",keep?.group??p.group,pretty);
    options($("generic-value"),profiles.filter(x=>x.numeric&&!x.mixed).map(x=>x.name),"숫자 컬럼 선택",keep?.value??p.value,pretty);
  }
  updateQuestion();
}
$("question-preset").addEventListener("change",()=>{invalidateResult();showPreset(presets[Number($("question-preset").value)]);});
function readTable(holder,head,rows){
  const t=node("table"),thead=node("thead"),tbody=node("tbody"),hr=node("tr");
  for(const title of head){const th=node("th",title);th.scope="col";hr.append(th)}
  thead.append(hr);t.append(thead,tbody);
  for(const row of rows){const tr=node("tr");row.forEach(v=>tr.append(node("td",String(v??"—"))));tbody.append(tr)}
  holder.replaceChildren(t);
}
function invalidateResult(){
  runId++;$("results").hidden=true;currentReport=null;resetExport();status($("analysis-status"));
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
function setSources(prefer){
  showFiles();
  const old=prefer||$("single").value;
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
  busyFiles(true);const messages=[];let firstAdded;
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
      firstAdded ||= id;
    }catch(error){messages.push(file.name+": "+error.message)}
  }
  busyFiles(false);
  status($("file-status"),messages.length?messages.join("\n"):"파일을 읽었어요. 검증할 컬럼을 확인해 주세요.",!!messages.length);
  setSources($("mode").value==="single"?firstAdded:undefined);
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
for(const id of ["group","rate","grade","unit","generic-group","generic-value"])$(id).addEventListener("change",()=>{invalidateResult();updateQuestion()});
async function refresh(){
  const own=++seq;

  invalidateResult();current=null;questionMode="";presets=[];localLabels=undefined;
  resetTest(sources.length?"분석할 파일과 컬럼을 확인하는 중이에요.":"먼저 비교할 파일을 불러와 주세요.");
  $("settings").disabled=true;$("dictionary").hidden=true;
  $("loan-fields").hidden=true;$("generic-fields").hidden=true;$("analyze").disabled=true;
  $("question-preset").replaceChildren();
  $("active-question").textContent=sources.length?"분석할 파일과 컬럼을 확인하는 중이에요.":"파일을 먼저 불러와 주세요.";
  const mode=$("mode").value;
  $("single-wrap").hidden=mode!=="single";$("keys").hidden=mode!=="join";
  if(!sources.length){status($("audit-status"));return}
  if(mode==="join"&&(!$("left-key").value||!$("right-key").value)){
    status($("audit-status"),"기준 파일과 보조 파일에서 연결할 컬럼을 하나씩 골라 주세요.");$("active-question").textContent="파일을 연결할 기준을 먼저 선택해 주세요.";resetTest("파일을 연결할 기준을 먼저 선택해 주세요.");return;
  }
  status($("audit-status"),"파일 기준과 행 수 확인 중…");
  try{
    const ids=mode==="single"?[$("single").value||sources[0].id]:sources.map(s=>s.id);
    const t=await call("combine",{mode,ids,leftKey:$("left-key").value,rightKey:$("right-key").value});
    if(own!==seq)return;
    current=t;
    if(t.unmatched!==undefined&&t.matched===0){status($("audit-status"),"일치 행이 0개예요. 기준값이나 날짜 형식을 확인해 주세요.\n"+t.notes.join("\n"),true)}
    else status($("audit-status"),`분석 대상 ${num(t.count)}행 · 완전 중복 ${num(t.inspection.duplicates)}행 · 결측 셀 ${num(t.inspection.blanks)}개\n`+t.notes.join("\n"));
    $("dictionary").hidden=false;
    if(t.matched===0){
      $("active-question").textContent="일치하는 행이 없어 질문을 추천할 수 없어요.";resetTest("파일끼리 일치하는 행이 없어요.");
    }else{
      presets=proposeQuestions(t.profiles);$("unit").value="percent";
      renderPresetList();
      showPreset(presets[0]);
      startTest(t);
      $("settings").disabled=!presets.length;
      if(presets.length||testColumns(t).groups.length)loadColumnDictionary(t.columns.map(n=>normalizedName(n).toLowerCase())).then(dict=>{
        if(current!==t)return;
        localLabels=dict;
        const index=Number($("question-preset").value), keep=configFromForm();
        renderPresetList(index);showPreset(presets[index],keep);
        if(!$("test-fields").disabled)paintTestColumns(t,$("test-group").value,$("test-value").value);
      }).catch(()=>{});
    }
    if($("dictionary").open) paintDictionary();
  }catch(error){if(own===seq){status($("audit-status"),error.message,true);$("active-question").textContent="파일을 분석할 수 없어 질문을 추천하지 못했어요.";resetTest("파일의 데이터를 분석할 수 없어요.");}}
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
  $("loan-result").hidden=false;$("generic-result").hidden=true;$("file-graph").hidden=true;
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
function showFileResults(t,c,result){
  $("loan-result").hidden=true;$("generic-result").hidden=false;$("file-graph").hidden=false;
  const {groups,total,audit}=result;
  const freq=c.mode==="frequency", summary=c.mode==="summary";
  const fixed=x=>x===null||x===undefined?"—":num(x)+(result.unit==="percent"?"%":"");
  const sorted=groups.filter(g=>g.n).sort((a,b)=>freq?b.n-a.n:b.median-a.median);
  const leader=sorted[0], next=sorted[1];
  const share=g=>total?pct(g.n/total*100):"—";
  let finding="비교에 사용할 유효한 값이 없어요.";
  if(leader){
    if(summary)finding=`중앙값은 ${fixed(leader.median)}, 최솟값은 ${fixed(leader.min)}, 최댓값은 ${fixed(leader.max)}예요.`;
    else if(freq)finding=next&&leader.n===next.n?`가장 많이 나온 값이 여러 개예요. 각각 ${num(leader.n)}행(${share(leader)})이에요.`:`‘${leader.label}’이(가) ${num(leader.n)}행(${share(leader)})으로 가장 많이 나왔어요.`;
    else if(!next)finding=`유효한 숫자가 있는 그룹은 ‘${leader.label}’ 하나뿐이라 그룹 간 차이는 비교할 수 없어요.`;
    else if(leader.median===next.median)finding=`중앙값이 가장 높은 그룹이 여러 개예요. 중앙값은 ${fixed(leader.median)}입니다.`;
    else finding=`이 파일에서 중앙값이 가장 높은 그룹은 ‘${leader.label}’(${fixed(leader.median)})이에요.`;
    if(!freq&&groups.some(g=>g.n>0&&g.n<SMALL_SAMPLE))finding+=` 유효한 값이 ${SMALL_SAMPLE}개 미만인 결과는 참고용이에요.`;
  }
  $("result-caption").textContent=`${t.name} · 유효 ${num(total)}행 / ${num(t.count)}행`;
  $("result-message").textContent=finding;
  const fields=freq?["값","행 수","비율"]:["그룹","유효 행","중앙값","평균","가운데 50%","최솟값","최댓값"];
  const display=groups.map(g=>freq?[g.label,num(g.n),share(g)]:[g.label,num(g.n),fixed(g.median),fixed(g.mean),g.n?`${fixed(g.q1)} ~ ${fixed(g.q3)}`:"—",fixed(g.min),fixed(g.max)]);
  fileGraph($("file-graph"),c.mode,result,fixed);
  if(display.length)readTable($("generic-result"),fields,display);
  else $("generic-result").replaceChildren();
  const basis=[...t.notes,`전체 ${num(t.count)}행 중 ${num(total)}행을 사용했어요. 제외된 행: 기준값 없음 ${num(audit.missingGroup)}행, 숫자값 없음 ${num(audit.missingValue)}행, 숫자로 읽을 수 없음 ${num(audit.invalidValue)}행.`,
    `완전 중복 추가 행 ${num(t.inspection.duplicates)}개는 자동으로 지우지 않았어요.`,
    freq?"비율은 기준값이 있는 전체 행을 분모로 계산했어요.": "가운데 50%는 25~75백분위 범위예요. 이 파일 안의 차이를 설명하는 결과이며, 원인이나 모집단 차이를 입증하지 않아요."];
  $("basis").replaceChildren(...basis.map(x=>node("p",x)));
  currentReport={title:"금융 데이터 탐정 · 검증 보고서",datasetName:"금융 데이터 탐정",sections:[
    {heading:"1. 검증 질문",paragraphs:[questionText(c),`작성일: ${localeDate.format(new Date())}`,`분석 파일: ${t.name}`]},
    {heading:"2. 비교 결과",paragraphs:[finding,...display.map(r=>r.map((x,i)=>fields[i]+": "+x).join(" · "))]},
    {heading:"3. 계산 근거와 해석 한계",paragraphs:basis}
  ]};
  $("results").hidden=false;$("result-heading").focus();
}
$("analysis-form").addEventListener("submit",async event=>{
  event.preventDefault();if(!current||$("analyze").disabled)return;
  const t=current,id=++runId;
  const config={...configFromForm(),token:t.token};
  currentReport=null;resetExport();$("results").hidden=true;
  status($("analysis-status"),"선택한 컬럼으로 검증 중이에요.");
  try{const result=await call("analyze",config);if(id===runId&&current===t){status($("analysis-status"));(config.mode==="loan"?showResults:showFileResults)(t,config,result)}}
  catch(error){if(id===runId)status($("analysis-status"),error.message,true)}
});

let testSeq=0, levelSeq=0;
const testIds=["test-group","test-value","test-a","test-b","test-unit"];
function clearTest(){
  testSeq++;currentTestReport=null;resetTestExport();$("test-result").hidden=true;status($("test-status"));$("test-graphs").replaceChildren();
}
function testColumns(t){
  return {groups:t.profiles.filter(x=>x.category&&x.size>=2).map(x=>x.name),values:t.profiles.filter(x=>x.numeric).map(x=>x.name)};
}
function resetTest(text){
  levelSeq++;clearTest();$("test-fields").disabled=true;$("test-submit").disabled=true;
  for(const id of testIds.slice(0,4))options($(id),[],"선택해 주세요");
  $("test-unit").value="auto";$("test-hint").textContent=text;
}
function paintTestColumns(t,g,v){
  const {groups,values}=testColumns(t);
  options($("test-group"),groups,"그룹 컬럼 선택",g,pretty);
  options($("test-value"),values,"숫자 컬럼 선택",v,pretty);
}
function startTest(t){
  const {groups,values}=testColumns(t);
  const loan=presets.find(q=>q.mode==="loan");
  const defaultGroup=groups.includes(loan?.group)?loan.group:groups.find(g=>values.some(v=>v!==g));
  if(!defaultGroup){
    resetTest("두 그룹 이상을 나눌 수 있는 컬럼과 별도의 숫자 컬럼이 필요해요.");
    return;
  }
  const defaultValue=values.includes(loan?.rate)?loan.rate:values.find(v=>v!==defaultGroup&&!t.profiles.find(p=>p.name===v)?.binary)??values.find(v=>v!==defaultGroup);
  paintTestColumns(t,defaultGroup,defaultValue);
  $("test-unit").value=defaultValue===loan?.rate?"percent":"auto";
  $("test-fields").disabled=false;
  $("test-hint").textContent="서로 다른 두 그룹과 숫자 컬럼을 확인한 뒤 결과를 보세요.";
  setTestLevels();
}
function testReady(){
  const [g,v,a,b]=testIds.map(id=>$(id).value);
  $("test-submit").disabled=!current||!g||!v||g===v||!a||!b||a===b;
}
async function setTestLevels(){
  const seq=++levelSeq;
  clearTest();
  const t=current,group=$("test-group").value;
  for(const id of ["test-a","test-b"]){options($(id),[],"그룹 값 선택");$(id).disabled=true;}
  testReady();
  if(!t||!group)return;
  try{
    const levels=await call("test-levels",{group,token:t.token});
    if(seq!==levelSeq||t!==current)return;
    const names=levels.map(([name])=>name);
    const preferredA=names.includes("Y")&&names.includes("N")?"Y":names[0];
    const preferredB=preferredA==="Y"&&names.includes("N")?"N":names[1];
    for(const [id,prefer] of [["test-a",preferredA],["test-b",preferredB]]){
      const labels=new Map(levels);
      options($(id),names,"그룹 값 선택",prefer,name=>`${name} (${num(labels.get(name))}행)`);
      $(id).disabled=names.length<2;
    }
    testReady();
  }catch(e){if(seq===levelSeq)status($("test-status"),e.message,true);}
}
$("test-group").addEventListener("change",setTestLevels);
for(const id of testIds.slice(1))$(id).addEventListener("change",()=>{
  if(id==="test-value")$("test-unit").value=$(id).value===presets.find(q=>q.mode==="loan")?.rate?"percent":"auto";
  clearTest();testReady();
});
const precision=x=>Math.abs(x)>=1e8||(x&&Math.abs(x)<.01)?x.toExponential(3):num(x);
$("test-form").addEventListener("submit",async e=>{
  e.preventDefault();
  if($("test-submit").disabled||!current)return;
  clearTest();
  const run=testSeq,t=current;
  const [group,value,a,b,unit]=testIds.map(id=>$(id).value);
  status($("test-status"),"유효한 값으로 Welch t검정을 계산하는 중이에요.");
  try{
    const loanRate=presets.some(p=>p.mode==="loan"&&p.rate===value);
    const r=await call("welch",{group,value,a,b,unit,loanRate,token:t.token});
    if(run!==testSeq||t!==current)return;
    status($("test-status"));
    const inferred=r.p<.05;
    const fp=r.p===0?"< 1e−300":r.p<.001?r.p.toExponential(2):r.p.toFixed(5);
    const m=x=>precision(x)+(r.unit==="percent"?"%":"");
    const d=x=>precision(x)+(r.unit==="percent"?"%p":"");
    const labels=[`A · ${a}`,`B · ${b}`];
    $("test-finding").textContent=(inferred?"이 자료는 유의수준 5%에서 두 그룹의 평균 차이를 뒷받침해요.":"유의수준 5%에서 두 그룹의 평균이 다르다고 말할 근거가 충분하지 않아요.")+
      (r.groups.some(g=>g.n<10)?" 유효 관측값이 10개 미만인 그룹이 있어 특히 조심해서 해석하세요.":"");
    const stats=[["평균 차이 (A − B)",d(r.difference),`95% 신뢰구간: ${r.interval.map(d).join(" ~ ")}`],
      ["p값 (양측)",fp,`t = ${precision(r.t)} · 자유도 = ${precision(r.df)}`],
      ...r.groups.map((g,i)=>[labels[i],m(g.mean),`유효 ${num(g.n)}행 · 표준편차 ${m(g.sd)}`])];
    $("test-metrics").replaceChildren(...stats.map(([label,val,note])=>{
      const box=node("div",undefined,"metric");box.append(node("span",label),node("strong",val),node("small",note));return box;
    }));
    testGraphs($("test-graphs"),labels,r,m,d);
    const u=r.audit;
    $("test-audit").textContent=`${pretty(group)}으로 그룹을 나누고 ${pretty(value)}의 평균을 비교했어요. 전체 ${num(t.count)}행 중 ${num(r.groups[0].n+r.groups[1].n)}행 사용 · 다른 그룹 ${num(u.other)}행 · 그룹 결측 ${num(u.missingGroup)}행 · 숫자 결측 ${num(u.missingValue)}행 · 숫자 형식·범위 오류 ${num(u.invalidValue)}행 제외. ${loanRate?"대출 예제와 같은 기준으로 0~100% 범위만 사용했어요. ":""}중복행은 자동으로 지우지 않았어요.`;
    currentTestReport={title:"금융 데이터 탐정 · Welch t검정 보고서",datasetName:"금융 데이터 탐정 t검정",sections:[
      {heading:"1. 비교한 데이터",paragraphs:[`작성일: ${localeDate.format(new Date())}`,`분석 파일: ${t.name}`,`비교 질문: ${pretty(group)}의 두 그룹에서 ${pretty(value)} 평균은 다를까?`,`그룹 A: ${a} / 그룹 B: ${b}`]},
      {heading:"2. 검정 결과",paragraphs:[$("test-finding").textContent,...stats.map(([label,val,note])=>`${label}: ${val} · ${note}`)]},
      {heading:"3. 계산에 사용한 행과 주의점",paragraphs:[$("test-audit").textContent,"Welch 양측 t검정 · 유의수준 5%. 두 그룹의 관측값이 서로 독립이어야 합니다. 전후·반복 측정에는 이 검정을 사용하지 않습니다.","p값이 0.05 이상이어도 평균이 같다는 뜻은 아닙니다. 차이만으로 인과관계나 실무상의 중요성을 입증할 수 없습니다."]}
    ]};
    $("test-result").hidden=false;$("test-result-heading").focus();
  }catch(err){if(run===testSeq)status($("test-status"),err.message,true);}
});
