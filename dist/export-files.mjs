import {createReportDocx} from "./report.mjs";
import {createReportPdf} from "./report-pdf.mjs";
const siteHome=new URL("./",import.meta.url);
const winSave=new Map();
export const extensions={word:"docx",pdf:"pdf"};
export const reportName=(report,format)=>{
  const safe=Array.from(String(report.datasetName||"금융 데이터 탐정")).slice(0,80).join("")
    .replace(/[<>:"/\\|?*\u0000-\u001F]/gu,"_").replace(/\.+$/u,"").trim()||"금융 데이터 탐정";
  return `${safe}_보고서.${extensions[format]}`;
};
window.addEventListener("message",e=>{
  if(e.origin!==location.origin||e.data?.type!=="ready-to-save")return;
  const token=e.data.token, task=winSave.get(token);
  if(!task||task.popup!==e.source)return;
  task.popup.postMessage({type:"report-file",token,blob:task.blob,name:task.name},location.origin);
  clearTimeout(task.expiry);winSave.delete(token);
});

export function setupExport(container,getReport){
  const status=container.querySelector("[role=status]");
  const link=container.querySelector("a[data-save]");
  const other=container.querySelector("button[data-save-tab]");
  const home=container.querySelector("a[data-open-site]");
  const controls=[...container.querySelectorAll("button[data-format]")];
  let serial=0, active=null;
  home.href=siteHome.href;
  const set=(s,error=false)=>{status.textContent=s;status.classList.toggle("export-error",error);};
  function reset(){
    serial++;
    if(active)URL.revokeObjectURL(active.url);
    active=null;set("");
    link.removeAttribute("href");link.hidden=true;other.hidden=true;
    home.hidden=window.self===window.top;
    for(const button of controls)button.disabled=false;
  }
  reset();
  for(const button of controls)button.addEventListener("click",async()=>{
    const report=getReport();if(!report)return;
    const format=button.dataset.format, label=format==="word"?"Word":"PDF";
    reset();const seq=serial;
    for(const b of controls)b.disabled=true;
    set(label+" 파일을 만드는 중이에요.");
    try{
      const blob=format==="word"?createReportDocx(report):await createReportPdf(report);
      if(seq!==serial||getReport()!==report)return;
      const name=reportName(report,format);
      const url=URL.createObjectURL(blob);
      active={blob,url,name};link.href=url;link.download=name;link.hidden=false;other.hidden=false;
      link.textContent=label+" 파일 다운로드";
      set(window.self===window.top
        ? label+" 파일이 준비됐어요. 자동으로 저장되지 않으면 아래 다운로드 링크를 눌러 주세요."
        : label+" 파일이 준비됐어요. 미리보기에서 다운로드가 막히면 ‘새 탭에서 파일 저장’을 눌러 주세요.");
      if(window.self===window.top)link.click();
    }catch(err){if(seq===serial)set(err.message||"파일을 만들지 못했어요.",true);}
    finally{if(seq===serial)for(const b of controls)b.disabled=false;}
  });
  other.addEventListener("click",()=>{
    if(!active)return;
    const token=crypto.randomUUID(),url=new URL("save.html",siteHome);
    url.hash=token;
    const popup=window.open(url.href,"_blank");
    if(!popup){home.hidden=false;set("새 탭이 차단됐어요. 브라우저에서 팝업을 허용하거나 ‘사이트 직접 열기’로 다시 시도해 주세요.",true);return;}
    const expiry=setTimeout(()=>winSave.delete(token),25000);
    winSave.set(token,{blob:active.blob,name:active.name,popup,expiry});
  });
  return reset;
}
