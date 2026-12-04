import {deflateRawSync} from 'node:zlib';
// Controlled OOXML archives for validation/security tests, independent of the reader.
export function zipFixture(files:Record<string,string>,compress=false){
 const chunks:Buffer[]=[],directory:Buffer[]=[];let offset=0;
 const crc=(bytes:Buffer)=>{let n=-1;for(const b of bytes){n^=b;for(let k=0;k<8;k++)n=(n>>>1)^(-(n&1)&0xedb88320);}return (n^-1)>>>0;};
 for(const [name,value]of Object.entries(files)){
  const path=Buffer.from(name),text=Buffer.from(value),data=compress?deflateRawSync(text):text,check=crc(text),header=Buffer.alloc(30),central=Buffer.alloc(46);
  header.writeUInt32LE(0x04034b50);header.writeUInt16LE(20,4);header.writeUInt16LE(compress?8:0,8);header.writeUInt32LE(check,14);header.writeUInt32LE(data.length,18);header.writeUInt32LE(text.length,22);header.writeUInt16LE(path.length,26);
  central.writeUInt32LE(0x02014b50);central.writeUInt16LE(20,4);central.writeUInt16LE(20,6);central.writeUInt16LE(compress?8:0,10);central.writeUInt32LE(check,16);central.writeUInt32LE(data.length,20);central.writeUInt32LE(text.length,24);central.writeUInt16LE(path.length,28);central.writeUInt32LE(offset,42);
  chunks.push(header,path,data);directory.push(central,path);offset+=30+path.length+data.length;
 }
 const dir=Buffer.concat(directory),end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50);end.writeUInt16LE(directory.length/2,8);end.writeUInt16LE(directory.length/2,10);end.writeUInt32LE(dir.length,12);end.writeUInt32LE(offset,16);
 return Buffer.concat([...chunks,dir,end]);
}
export function workbookFiles(){return {
 '[Content_Types].xml':'<Types><Override ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/></Types>',
 'xl/workbook.xml':'<workbook><sheets><sheet name="Khách hàng" r:id="a"/><sheet name="Dịch vụ" r:id="b"/></sheets></workbook>',
 'xl/_rels/workbook.xml.rels':'<Relationships><Relationship Id="a" Type="spreadsheet/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="b" Type="spreadsheet/worksheet" Target="worksheets/sheet2.xml"/></Relationships>',
 'xl/sharedStrings.xml':'<sst><si><t>Họ và tên</t></si><si><t>Nguyễn &amp; An</t></si></sst>',
 'xl/worksheets/sheet1.xml':'<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c></row><row r="2"><c r="A2" t="s"><v>1</v></c></row></sheetData></worksheet>',
 'xl/worksheets/sheet2.xml':'<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Tên dịch vụ</t></is></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>Massage</t></is></c></row></sheetData></worksheet>',
};}
