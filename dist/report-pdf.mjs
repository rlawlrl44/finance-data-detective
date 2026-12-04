// A4 PDF with embedded raster pages. Canvas uses the browser's Korean fonts.
// No network resources, print dialog, or PDF viewer are needed to create it.
const A4=[595.28,841.89], W=595, H=842, SCALE=2.35, M=42, BOTTOM=779;
const encoder=new TextEncoder();
const font='"Malgun Gothic","Apple SD Gothic Neo","Noto Sans CJK KR",system-ui,sans-serif';
export function assemblePdf(pages){
  if(!pages.length)throw new Error("보고서에 저장할 페이지가 없어요.");
  const bytes=[], offsets=[0];let size=0;
  function add(data){const part=typeof data==="string"?encoder.encode(data):data;bytes.push(part);size+=part.byteLength;}
  function obj(id,...parts){offsets[id]=size;add(id+" 0 obj\n");for(const p of parts)add(p);add("\nendobj\n");}
  const stream=(dict,data)=>[`<< ${dict} /Length ${data.byteLength} >>\nstream\n`,data,"\nendstream"];
  add("%PDF-1.4\n");add(Uint8Array.of(37,226,227,207,211,10));
  obj(1,"<< /Type /Catalog /Pages 2 0 R >>");
  obj(2,`<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_,i)=>`${3+i*3} 0 R`).join(" ")}] >>`);
  for(const [i,{jpeg,width,height}] of pages.entries()){
    const id=3+i*3;
    obj(id,`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${A4.join(" ")}] /Resources << /XObject << /I ${id+1} 0 R >> >> /Contents ${id+2} 0 R >>`);
    obj(id+1,...stream(`/Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode`,jpeg));
    obj(id+2,...stream("",encoder.encode(`q ${A4[0]} 0 0 ${A4[1]} 0 0 cm /I Do Q`)));
  }
  const xref=size;
  add(`xref\n0 ${offsets.length}\n0000000000 65535 f \n`);
  for(const o of offsets.slice(1))add(String(o).padStart(10,"0")+" 00000 n \n");
  add(`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(bytes,{type:"application/pdf"});
}
function wrap(ctx,text,width){
  // Break long unspaced values too; do not split surrogate pairs.
  const out=[];
  for(const para of String(text??"").split(/\r?\n/u)){
    let line="";
    for(const word of para.trim().split(/\s+/u)){
      const candidate=line?line+" "+word:word;
      if(ctx.measureText(candidate).width<=width){line=candidate;continue;}
      if(line)out.push(line);
      line="";
      for(const ch of word){
        if(line&&ctx.measureText(line+ch).width>width){out.push(line);line="";}
        line+=ch;
      }
    }
    out.push(line);
  }
  return out;
}
export async function createReportPdf(report){
  const canvas=document.createElement("canvas");
  const width=canvas.width=Math.round(W*SCALE),height=canvas.height=Math.round(H*SCALE);
  const ctx=canvas.getContext("2d",{alpha:false});
  if(!ctx)throw new Error("이 브라우저에서 PDF를 만들 수 없어요. 다른 브라우저에서 다시 시도해 주세요.");
  await document.fonts?.ready;
  ctx.setTransform(width/W,0,0,height/H,0,0);ctx.textBaseline="top";
  let y=0;const pages=[];
  const begin=()=>{
    ctx.fillStyle="#fff";ctx.fillRect(0,0,W,H);
    ctx.fillStyle="#163e36";ctx.fillRect(0,0,W,7);
    ctx.font=`700 10px ${font}`;ctx.fillText("금융 데이터 탐정   /   분석 보고서",M,24);
    y=55;
  };
  async function finish(){
    ctx.fillStyle="#dbe2d9";ctx.fillRect(M,797,W-2*M,1);
    ctx.fillStyle="#4c615b";ctx.font=`10px ${font}`;ctx.textAlign="right";
    ctx.fillText(String(pages.length+1),W-M,806);ctx.textAlign="left";
    const blob=await new Promise(resolve=>canvas.toBlob(resolve,"image/jpeg",.94));
    if(!blob)throw new Error("PDF 페이지를 저장하지 못했어요.");
    pages.push({jpeg:new Uint8Array(await blob.arrayBuffer()),width,height});
  }
  async function write(text,{size=12,bold=false,step=19,color="#172d2c",space=6}={}){
    const setFont=()=>{ctx.font=`${bold?"700":"400"} ${size}px ${font}`;ctx.fillStyle=color;};
    setFont();
    for(const line of wrap(ctx,text,W-2*M-1)){
      if(y+step>BOTTOM){await finish();begin();setFont();}
      ctx.fillText(line,M,y);y+=step;
    }
    y+=space;
  }
  begin();
  await write(report.title,{size:23,bold:true,step:32,space:14,color:"#163e36"});
  for(const section of report.sections){
    if(y+50>BOTTOM){await finish();begin();}
    y+=5;
    await write(section.heading,{size:15,bold:true,step:23,color:"#163e36"});
    for(const para of section.paragraphs)await write(para);
  }
  await finish();
  return assemblePdf(pages);
}
