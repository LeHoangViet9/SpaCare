'use client';
import {useRef,useState} from 'react';
import {importFields,type ImportKind} from '@/lib/platform-import-fields';
import {platformClientError} from '@/lib/platform-client';

type Sheet={name:string;columns:{key:string;title:string}[];rowCount:number};
type Preview={id:string;kind:ImportKind;previewToken:string;counts:{created:number;skipped:number;errors:number;updated:number;total:number};
  rows:{row:number;state:string;reason?:string;record?:Record<string,unknown>}[];spa:{id:string;name:string}};
const labels={CUSTOMERS:'Khách hàng',SERVICES:'Dịch vụ',PRODUCTS:'Sản phẩm'};
export default function PlatformImport({spa,onImported}:{spa:{id:string;name:string;active:boolean};onImported:()=>void}){
 const [kind,setKind]=useState<ImportKind>('CUSTOMERS'),[file,setFile]=useState<File|null>(null),[sheets,setSheets]=useState<Sheet[]>([]),[sheet,setSheet]=useState('');
 const [mapping,setMapping]=useState<Record<string,string>>({}),[policy,setPolicy]=useState('SKIP'),[preview,setPreview]=useState<Preview|null>(null);
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[success,setSuccess]=useState(''),[confirmation,setConfirmation]=useState(''),[rowPage,setRowPage]=useState(1);
 const lock=useRef(false),generation=useRef(0),input=useRef<HTMLInputElement>(null);
 const selected=sheets.find(value=>value.name===sheet);
 function resetPreview(){setPreview(null);setConfirmation('');setRowPage(1);setSuccess('');}
 function pickSheet(name:string,list=sheets,current=kind){
  setSheet(name);const columns=list.find(s=>s.name===name)?.columns||[];
  const next:Record<string,string>={};for(const [key,label]of importFields[current]){
   const match=columns.find(c=>c.title.toLocaleLowerCase('vi')===label.toLocaleLowerCase('vi')||c.title.toLowerCase()===key.toLowerCase());if(match)next[key]=match.key;
  }setMapping(next);resetPreview();
 }
 async function upload(mode:'inspect'|'preview',chosen=file){
  if(!chosen||lock.current)return;lock.current=true;setBusy(true);setError('');setSuccess('');const version=generation.current;
  try{
   const form=new FormData();form.set('file',chosen);form.set('mode',mode);
   if(mode==='preview')form.set('options',JSON.stringify({kind,sheet,mapping,policy}));
   const response=await fetch(`/api/platform/spas/${spa.id}/imports`,{method:'POST',body:form});
   const body=await response.json();if(!response.ok)throw new Error(body.error||'Không xử lý được file. Hãy kiểm tra mẫu và thử lại.');
   if(version!==generation.current)return;
   if(mode==='inspect'){setSheets(body.sheets);pickSheet(body.sheets[0]?.name||'',body.sheets);}
   else {setPreview(body);setConfirmation('');setRowPage(1);}
  }catch(error){if(version===generation.current)setError(platformClientError(error));}
  finally{lock.current=false;setBusy(false);}
 }
 async function commit(){
  if(!preview||lock.current)return;lock.current=true;setBusy(true);setError('');
  try{
   const response=await fetch(`/api/platform/imports/${preview.id}/commit`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({previewToken:preview.previewToken,confirmedSpaName:confirmation})});
   const body=await response.json();if(!response.ok)throw new Error(body.error||'Chưa nhập được dữ liệu. Hãy xem trước lại.');
   setSuccess(`Đã nhập ${body.counts.created} bản ghi vào ${body.spaName}; bỏ qua ${body.counts.skipped}. Mã lô: ${body.id}.`);
   setPreview(null);setFile(null);setSheets([]);setMapping({});setConfirmation('');if(input.current)input.current.value='';onImported();
  }catch(error){setError(platformClientError(error));}
  finally{lock.current=false;setBusy(false);}
 }
 return <section className="platform-import" aria-label="Nhập dữ liệu Excel">
  <div className="platform-target"><span>SPA ĐÍCH ĐÃ CHỌN</span><strong>{spa.name}</strong><p>Dữ liệu chỉ được kiểm tra và nhập vào spa này.</p></div>
  <header><p className="platform-eyebrow">DỮ LIỆU SPA</p><h2>Đưa dữ liệu của spa vào SpaCare</h2><p>Tải Excel, ghép cột, kiểm tra rồi xác nhận. Tải file lên chưa tạo bản ghi trong spa.</p></header>
  <ol className="platform-import-steps"><li aria-current={!sheets.length?'step':undefined}>1. Chọn file</li><li aria-current={sheets.length&&!preview?'step':undefined}>2. Ghép cột & kiểm tra</li><li aria-current={preview?'step':undefined}>3. Xác nhận nhập</li></ol>
  {!spa.active&&<p role="alert" className="negative">Spa đang tạm ngưng. Kích hoạt spa trước khi nhập dữ liệu.</p>}
  {error&&<p className="alert error" role="alert">{error}</p>}{success&&<p className="alert success" role="status">{success}</p>}
  <fieldset disabled={busy||!spa.active} className="platform-import-options">
   <label>Loại dữ liệu<select value={kind} onChange={e=>{const next=e.target.value as ImportKind;setKind(next);pickSheet(sheet,sheets,next);}}>{Object.entries(labels).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
   <a className="platform-template" href={`/api/platform/spas/${spa.id}/imports?kind=${kind}`} download>Tải mẫu Excel · {labels[kind]} ↗</a>
   <label className="platform-upload">Chọn file Excel (.xlsx)<input ref={input} type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={e=>{
     const selected=e.target.files?.[0];generation.current++;setFile(null);setSheets([]);setSheet('');resetPreview();setError('');
     if(!selected)return;if(!/\.xlsx$/i.test(selected.name)||selected.size>5*1024*1024){setError('Chỉ nhận .xlsx tối đa 5 MB.');return;}setFile(selected);void upload('inspect',selected);
   }}/><small>Tối đa 5 MB · 1.000 dòng/sheet · 40 cột · Không công thức hoặc macro. Hàng đầu tiên là tiêu đề.</small></label>
   {selected&&<>
    <label>Sheet dữ liệu<select aria-label="Sheet dữ liệu" value={sheet} onChange={e=>pickSheet(e.target.value)}>{sheets.map(value=><option key={value.name}>{value.name}</option>)}</select><small>{selected.rowCount} dòng dữ liệu</small></label>
    <div className="platform-mapping"><h3>Ghép cột Excel</h3>{importFields[kind].map(([key,label,required])=><label key={key}>{label}{required?' *':' (tùy chọn)'}<select aria-label={`Ghép ${label}`} value={mapping[key]||''} onChange={e=>{const next={...mapping};if(e.target.value)next[key]=e.target.value;else delete next[key];setMapping(next);resetPreview();}}>
      <option value="">{required?'Chọn cột…':'Không nhập trường này'}</option>{selected.columns.map(column=><option key={column.key} value={column.key}>{column.key} · {column.title}</option>)}</select></label>)}</div>
    <label>Khi gặp bản ghi trùng<select value={policy} onChange={e=>{setPolicy(e.target.value);resetPreview();}}><option value="SKIP">Bỏ qua bản ghi trùng (mặc định)</option><option value="ERROR">Báo lỗi và không nhập cả lô</option></select></label>
    <button className="primary" type="button" disabled={!file||!importFields[kind].filter(field=>field[2]).every(field=>mapping[field[0]])} onClick={()=>void upload('preview')}>Kiểm tra & xem trước</button>
   </>}
  </fieldset>
  {busy&&<p role="status">Đang xử lý dữ liệu…</p>}
  {preview&&<section className="platform-preview" aria-label="Bản xem trước dữ liệu">
   <h3>Kết quả kiểm tra · {spa.name}</h3><div className="platform-preview-counts"><strong>{preview.counts.created} bản ghi mới</strong><span>{preview.counts.skipped} trùng / bỏ qua</span><span>{preview.counts.errors} dòng lỗi</span><span>0 ghi đè</span></div>
   <div className="platform-table-wrap"><table><thead><tr><th>Dòng Excel</th><th>Trạng thái</th><th>Dữ liệu sẽ nhập / vấn đề</th></tr></thead><tbody>{preview.rows.slice((rowPage-1)*20,rowPage*20).map(row=><tr key={row.row}><td>{row.row}</td><td>{row.state==='CREATE'?'Mới':row.state==='SKIP'?'Bỏ qua':'Lỗi'}</td><td>{row.reason||Object.entries(row.record||{}).filter(([key])=>importFields[kind].some(f=>f[0]===key)).map(([key,value])=>`${importFields[kind].find(f=>f[0]===key)?.[1]}: ${String(value)}`).join(' · ')}</td></tr>)}</tbody></table></div>
   <div className="actions"><button disabled={rowPage<=1||busy} onClick={()=>setRowPage(p=>p-1)}>Dòng trước</button><span>Trang {rowPage}/{Math.max(1,Math.ceil(preview.rows.length/20))}</span><button disabled={rowPage*20>=preview.rows.length||busy} onClick={()=>setRowPage(p=>p+1)}>Dòng sau</button></div>
   {preview.counts.errors>0?<p role="alert" className="negative">Lô có lỗi, chưa thể ghi. Sửa Excel rồi tải lại; chưa có dữ liệu nào được nhập.</p>:<div className="platform-final-confirm">
    <h3>Xác nhận nhập vào {spa.name}</h3><p>Sẽ thêm <strong>{preview.counts.created}</strong>, bỏ qua <strong>{preview.counts.skipped}</strong>, cập nhật <strong>0</strong> bản ghi. Bản xem trước có hiệu lực 30 phút.</p>
    <label>Nhập đúng tên spa để xác nhận<input value={confirmation} onChange={e=>setConfirmation(e.target.value)} autoComplete="off" disabled={busy}/></label>
    <button className="primary" disabled={busy||!spa.active||confirmation!==spa.name||preview.counts.created===0} onClick={()=>void commit()}>Xác nhận nhập {preview.counts.created} bản ghi</button>
   </div>}
  </section>}
  <aside className="platform-import-limits"><h3>Phạm vi nhập an toàn</h3><p>Khách hàng: trùng số điện thoại, hoặc tên nếu chưa có số. Dịch vụ: trùng tên + nhóm. Sản phẩm: trùng mã SKU; tồn kho mới bằng 0, nhập xuất kho theo quy trình riêng.</p><p>Không tạo tài khoản nhân viên, mật khẩu, hóa đơn, thanh toán, lương hoặc lịch sử tài chính. Chưa hỗ trợ cập nhật hay rollback tự động; đối chiếu mã lô trước khi xử lý sai sót, bảo toàn dữ liệu phát sinh sau nhập.</p></aside>
 </section>;
}
