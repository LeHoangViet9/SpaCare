import test from 'node:test';
import assert from 'node:assert/strict';
import {productCommissionShares} from '../src/lib/product-commission-rules.ts';
import {performerList,orderedPerformerIds} from '../src/lib/invoice-people.ts';

test('product sellers share the single rounded pool by exact received-value weights with deterministic remainder',()=>{
 const a='a'.repeat(24), b='b'.repeat(24);
 const line=(seller,total)=>({productId:seller,name:seller,productSellerId:seller,productSellerName:seller,quantity:1,unitPrice:total,total});
 const invoice={total:38,paid:38,productItems:[line(b,19),line(a,19)]};
 const result=productCommissionShares(invoice);
 assert.equal(result.target,1,'rounding each seller independently would incorrectly discard this VND');
 assert.deepEqual(result.shares.map(s=>[s.staffId,s.target]),[[a,1],[b,0]]);
 assert.deepEqual(productCommissionShares({...invoice,productItems:[...invoice.productItems].reverse()}).shares,result.shares);
 for(let paid=0;paid<=300;paid++){
   const bill={total:300,paid,productItems:[line(a,100),line(b,100),line(a,100)]};
   const computed=productCommissionShares(bill);
   assert.equal(computed.shares.reduce((n,s)=>n+s.target,0),Math.floor(paid/20));
   assert.equal(computed.shares.reduce((n,s)=>n+s.received,0),paid);
   assert.equal(computed.shares[0].products.length,2);
 }
});

test('performer order defines the single primary and rejects duplicates or conflicting primary',()=>{
 const a='a'.repeat(24),b='b'.repeat(24);
 assert.deepEqual(orderedPerformerIds({performerId:b,performerIds:[b,a]}),[b,a]);
 assert.deepEqual(orderedPerformerIds({performerId:a}),[a]);
 assert.throws(()=>orderedPerformerIds({performerId:a,performerIds:[b,a]}));
 assert.equal(performerList.safeParse([a,a.toUpperCase()]).success,false);
});
