import test from 'node:test';
import assert from 'node:assert/strict';
import {tsImport} from 'tsx/esm/api';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const {readXlsx,xlsxTemplate,XLSX_LIMITS}=await tsImport('../src/lib/platform-xlsx.ts',import.meta.url);
const {zipFixture,workbookFiles}=await tsImport('./platform-xlsx-fixture.ts',import.meta.url);
const {importOptions,mapImportRows,classifyImportRows,importCounts}=await tsImport('../src/lib/platform-import-rules.ts',import.meta.url);

test('portable XLSX reads multiple sheets, shared/inline Unicode values and preserves leading-zero phones',()=>{
 for(const compressed of [false,true]){
  const sheets=readXlsx(zipFixture(workbookFiles(),compressed));assert.deepEqual(sheets.map(s=>s.name),['Khách hàng','Dịch vụ']);
  assert.equal(sheets[0].rows[0].cells.A,'Nguyễn & An');assert.equal(sheets[1].rows[0].cells.A,'Massage');
 }
 const result=readXlsx(xlsxTemplate(['Họ và tên','Số điện thoại'],[['Khách thật','0900000011']]));
 assert.equal(result[0].rows[0].cells.B,'0900000011');assert.equal(readXlsx(xlsxTemplate(['Họ và tên']))[0].rows.length,0);
});
test('XLSX rejects formulas, macro/external links, DTD, traversal, corrupt/oversized archives and excessive rows',()=>{
 const patches=[
  {'xl/worksheets/sheet2.xml':'<worksheet><sheetData><row r="1"><c r="A1"><f>1+1</f><v>2</v></c></row></sheetData></worksheet>'},
  {'xl/vbaProject.bin':'macro'}, {'../escape.xml':'<x/>'},
  {'xl/_rels/workbook.xml.rels':'<Relationships><Relationship Id="a" Type="spreadsheet/worksheet" Target="https://private.example" TargetMode="External"/></Relationships>'},
  {'xl/workbook.xml':'<!DOCTYPE x [<!ENTITY x SYSTEM "file:///secret">]><workbook>&x;</workbook>'},
  {'xl/workbook.xml':'<workbook><sheets></workbook>'},
 ];
 for(const patch of patches)assert.throws(()=>readXlsx(zipFixture({...workbookFiles(),...patch},true)));
 const corrupt=zipFixture(workbookFiles());corrupt[50]^=255;assert.throws(()=>readXlsx(corrupt));
 assert.throws(()=>readXlsx(Buffer.alloc(XLSX_LIMITS.bytes+1)));
 assert.throws(()=>readXlsx(xlsxTemplate(['Tên'],Array.from({length:1001},()=>['Khách']))));
 assert.throws(()=>readXlsx(zipFixture({...workbookFiles(),'xl/big.xml':'x'.repeat(XLSX_LIMITS.entry+1)},true)));
});
test('mapping validates actual schemas, never imports credentials/tenant fields and defaults duplicate policy to skip',()=>{
 const options=importOptions.parse({kind:'CUSTOMERS',sheet:'Khách hàng',mapping:{name:'A',phone:'B'}});
 assert.equal(options.policy,'SKIP');
 const mapped=mapImportRows([{row:2,cells:{A:'Không có số',B:'   ',C:'password-must-not-persist'}},{row:3,cells:{A:'Có số',B:'+84 900 000 011'}},{row:4,cells:{A:'Sai số',B:'123'}}],options);
 assert.equal(mapped[0].record.phone,undefined);assert.equal(mapped[1].record.phone,'0900000011');assert.equal(mapped[2].state,'ERROR');assert.ok(!JSON.stringify(mapped).includes('password-must-not-persist'));
 assert.throws(()=>mapImportRows([], {...options,mapping:{name:'A',spaId:'C'}}));
 assert.equal(importOptions.safeParse({...options,kind:'STAFF'}).success,false);
 const result=classifyImportRows('CUSTOMERS',mapped,[{name:'Có số',phone:'0900000011'}],'SKIP');
 assert.deepEqual(importCounts(result),{total:3,created:1,skipped:1,errors:1,updated:0});
 const product=mapImportRows([{row:2,cells:{A:'Sản phẩm',B:'SKU-1',C:'100',D:'50000'}}],{kind:'PRODUCTS',sheet:'SP',mapping:{name:'A',sku:'B',sizeMl:'C',price:'D'},policy:'SKIP'})[0];
 assert.equal(product.record.stock,0);assert.equal(product.record.unit,'Sản phẩm');
});
test('platform import API enforces admin/actor/tenant binding, staged confirmation, atomic retry, audit and rollback',()=>{
 execFileSync(process.execPath,['--import','tsx','--experimental-test-module-mocks',fileURLToPath(new URL('./platform-import-fixture.ts',import.meta.url))],{
  env:{...process.env,MONGODB_URI:'',APP_ORIGIN:'http://localhost:3100',SPACARE_WRITE_FREEZE:'OFF'},stdio:'pipe',timeout:30000,
 });
});
