import { inflateRawSync } from 'node:zlib';
import { ensure } from './rules';

export const XLSX_LIMITS = { bytes:5*1024*1024, inflated:16*1024*1024, entry:4*1024*1024, rows:1000, columns:40, sheets:10 };
type Element = {name:string;attrs:Record<string,string>;children:Element[];text:string};
const invalid = () => ensure(false,'Không đọc được cấu trúc Excel. Dùng .xlsx chuẩn, tối đa 5 MB, 1.000 dòng/sheet và 40 cột; chỉ giữ giá trị, không công thức/macro.');
function decode(value:string) {
  if(/&(?!amp;|lt;|gt;|quot;|apos;|#\d+;|#x[\da-f]+;)/i.test(value))invalid();
  return value.replace(/&([^;]+);/g,(_all,entity:string)=>{
    const named:Record<string,string>={amp:'&',lt:'<',gt:'>',quot:'"',apos:"'"};
    if(Object.hasOwn(named,entity))return named[entity];
    const n=/^#x[\da-f]+$/i.test(entity)?parseInt(entity.slice(2),16):/^#\d+$/.test(entity)?Number(entity.slice(1)):0;
    if(!n||n>0x10ffff||n>=0xd800&&n<=0xdfff)invalid();
    return String.fromCodePoint(n);
  });
}
// Small, bounded OOXML reader: no DTD, entity declarations, network resolver or
// formula engine. Namespace prefixes are accepted; nesting must be well formed.
function xml(source:string):Element {
  if(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(source))invalid();
  if(/<!DOCTYPE|<!ENTITY|<!\[CDATA\[/i.test(source))invalid();
  source=source.replace(/^\uFEFF/,'').replace(/^\s*<\?xml[^?]*\?>/,'').replace(/<!--[\s\S]*?-->/g,'');
  const root:Element={name:'root',attrs:{},children:[],text:''},stack=[root];let offset=0,nodes=0;
  const tokens=/<[^>]*>|[^<]+/g;let token:RegExpExecArray|null;
  while((token=tokens.exec(source))){
    if(token.index!==offset)invalid();offset=tokens.lastIndex;const value=token[0];
    if(value.startsWith('</')){const name=value.slice(2,-1).trim();if(stack.length<2||stack.pop()!.name!==name)invalid();}
    else if(value.startsWith('<')){
      const match=/^<([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>$/.exec(value);if(!match)invalid();
      if(++nodes>250000||stack.length>40)invalid();
      const attrs:Record<string,string>={};for(const attr of match![2].matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)){
        if(Object.hasOwn(attrs,attr[1]))invalid();attrs[attr[1]]=decode(attr[2]??attr[3]);
      }
      const node:Element={name:match![1],attrs,children:[],text:''};stack.at(-1)!.children.push(node);if(!match![3])stack.push(node);
    }else stack.at(-1)!.text+=decode(value);
  }
  if(offset!==source.length||stack.length!==1||root.children.length!==1)invalid();return root.children[0];
}
const local=(node:Element)=>node.name.split(':').at(-1);
const children=(node:Element,name:string)=>node.children.filter(n=>local(n)===name);
const descendants=(node:Element,name:string):Element[]=>[...(local(node)===name?[node]:[]),...node.children.flatMap(n=>descendants(n,name))];
const content=(node:Element):string=>node.text+node.children.map(content).join('');

function crc32(bytes:Uint8Array){let crc=0xffffffff;for(const byte of bytes){crc^=byte;for(let bit=0;bit<8;bit++)crc=crc>>>1^((crc&1)?0xedb88320:0);}return (crc^0xffffffff)>>>0;}
export function readXlsx(bytes:Uint8Array) {
  ensure(bytes.length>22&&bytes.length<=XLSX_LIMITS.bytes,'File Excel phải nhỏ hơn hoặc bằng 5 MB.');
  try {
    const data=Buffer.from(bytes);let end=-1;
    for(let i=data.length-22;i>=Math.max(0,data.length-65557);i--)if(data.readUInt32LE(i)===0x06054b50){end=i;break;}
    if(end<0||data.readUInt16LE(end+4)||data.readUInt16LE(end+6)||data.readUInt16LE(end+8)!==data.readUInt16LE(end+10)||end+22+data.readUInt16LE(end+20)!==data.length)invalid();
    const count=data.readUInt16LE(end+10),size=data.readUInt32LE(end+12),start=data.readUInt32LE(end+16);
    if(count<3||count>200||start+size!==end)invalid();
    const entries=new Map<string,string>();let pos=start,total=0;
    const decoder=new TextDecoder('utf-8',{fatal:true});
    for(let i=0;i<count;i++){
      if(data.readUInt32LE(pos)!==0x02014b50)invalid();
      const flags=data.readUInt16LE(pos+8),method=data.readUInt16LE(pos+10),crc=data.readUInt32LE(pos+16),compressed=data.readUInt32LE(pos+20),length=data.readUInt32LE(pos+24);
      const nameLength=data.readUInt16LE(pos+28),extra=data.readUInt16LE(pos+30),comment=data.readUInt16LE(pos+32),at=data.readUInt32LE(pos+42);
      const name=decoder.decode(data.subarray(pos+46,pos+46+nameLength));pos+=46+nameLength+extra+comment;
      if(pos>end||flags&1||![0,8].includes(method)||length>XLSX_LIMITS.entry||total+length>XLSX_LIMITS.inflated||entries.has(name)
        ||name.startsWith('/')||name.includes('\\')||name.split('/').some(part=>part==='..')||/vba|externalLinks|embeddings|connections|\.bin$/i.test(name))invalid();
      total+=length;
      if(data.readUInt32LE(at)!==0x04034b50||data.readUInt16LE(at+6)!==flags||data.readUInt16LE(at+8)!==method)invalid();
      const localLength=data.readUInt16LE(at+26),localExtra=data.readUInt16LE(at+28),payload=at+30+localLength+localExtra;
      if(decoder.decode(data.subarray(at+30,at+30+localLength))!==name||payload+compressed>start)invalid();
      const raw=data.subarray(payload,payload+compressed),out=method===8?inflateRawSync(raw,{maxOutputLength:XLSX_LIMITS.entry}):raw;
      if(out.length!==length||crc32(out)!==crc)invalid();
      // Only OOXML text is consumed. Bounded binary attachments are never executed.
      if(/\.(?:xml|rels)$/.test(name))entries.set(name,decoder.decode(out));else entries.set(name,'');
    }
    if(pos!==end)invalid();
    const get=(path:string)=>{const text=entries.get(path);if(!text)invalid();return xml(text!);};
    for(const [path,text]of entries)if(path.endsWith('.rels')&&descendants(xml(text),'Relationship').some(r=>r.attrs.TargetMode==='External'))invalid();
    const types=get('[Content_Types].xml');if(!descendants(types,'Override').some(n=>n.attrs.ContentType==='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml')||/macroEnabled/i.test(entries.get('[Content_Types].xml')!))invalid();
    const workbook=get('xl/workbook.xml'),relations=descendants(get('xl/_rels/workbook.xml.rels'),'Relationship');
    if(local(workbook)!=='workbook'||local(types)!=='Types')invalid();
    const strings=entries.get('xl/sharedStrings.xml')?descendants(get('xl/sharedStrings.xml'),'si').map(n=>descendants(n,'t').map(content).join('')):[];
    const sheets=descendants(workbook,'sheet');if(!sheets.length||sheets.length>XLSX_LIMITS.sheets)invalid();
    let totalRows=0;const names=new Set<string>();
    return sheets.map(sheet=>{
      const name=sheet.attrs.name,id=sheet.attrs['r:id']||Object.entries(sheet.attrs).find(([key])=>key.endsWith(':id'))?.[1];
      if(!name||name.length>100||names.has(name))invalid();names.add(name);
      const matches=relations.filter(r=>r.attrs.Id===id&&r.attrs.Type.endsWith('/worksheet'));if(matches.length!==1)invalid();
      const target=matches[0].attrs.Target;if(!target||target.includes('..')||target.includes('\\'))invalid();
      const document=get(target.startsWith('/')?target.slice(1):'xl/'+target);
      if(local(document)!=='worksheet')invalid();
      if(descendants(document,'f').length)ensure(false,'Excel có công thức. Hãy dán thành giá trị trước khi nhập.');
      const rows=descendants(document,'sheetData').flatMap(n=>children(n,'row')).map(row=>{
        const number=Number(row.attrs.r);if(!Number.isInteger(number)||number<1||number>100000)invalid();
        const cells:Record<string,string>={};
        for(const cell of children(row,'c')){
          const ref=/^([A-Z]{1,2})(\d+)$/.exec(cell.attrs.r||'');if(!ref||Number(ref[2])!==number)invalid();
          const column=[...ref![1]].reduce((n,c)=>n*26+c.charCodeAt(0)-64,0);if(column>XLSX_LIMITS.columns||Object.hasOwn(cells,ref![1]))invalid();
          const type=cell.attrs.t||'n',value=children(cell,'v')[0]?.text||'';
          if(!['n','s','inlineStr','str','b'].includes(type))invalid();
          if(type==='s'&&!/^\d+$/.test(value))invalid();
          const text=type==='s'?strings[Number(value)]:type==='inlineStr'?descendants(cell,'t').map(content).join(''):value;
          if(text===undefined||text.length>4000)invalid();cells[ref![1]]=text;
        }
        return {row:number,cells};
      }).filter(row=>Object.values(row.cells).some(value=>value.trim()));
      if(rows.length>XLSX_LIMITS.rows+1||new Set(rows.map(r=>r.row)).size!==rows.length||(totalRows+=rows.length)>3000)invalid();
      const header=rows[0],columns=header?Object.entries(header.cells).map(([key,title])=>({key,title:title.trim()||key})):[];
      return {name,columns,rows:rows.slice(1)};
    });
  }catch(error){if(error instanceof Error&&'status'in error)throw error;invalid();throw error;}
}

// The same limited OOXML format is used for downloadable blank import templates.
export function xlsxTemplate(headers:string[],data:string[][]=[]) {
  const escape=(s:string)=>s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  const column=(index:number)=>index<26?String.fromCharCode(65+index):'A'+String.fromCharCode(65+index-26);
  const files:Record<string,string>={
    '[Content_Types].xml':'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
    '_rels/.rels':'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    'xl/workbook.xml':'<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Nhập dữ liệu" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels':'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/worksheets/sheet1.xml':`<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${[headers,...data].map((row,r)=>`<row r="${r+1}">${row.map((value,i)=>`<c r="${column(i)}${r+1}" t="inlineStr"><is><t>${escape(value)}</t></is></c>`).join('')}</row>`).join('')}</sheetData></worksheet>`,
  };
  const localParts:Buffer[]=[],central:Buffer[]=[];let offset=0;
  for(const [name,text]of Object.entries(files)){
    const path=Buffer.from(name),body=Buffer.from(text),crc=crc32(body),head=Buffer.alloc(30),entry=Buffer.alloc(46);
    head.writeUInt32LE(0x04034b50);head.writeUInt16LE(20,4);head.writeUInt32LE(crc,14);head.writeUInt32LE(body.length,18);head.writeUInt32LE(body.length,22);head.writeUInt16LE(path.length,26);
    entry.writeUInt32LE(0x02014b50);entry.writeUInt16LE(20,4);entry.writeUInt16LE(20,6);entry.writeUInt32LE(crc,16);entry.writeUInt32LE(body.length,20);entry.writeUInt32LE(body.length,24);entry.writeUInt16LE(path.length,28);entry.writeUInt32LE(offset,42);
    localParts.push(head,path,body);central.push(entry,path);offset+=head.length+path.length+body.length;
  }
  const directory=Buffer.concat(central),end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50);end.writeUInt16LE(central.length/2,8);end.writeUInt16LE(central.length/2,10);end.writeUInt32LE(directory.length,12);end.writeUInt32LE(offset,16);
  return Buffer.concat([...localParts,directory,end]);
}
