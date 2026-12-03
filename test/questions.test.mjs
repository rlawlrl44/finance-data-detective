import test from 'node:test';
import assert from 'node:assert/strict';
import {compareFile,profileColumns,proposeQuestions} from '../dist/questions.mjs';
const loans={columns:['cb_person_default_on_file','loan_int_rate','loan_grade'],rows:[['Y','8','A'],['N','6','B'],['Y','9','A'],['N','7','B']]};
const deposits={columns:['segment','deposit_balance','account_id'],rows:[['개인','1000','0001'],['법인','3500','0002'],['개인','2000','0003'],['법인','4500','0004']]};
test('different files supply different questions and numeric IDs are ignored',()=>{
  assert.equal(proposeQuestions(profileColumns(loans))[0].mode,'loan');
  const p=profileColumns(deposits);
  assert.deepEqual(proposeQuestions(p)[0],{mode:'grouped',group:'segment',value:'deposit_balance'});
  assert.equal(p[2].numeric,false);
  assert.ok(!proposeQuestions(p).some(q=>q.mode==='loan'));
  assert.ok(!proposeQuestions(profileColumns({...loans,columns:['loan_status','loan_int_rate','loan_grade']})).some(q=>q.mode==='loan'));
});
test('grouped comparison supports arbitrary numeric units, negatives and exclusions',()=>{
  const result=compareFile({...deposits,rows:[...deposits.rows,['법인','','5'],['개인','-200','6'],['개인','bad','7'],['','2','8']]},{mode:'grouped',group:'segment',value:'deposit_balance'});
  assert.equal(result.total,5);
  assert.equal(result.groups.find(g=>g.label==='개인').median,1000);
  assert.equal(result.groups.find(g=>g.label==='법인').median,4000);
  assert.deepEqual(result.audit,{missingGroup:1,missingValue:1,invalidValue:1});
});
test('only valid suggestions on category-only or number-only input',()=>{
  assert.equal(proposeQuestions(profileColumns({columns:['segment'],rows:[['개인'],['기업'],['기업']]}))[0].mode,'frequency');
  assert.equal(proposeQuestions(profileColumns({columns:['exchange_rate'],rows:[['1300'],['1340']]}))[0].mode,'summary');
  const range=compareFile({columns:['exchange_rate'],rows:[['1300'],['1340']]},{mode:'summary',value:'exchange_rate'});
  assert.equal(range.groups[0].median,1320);
});
test('rank counts and do not combine incompatible numeric units',()=>{
  assert.equal(compareFile(deposits,{mode:'frequency',group:'segment'}).groups[0].n,2);
  assert.throws(()=>compareFile({columns:['rate'],rows:[['13%'],['.14']]},{mode:'summary',value:'rate'}),/섞여/);
});
