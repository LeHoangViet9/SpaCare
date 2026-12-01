import {ensure} from './rules';
import {XLSX_LIMITS} from './platform-xlsx';

export async function limitedBody(request:Request,limit:number){
  const declared=Number(request.headers.get('content-length')||0);ensure(!declared||declared<=limit,'Yêu cầu vượt giới hạn dung lượng.',413);
  const reader=request.body?.getReader();ensure(reader,'Yêu cầu chưa có dữ liệu.');
  const parts:Uint8Array[]=[];let size=0;
  try{while(true){const {value,done}=await reader!.read();if(done)break;size+=value.byteLength;
    if(size>limit){await reader!.cancel();ensure(false,'Yêu cầu vượt giới hạn dung lượng.',413);}parts.push(value);}}
  finally{reader!.releaseLock();}
  return Buffer.concat(parts);
}
export async function importUpload(request:Request){
  ensure(request.headers.get('content-type')?.startsWith('multipart/form-data;'),'Hãy tải file Excel qua biểu mẫu.');
  const body=await limitedBody(request,XLSX_LIMITS.bytes+128*1024);let form:FormData;
  try{form=await new Response(body,{headers:{'Content-Type':request.headers.get('content-type')!}}).formData();}
  catch{ensure(false,'Biểu mẫu tải file không hợp lệ.');throw new Error('INVALID_UPLOAD');}
  ensure([...form!.keys()].length<=8,'Biểu mẫu có quá nhiều trường.');
  const file=form!.get('file');ensure(file instanceof File&&/\.xlsx$/i.test(file.name),'Chỉ nhận file .xlsx, không nhận .xls/.xlsm hoặc macro.');
  const workbook=file as File;ensure(workbook.size>0&&workbook.size<=XLSX_LIMITS.bytes,'File Excel phải từ 1 byte đến 5 MB.');
  return {form:form!,bytes:new Uint8Array(await workbook.arrayBuffer())};
}
export function parseImportJson(value:unknown){try{return JSON.parse(String(value));}catch{ensure(false,'Cấu hình ghép cột không hợp lệ.');}}
