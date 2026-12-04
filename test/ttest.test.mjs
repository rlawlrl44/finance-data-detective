import test from "node:test";
import assert from "node:assert/strict";
import {welch,runWelch,groupLevels,twoTails} from "../dist/ttest.mjs";
const near=(got,want,tol=1e-10)=>assert.ok(Math.abs(got-want)<tol,`${got} not near ${want}`);
test("unequal n and variance: agrees with SciPy equal_var=false",()=>{
  const r=welch([11,12,13,14,15],[8,9,10,11,12,13,14]);
  near(r.t,1.8516401995451028);near(r.p,.09389377010090486);near(r.df,9.966101694915256);
  near(r.difference,2);near(r.interval[0],-.40777507606369623);near(r.interval[1],4.407775076063697);
  assert.deepEqual(r.groups.map(g=>g.n),[5,7]);
});
test("equal means, one constant group, and tiny tails",()=>{
  assert.equal(welch([1,2,3],[3,2,1]).p,1);
  near(welch([5,5,5],[1,2,3]).p,.03509871864598465);
  near(twoTails(12,1),2*Math.atan(1/12)/Math.PI);
  assert.ok(twoTails(40,500)<1e-100);
  assert.throws(()=>welch([1],[2,3]),/2개/);
  assert.throws(()=>welch([1,1],[2,2]),/변동/);
});
test("groups and units respect selected values; show every exclusion reason",()=>{
  const data={columns:["segment","rate"],rows:[["A",".1"],["A",".3"],["B","19%"],["B","17%"],["B",""],["A","x"],["C","0"],["","0"]]};
  const config={group:"segment",value:"rate",a:"A",b:"B"};
  assert.deepEqual(groupLevels(data,"segment"),[["A",3],["B",3],["C",1]]);
  assert.throws(()=>runWelch(data,config),/섞여/);
  const r=runWelch(data,{...config,unit:"fraction"});
  near(r.difference,2);assert.equal(r.unit,"percent");
  assert.deepEqual(r.audit,{missingGroup:1,other:1,missingValue:1,invalidValue:1});
  assert.throws(()=>runWelch(data,{...config,b:"A"}),/서로 다른/);
});
test("loan case applies the same valid rate range as descriptive comparison",()=>{
  const data={columns:["flag","rate"],rows:[["Y","11"],["Y","15"],["N","10"],["N","8"],["N","-2"],["Y","110"]]};
  const r=runWelch(data,{group:"flag",value:"rate",a:"Y",b:"N",loanRate:true,unit:"percent"});
  assert.equal(r.audit.invalidValue,2);
  near(r.difference,4);
});
