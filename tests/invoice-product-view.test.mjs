import test from 'node:test';
import assert from 'node:assert/strict';
import {invoiceProductLines,redundantProductDescription} from '../src/lib/invoice-product-view.ts';

test('product display prefers saved lines, preserves custom descriptions and never changes the invoice',()=>{
 const invoice={kind:'PRODUCT',description:'Product A',total:45,paid:20,productId:'legacy',quantity:9,unitPrice:99,
  productItems:[{productId:'a',name:'Product A',quantity:1,unitPrice:50,total:50}]};
 const before=JSON.stringify(invoice),lines=invoiceProductLines(invoice);
 assert.equal(lines.length,1);assert.equal(lines[0].total,50);
 assert.equal(redundantProductDescription(invoice,lines),true);
 assert.equal(redundantProductDescription({...invoice,description:'Customer note'},lines),false);
 assert.equal(redundantProductDescription({...invoice,kind:'SERVICE'},lines),false);
 assert.equal(JSON.stringify(invoice),before);
});

test('legacy product display uses saved quantity and price, preserves free products and missing data',()=>{
 const legacy={productId:'p',productName:'Product',productSku:'SKU',quantity:2,unitPrice:50,productUnit:'chai',total:90};
 assert.deepEqual(invoiceProductLines(legacy),[{productId:'p',name:'Product',sku:'SKU',quantity:2,unitPrice:50,unit:'chai',total:100}]);
 assert.equal(invoiceProductLines({...legacy,unitPrice:0})[0].total,0);
 assert.equal(invoiceProductLines({...legacy,unitPrice:undefined})[0].total,undefined);
 assert.deepEqual(invoiceProductLines({kind:'PRODUCT'}),[]);
});
