import test from 'node:test';
import assert from 'node:assert/strict';
import {tsImport} from 'tsx/esm/api';
const {mapClosedCommissionSnapshotMembership, classifyCommissionSnapshotMembership}=await tsImport('../src/lib/commission-settlement.ts',import.meta.url);

const staffId='a'.repeat(24), payrollId='b'.repeat(24), ledgerId='c'.repeat(24);
const ledger={_id:ledgerId,staffId,earnedAt:new Date('2026-12-15T05:00:00.000Z'),payrollId};
const closed=(id=payrollId, fields={})=>({_id:id,status:'PAID',staffId,month:'2026-12',invoiceLineCommissionIds:[ledgerId],...fields});
const candidates=(rows=[ledger])=>({commission:[],invoiceLineCommission:rows,saleCommission:[],sharedSaleCommission:[]});
const resolution=(snapshots, row=ledger, linked=closed())=>{
  const rows=candidates([row]);
  return classifyCommissionSnapshotMembership('invoiceLineCommission',row,mapClosedCommissionSnapshotMembership(snapshots,rows),linked);
};

test('one matching closed snapshot settles a ledger only when payroll link, employee, and month all match',()=>{
  assert.equal(resolution([closed()]),'SETTLED');
});

test('legacy invoice-line snapshot in commissionIds is accepted with its exact payroll link',()=>{
  const legacy=closed(payrollId,{invoiceLineCommissionIds:undefined,commissionIds:[ledgerId]});
  assert.equal(resolution([legacy],ledger,legacy),'SETTLED');
});

test('duplicate membership across closed snapshots fails closed',()=>{
  assert.throws(()=>resolution([closed(payrollId),closed('d'.repeat(24))]),error=>error.status===409);
});

test('snapshot payrollId mismatch fails closed',()=>{
  const snapshot=closed(payrollId);
  assert.throws(()=>resolution([snapshot],ledger,closed('d'.repeat(24))),error=>error.status===409);
});

test('a linked payroll without the ledger membership fails closed',()=>{
  const linked=closed(payrollId,{invoiceLineCommissionIds:[]});
  assert.throws(()=>resolution([],ledger,linked),error=>error.status===409);
});

test('snapshot membership without ledger payroll link fails closed',()=>{
  assert.throws(()=>resolution([closed()],{...ledger,payrollId:undefined},null),error=>error.status===409);
});

test('employee or payroll month mismatch fails closed',()=>{
  assert.throws(()=>resolution([closed()],ledger,closed(payrollId,{staffId:'e'.repeat(24)})),error=>error.status===409);
  assert.throws(()=>resolution([closed()],ledger,closed(payrollId,{month:'2027-01'})),error=>error.status===409);
});

test('mixed snapshot and open ledgers classify independently',()=>{
  const open={_id:'f'.repeat(24),staffId,earnedAt:ledger.earnedAt};
  const rows=candidates([ledger,open]);
  const membership=mapClosedCommissionSnapshotMembership([closed()],rows);
  assert.equal(classifyCommissionSnapshotMembership('invoiceLineCommission',ledger,membership,closed()),'SETTLED');
  assert.equal(classifyCommissionSnapshotMembership('invoiceLineCommission',open,membership,undefined),'OPEN');
});

test('unassigned ledger included in a mutable DRAFT remains open until approval',()=>{
  const unassigned={...ledger,payrollId:undefined};
  const draft=closed(payrollId,{status:'DRAFT'});
  const membership=mapClosedCommissionSnapshotMembership([draft],candidates([unassigned]));
  assert.equal(classifyCommissionSnapshotMembership('invoiceLineCommission',unassigned,membership,undefined),'OPEN');
});

test('ledger linked to its matching DRAFT membership is open, not settled',()=>{
  const draft=closed(payrollId,{status:'DRAFT'});
  const membership=mapClosedCommissionSnapshotMembership([],candidates());
  assert.equal(classifyCommissionSnapshotMembership('invoiceLineCommission',ledger,membership,draft),'OPEN');
});

test('DRAFT link without its ledger membership fails closed',()=>{
  const draft=closed(payrollId,{status:'DRAFT',invoiceLineCommissionIds:[]});
  const membership=mapClosedCommissionSnapshotMembership([],candidates());
  assert.throws(()=>classifyCommissionSnapshotMembership('invoiceLineCommission',ledger,membership,draft),error=>error.status===409);
});

test('DRAFT-linked ledger also present in a closed snapshot fails closed',()=>{
  const draft=closed(payrollId,{status:'DRAFT'});
  const membership=mapClosedCommissionSnapshotMembership([closed()],candidates());
  assert.throws(()=>classifyCommissionSnapshotMembership('invoiceLineCommission',ledger,membership,draft),error=>error.status===409);
});
