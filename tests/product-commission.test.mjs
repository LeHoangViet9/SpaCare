import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {productCommissionTarget} from '../src/lib/product-commission-rules.ts';
import {tsImport} from 'tsx/esm/api';
const {commissionTotals}=await tsImport('../src/lib/payroll-rules.ts',import.meta.url);
import {salaryOverviewRows} from '../src/lib/salary-overview.ts';

test('product allocation uses cumulative net receipts, discounts and exact VND arithmetic',()=>{
  const base={total:800,productItems:[{productId:'p',name:'P',total:400}],serviceItems:[{lineId:'s',total:600}]};
  let accrued=0,deltaSum=0;
  for(const paid of [1,19,20,49,50,199,400,800]){
    const {target,received}=productCommissionTarget({...base,paid});
    deltaSum+=target-accrued;accrued=target;
    assert.equal(received,Math.floor(paid*400/1000));
    assert.equal(target,Math.floor(paid*400/1000/20));
  }
  assert.equal(deltaSum,16); // 320 received on products after discount.
  assert.equal(productCommissionTarget({...base,paid:800,refunded:300}).target,10);
  assert.equal(productCommissionTarget({...base,paid:500,refunded:300,financialRevision:1}).target,10);
  assert.equal(productCommissionTarget({...base,paid:0}).target,0);
  assert.equal(productCommissionTarget({total:0,paid:0,productItems:[{total:0}]}).target,0);
  const large=999999999999;
  assert.equal(productCommissionTarget({total:large,paid:large-1,productItems:[{total:large}]}).target,Math.floor((large-1)/20));
  assert.throws(()=>productCommissionTarget({...base,paid:801}));
});

test('mixed package product receipts have disjoint commission bases',()=>{
  const result=productCommissionTarget({total:1000,paid:1000,productItems:[{total:400}],packageItems:[{total:500}],serviceItems:[{total:100}]});
  assert.equal(result.received,400);assert.equal(result.target,20);assert.equal(result.packageReceived,500);
});

test('product sales contribute to sales totals, salary drafts and recalculation',()=>{
  assert.deepEqual(commissionTotals([{category:'SERVICE',amount:100},{category:'PACKAGE_SALE',amount:20},{category:'PRODUCT_SALE',amount:30},{category:'PRODUCT_SALE',amount:-5}]),{serviceCommissionTotal:100,saleCommissionTotal:45,commissionTotal:145});
  const pending=[{_id:{staffId:'s',category:'PRODUCT_SALE'},amount:25,ids:['p']}];
  const rows=salaryOverviewRows([{_id:'s'}],[],pending,[],[],'2026-11');
  assert.equal(rows[0].saleCommissionTotal,25);
  assert.equal(salaryOverviewRows([{_id:'s'}],[{staffId:'s',status:'DRAFT',saleCommissionTotal:0}],pending,[],[],'2026-11')[0].needsRecalculation,true);
});

test('product sale actions, reversals, adjustments, payroll locks and rollback (model doubles)',()=>{
  execFileSync(process.execPath,['--import','tsx','--experimental-test-module-mocks',fileURLToPath(new URL('./product-commission-fixture.ts',import.meta.url))],{env:{...process.env,MONGODB_URI:'',SPACARE_ENV:'',VERCEL:'',VERCEL_ENV:''},stdio:'pipe',timeout:30000});
});
