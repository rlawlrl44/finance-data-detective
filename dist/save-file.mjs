const status=document.querySelector("#save-status"), link=document.querySelector("#save-link");
const token=location.hash.slice(1), source=window.opener;
function showFailure(){status.textContent="이 탭에 파일을 가져오지 못했어요. 아래 링크로 사이트를 직접 열고 분석한 뒤 다시 저장해 주세요.";}
if(!source||!token){showFailure();}
else{
  // The fragment contains only a one-time ID, never any report information.
  const ask=()=>source.postMessage({type:"ready-to-save",token},location.origin);
  let interval,timeout;
  window.addEventListener("message",function receive(e){
    if(e.origin!==location.origin||e.source!==source||e.data?.type!=="report-file"||e.data.token!==token||!(e.data.blob instanceof Blob))return;
    clearInterval(interval);clearTimeout(timeout);window.removeEventListener("message",receive);
    const href=URL.createObjectURL(e.data.blob);
    link.href=href;link.download=e.data.name;link.hidden=false;
    status.textContent=e.data.name+" 파일이 준비됐어요. 아래 버튼을 눌러 저장해 주세요.";
    link.focus();window.opener=null;
    window.addEventListener("pagehide",()=>URL.revokeObjectURL(href),{once:true});
  });
  interval=setInterval(ask,600);
  timeout=setTimeout(()=>{clearInterval(interval);showFailure();},10000);
  ask();
}
