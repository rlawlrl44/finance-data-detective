import { missing } from "./analysis.mjs";
import { measurement } from "./questions.mjs";

// Student t: the two-tailed probability is I_x(df/2, 1/2), x = df/(df+t²).
const lanczos=[676.5203681218851,-1259.1392167224028,771.3234287776531,-176.6150291621406,12.507343278686905,-0.13857109526572012,9.984369578019572e-6,1.5056327351493116e-7];
function logGamma(z){
  if(z<.5)return Math.log(Math.PI)-Math.log(Math.sin(Math.PI*z))-logGamma(1-z);
  z--;let a=.9999999999998099;
  for(let i=0;i<lanczos.length;i++)a+=lanczos[i]/(z+i+1);
  const t=z+7.5;
  return .9189385332046727+(z+.5)*Math.log(t)-t+Math.log(a);
}
function betaFraction(a,b,x){
  const tiny=1e-300,nz=n=>Math.abs(n)<tiny?(n<0?-tiny:tiny):n;
  let c=1,d=1/nz(1-(a+b)*x/(a+1)),h=d;
  for(let m=1;m<=1000;m++){
    let k=2*m,p=m*(b-m)*x/((a+k-1)*(a+k));
    d=1/nz(1+p*d);c=nz(1+p/c);h*=d*c;
    p=-(a+m)*(a+b+m)*x/((a+k)*(a+k+1));
    d=1/nz(1+p*d);c=nz(1+p/c);
    const delta=d*c;h*=delta;
    if(Math.abs(delta-1)<2e-13)break;
  }
  return h;
}
function regularizedBeta(x,a,b){
  if(x<=0)return 0;if(x>=1)return 1;
  const base=Math.exp(logGamma(a+b)-logGamma(a)-logGamma(b)+a*Math.log(x)+b*Math.log1p(-x));
  return Math.min(1,Math.max(0,x<(a+1)/(a+b+2)?base*betaFraction(a,b,x)/a:1-base*betaFraction(b,a,1-x)/b));
}
export function twoTails(t,df){
  if(t===0)return 1;
  return regularizedBeta(df/(df+t*t),df/2,.5);
}
function critical95(df){
  let lo=0,hi=16;
  for(let i=0;i<50;i++){
    const mid=(lo+hi)/2;
    if(twoTails(mid,df)>.05)lo=mid;else hi=mid;
  }
  return (lo+hi)/2;
}
function meanAndVariance(values,scale){
  let n=0,mean=0,m2=0;
  for(const x of values){const v=x/scale;const d=v-mean;mean+=d/++n;m2+=d*(v-mean);}
  return {n,mean,var:Math.max(0,m2/(n-1))};
}
export function welch(a,b){
  if(Math.min(a.length,b.length)<2)throw new Error("두 그룹에 유효한 숫자가 각각 2개 이상 있어야 t검정을 할 수 있어요.");
  let scale=0;
  for(const v of [a,b])for(const x of v)scale=Math.max(scale,Math.abs(x));
  const [A,B]=[meanAndVariance(a,scale||1),meanAndVariance(b,scale||1)];
  const ea=A.var/A.n,eb=B.var/B.n,se=Math.sqrt(ea+eb);
  if(!se)throw new Error("두 그룹 모두 값의 변동이 없어 t검정을 계산할 수 없어요.");
  const df=1/((ea/(ea+eb))**2/(A.n-1)+(eb/(ea+eb))**2/(B.n-1));
  const delta=A.mean-B.mean,t=delta/se,p=twoTails(t,df);
  const raw=x=>x*scale;
  const ci=(m,s,n)=>{const d=critical95(n)*s;return [raw(m-d),raw(m+d)];};
  const groups=[A,B].map(g=>({n:g.n,mean:raw(g.mean),sd:raw(Math.sqrt(g.var)),interval:ci(g.mean,Math.sqrt(g.var/g.n),g.n-1)}));
  const out={groups,difference:raw(delta),interval:ci(delta,se,df),t,df,p};
  if(![out.difference,...out.interval,t,df,p,...groups.flatMap(g=>[g.mean,g.sd,...g.interval])].every(Number.isFinite))
    throw new Error("값의 범위가 너무 커서 계산할 수 없어요. 단위를 바꿔 다시 시도해 주세요.");
  return out;
}
const clean=v=>String(v??"").trim();
export function groupLevels(table,column){
  const gi=table.columns.indexOf(column);if(gi<0)throw new Error("그룹 컬럼을 골라 주세요.");
  const counts=new Map();
  for(const row of table.rows){
    const value=clean(row[gi]);if(missing(value))continue;
    if(!counts.has(value)&&counts.size>=50)throw new Error("그룹이 50개를 넘어요. 값의 종류가 적은 컬럼을 골라 주세요.");
    counts.set(value,(counts.get(value)||0)+1);
  }
  return [...counts].sort(([a,n],[b,m])=>m-n||a.localeCompare(b,"ko"));
}
export function runWelch(table,{group,value,a,b,unit="auto",loanRate=false}){
  const gi=table.columns.indexOf(group),vi=table.columns.indexOf(value);
  if(gi<0||vi<0||gi===vi||a===b||!a||!b)throw new Error("서로 다른 두 그룹과 숫자 컬럼을 골라 주세요.");
  if(!["auto","percent","fraction"].includes(unit))throw new Error("숫자 표기를 다시 골라 주세요.");
  const A=[],B=[],audit={other:0,missingGroup:0,missingValue:0,invalidValue:0};let style;
  for(const row of table.rows){
    const key=clean(row[gi]);const bucket=key===a?A:key===b?B:null;
    if(missing(key)){audit.missingGroup++;continue;}
    if(!bucket){audit.other++;continue;}
    if(missing(row[vi])){audit.missingValue++;continue;}
    const val=measurement(row[vi]);
    if(!val){audit.invalidValue++;continue;}
    if(unit==="auto"&&style&&style!==val.unit)throw new Error("일반 숫자와 %가 섞여 있어요. 비율 데이터라면 ‘숫자 표기’를 직접 골라 주세요.");
    style=val.unit;
    const x=unit==="fraction"&&val.unit!=="percent"?val.value*100:val.value;
    if(!Number.isFinite(x)||(loanRate&&(x<0||x>100))){audit.invalidValue++;continue;}
    bucket.push(x);
  }
  return {...welch(A,B),audit,unit:unit==="auto"?style:"percent"};
}
