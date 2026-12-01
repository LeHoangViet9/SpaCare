import {z} from 'zod';
import {customerPhone} from './customer-phone.ts';
import {productInputs} from './product-rules.ts';
import {catalogNameKey} from './catalog-import-plan.ts';
import {ensure} from './rules.ts';

export const importKind=z.enum(['CUSTOMERS','SERVICES','PRODUCTS']);
export type ImportKind=z.infer<typeof importKind>;
import {importFields} from './platform-import-fields.ts';
export {importFields};
export const importOptions=z.object({kind:importKind,sheet:z.string().min(1).max(100),
  mapping:z.record(z.string().max(30),z.string().regex(/^[A-Z]{1,2}$/)),policy:z.enum(['SKIP','ERROR']).default('SKIP')}).strict();
const schemas={
  CUSTOMERS:z.object({name:z.string().trim().min(1).max(500),phone:customerPhone,notes:z.string().trim().max(2000).default('')}).strict(),
  SERVICES:z.object({name:z.string().trim().min(1).max(500),category:z.string().trim().max(100).default(''),price:z.number().int().min(1).max(1e12),
    commission:z.number().int().min(0).max(1e12).default(0),duration:z.number().int().min(5).max(480).optional()}).strict(),
  PRODUCTS:productInputs.product,
};
type Row={row:number;cells:Record<string,string>};
export type ImportRow={row:number;state:'CREATE'|'SKIP'|'ERROR';record?:Record<string,any>;reason?:string};
const numeric=new Set(['price','commission','duration','sizeMl','minStock']);
export function importKey(kind:ImportKind,record:Record<string,any>){
  if(kind==='CUSTOMERS'){const phone=customerPhone.safeParse(record.phone);return phone.success&&phone.data?'phone:'+phone.data:'name:'+catalogNameKey(record.name||'');}
  if(kind==='SERVICES')return catalogNameKey(record.category||'')+'|'+catalogNameKey(record.name||'');
  return String(record.sku||'').trim().toUpperCase();
}
export function mapImportRows(rows:Row[],options:z.infer<typeof importOptions>):ImportRow[]{
  const allowed=importFields[options.kind].map(field=>String(field[0]));
  ensure(Object.keys(options.mapping).every(key=>allowed.includes(key)),'Ghép cột chứa trường không được hỗ trợ.');
  ensure(importFields[options.kind].filter(field=>field[2]).every(field=>options.mapping[field[0]]),'Hãy ghép đủ các cột bắt buộc.');
  ensure(new Set(Object.values(options.mapping)).size===Object.values(options.mapping).length,'Một cột Excel chỉ được ghép với một trường.');
  return rows.map(row=>{
    const raw:Record<string,unknown>={};let invalidField='';
    for(const [field,column]of Object.entries(options.mapping)){
      const value=(row.cells[column]||'').trim();if(!value)continue;
      if(numeric.has(field)){
        if(!/^\d+$/.test(value)){invalidField=field;break;}raw[field]=Number(value);
      }else raw[field]=value;
    }
    if(invalidField)return {row:row.row,state:'ERROR',reason:`${importFields[options.kind].find(f=>f[0]===invalidField)?.[1]||'Số'} phải là số nguyên, không có dấu phân cách.`};
    const parsed=schemas[options.kind].safeParse(raw);
    if(!parsed.success)return {row:row.row,state:'ERROR',reason:'Thiếu hoặc sai định dạng: '+[...new Set(parsed.error.issues.map(issue=>importFields[options.kind].find(field=>field[0]===issue.path[0])?.[1]||'Dữ liệu'))].join(', ')};
    const values:Record<string,any>=parsed.data;
    // Existing product creation rules require volume and default unit/stock.
    const record=options.kind==='PRODUCTS'?{name:values.name,sku:values.sku,sizeMl:values.sizeMl,price:values.price,unit:'Sản phẩm',stock:0,active:true,
      ...(values.description?{description:values.description}:{}),...(values.origin?{origin:values.origin}:{}),minStock:values.minStock}:values;
    return {row:row.row,state:'CREATE',record};
  });
}
export function classifyImportRows(kind:ImportKind,rows:ImportRow[],existing:Record<string,any>[],policy:'SKIP'|'ERROR'){
  const keys=new Set(existing.flatMap(record=>kind==='CUSTOMERS'?[importKey(kind,record),'name:'+catalogNameKey(record.name||'')]:[importKey(kind,record)]));
  return rows.map(row=>{
    if(row.state==='ERROR'||!row.record)return row;
    const key=importKey(kind,row.record),duplicate=keys.has(key);keys.add(key);if(kind==='CUSTOMERS')keys.add('name:'+catalogNameKey(row.record.name||''));
    return duplicate?{...row,state:policy==='SKIP'?'SKIP' as const:'ERROR' as const,reason:'Trùng với dữ liệu cùng spa hoặc dòng trước trong file; không ghi đè.'}:{...row,state:'CREATE' as const,reason:undefined};
  });
}
export function importCounts(rows:ImportRow[]){return {total:rows.length,created:rows.filter(r=>r.state==='CREATE').length,skipped:rows.filter(r=>r.state==='SKIP').length,errors:rows.filter(r=>r.state==='ERROR').length,updated:0};}
