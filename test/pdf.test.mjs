import test from "node:test";
import assert from "node:assert/strict";
import {assemblePdf} from "../dist/report-pdf.mjs";
test("A4 pages are embedded and xref byte offsets point to each object",async()=>{
  const jpg=Uint8Array.of(255,216,255,217);
  const file=assemblePdf(Array.from({length:3},()=>({jpeg:jpg,width:100,height:200})));
  assert.equal(file.type,"application/pdf");
  const bytes=Buffer.from(await file.arrayBuffer());
  const latin=bytes.toString("latin1");
  assert.match(latin,/^%PDF-1\.4/);
  assert.match(latin,/\/Pages \/Count 3/);
  const xref=Number(latin.match(/startxref\n(\d+)/)[1]);
  assert.equal(bytes.subarray(xref,xref+4).toString(),"xref");
  const lines=latin.slice(xref).split("\n").slice(3,14);
  assert.equal(lines.length,11);
  lines.forEach((line,i)=>{
    const pos=Number(line.slice(0,10));
    assert.ok(latin.slice(pos).startsWith(`${i+1} 0 obj`));
  });
});
