const el=(tag,value,cls)=>{
  const node=document.createElement(tag);
  if(value!==undefined)node.textContent=value;
  if(cls)node.className=cls;
  return node;
};
function spanAt(cls,left,right=left){
  const mark=el("span",undefined,cls);
  mark.style.left=left+"%";
  if(right!==left)mark.style.width=(right-left)+"%";
  return mark;
}
function graph(host,rows,{title,caption,format,zero=false}){
  host.replaceChildren();
  if(!rows.length)return;
  let low=Infinity,high=-Infinity;
  for(const r of rows){low=Math.min(low,r.min,r.center);high=Math.max(high,r.max,r.center);}
  if(zero){low=Math.min(0,low);high=Math.max(0,high);}
  const scaler=Math.max(Math.abs(low),Math.abs(high))||1;
  let l=low/scaler,h=high/scaler;
  const pad=(h-l||Math.abs(h)||1)*.075; l-=pad;h+=pad;
  l=Math.max(l,-Number.MAX_VALUE/scaler);h=Math.min(h,Number.MAX_VALUE/scaler);
  const pos=x=>Math.min(100,Math.max(0,100*(x/scaler-l)/(h-l)));
  const fig=el("figure",undefined,"stat-chart");
  fig.append(el("h4",title),el("figcaption",caption));
  const list=el("ul",undefined,"stat-chart-rows");
  for(const r of rows){
    const row=el("li",undefined,"stat-chart-row"), label=el("span",r.label,"stat-chart-label");
    const track=el("div",undefined,"stat-chart-track");
    track.setAttribute("aria-hidden","true");
    if(zero)track.append(spanAt("stat-zero",pos(0)));
    if(r.min!==r.max)track.append(spanAt("stat-line",pos(r.min),pos(r.max)));
    if(Number.isFinite(r.q1)&&Number.isFinite(r.q3)){
      const box=spanAt("stat-box",pos(r.q1),pos(r.q3));box.style.width=Math.max(.5,pos(r.q3)-pos(r.q1))+"%";track.append(box);
    }
    track.append(spanAt("stat-dot",pos(r.center)));
    row.append(label,track,el("small",r.detail));
    list.append(row);
  }
  const axis=el("div",undefined,"stat-axis");
  for(const x of [l,(l+h)/2,h])axis.append(el("span",format(x*scaler)));
  axis.setAttribute("aria-hidden","true");
  fig.append(list,axis);host.append(fig);
}
export function testGraphs(host,labels,r,fmt,diffFmt){
  host.replaceChildren();
  const means=el("div"),difference=el("div");
  graph(means,r.groups.map((g,i)=>({label:labels[i],center:g.mean,min:g.interval[0],max:g.interval[1],detail:`평균 ${fmt(g.mean)} · 95% 신뢰구간 ${g.interval.map(fmt).join(" ~ ")} · ${g.n}행`})),{
    title:"그룹별 평균과 95% 신뢰구간",caption:"점은 평균, 가로선은 각 그룹의 평균 신뢰구간이에요.",format:fmt
  });
  graph(difference,[{label:"평균 차이 (A − B)",center:r.difference,min:r.interval[0],max:r.interval[1],detail:`차이 ${diffFmt(r.difference)} · 95% 신뢰구간 ${r.interval.map(diffFmt).join(" ~ ")}`}],{
    title:"평균 차이와 0 기준선",caption:"점은 A − B 평균 차이, 가로선은 차이의 95% 신뢰구간, 점선은 차이 없음(0)이에요.",format:diffFmt,zero:true
  });
  host.append(means,difference);
}
export function fileGraph(host,mode,result,fmt){
  const valid=result.groups.filter(g=>g.n),shown=valid.slice(0,10);
  const limit=valid.length>10?" 최대 10개 그룹만 그리며, 모든 그룹은 아래 표에서 볼 수 있어요.":"";
  if(mode==="frequency"){
    const share=n=>n/result.total*100;
    graph(host,shown.map(g=>({label:g.label,min:0,max:share(g.n),center:share(g.n),detail:`${g.n}행 · ${fmt(share(g.n))}%`})),{
      title:"값별 비율",caption:"기준값이 있는 전체 행 중 각 값이 차지하는 비율이에요."+limit,format:x=>fmt(Math.max(0,x))+"%",zero:true
    });
  }else{
    graph(host,shown.map(g=>({label:g.label,min:g.min,max:g.max,q1:g.q1,q3:g.q3,center:g.median,detail:`중앙값 ${fmt(g.median)} · 가운데 50% ${fmt(g.q1)} ~ ${fmt(g.q3)}`})),{
      title:"숫자 분포 비교",caption:"점은 중앙값, 상자는 가운데 50%, 가로선은 최솟값부터 최댓값까지예요."+limit,format:fmt
    });
  }
}
