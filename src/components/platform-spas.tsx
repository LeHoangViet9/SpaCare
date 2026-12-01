'use client';
import { useEffect, useRef, useState } from 'react';
import PasswordInput from './password-input';
import PlatformImport from './platform-import';
import {platformClientError} from '@/lib/platform-client';
type Owner = { id: string; name: string; email: string; phone: string; active: boolean; updatedAt: string | null };
type Spa = { id: string; name: string; slug: string; active: boolean; publicEnabled: boolean; createdAt?:string|null; owners: Owner[] };
type Activity={id:string;action:string;createdAt:string|null;spaName:string;actorName:string;batchId?:string};
const actionLabels:Record<string,string>={createSpa:'Tạo spa',updateSpa:'Sửa thông tin spa',setSpaStatus:'Đổi trạng thái spa',updateOwner:'Sửa thông tin chủ spa',setOwnerStatus:'Đổi trạng thái chủ spa',revokeOwnerSessions:'Thu hồi phiên chủ spa',importData:'Nhập dữ liệu Excel'};
const date=(value?:string|null)=>value?new Date(value).toLocaleString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh'}):'Chưa ghi nhận';
function ActivityList({rows}:{rows:Activity[]}){return rows.length?<ol className="platform-activity">{rows.map(row=><li key={row.id}><span className="platform-activity-mark" aria-hidden="true">↗</span><div><strong>{actionLabels[row.action]||'Thao tác quản trị'}</strong><p>{row.spaName} · {row.actorName}</p>{row.batchId&&<small>Lô {row.batchId}</small>}<time dateTime={row.createdAt||undefined}>{date(row.createdAt)}</time></div></li>)}</ol>:<p className="platform-empty">Chưa có hoạt động quản trị được ghi nhận.</p>;}
export default function PlatformSpas({selectedSpaId}:{selectedSpaId?:string}) {
  const [rows, setRows] = useState<Spa[]>([]), [total, setTotal] = useState(0), [page, setPage] = useState(1);
  const [search, setSearch] = useState(''), [status, setStatus] = useState('all'), [refresh, setRefresh] = useState(0);
  const [error, setError] = useState(''), [message, setMessage] = useState(''), [busy, setBusy] = useState(false), [loading, setLoading] = useState(true);
  const [edit, setEdit] = useState<Spa | 'new' | null>(null), [ownerEdit, setOwnerEdit] = useState<{ spa: Spa; owner: Owner } | null>(null);
  const request = useRef<{ payload: string; key: string } | null>(null);
  const [overview,setOverview]=useState<{stats:{total:number;active:number;suspended:number;publicEnabled:number};activity:Activity[]}|null>(null);
  const [overviewError,setOverviewError]=useState(''),[detail,setDetail]=useState<{counts:Record<string,number>;activity:Activity[];batches:{id:string;kind:string;counts:{created:number;skipped:number};committedAt:string}[]}|null>(null);
  const [section,setSection]=useState('overview');
  const visibleRows=selectedSpaId?rows.filter(row=>row.id===selectedSpaId):rows;
  useEffect(()=>{setDetail(null);setSection('overview');setEdit(null);setOwnerEdit(null);},[selectedSpaId]);
  useEffect(()=>{
    if(selectedSpaId)return;const controller=new AbortController();
    fetch('/api/platform/overview',{cache:'no-store',signal:controller.signal}).then(async response=>{const body=await response.json();if(!response.ok||!body.stats)throw new Error('Không tải được tổng quan.');return body;})
      .then(body=>{setOverview(body);setOverviewError('');}).catch(()=>{if(!controller.signal.aborted){setOverview(null);setOverviewError('Chưa tải được tổng quan. Hãy thử tải lại.');}});
    return ()=>controller.abort();
  },[refresh,selectedSpaId]);
  useEffect(() => {
    const controller = new AbortController(); setLoading(true); setError('');
    const timer = setTimeout(async () => {
      try {
        const response = await fetch(selectedSpaId?`/api/platform/spas/${selectedSpaId}`:'/api/platform/spas?' + new URLSearchParams({ search, status, page: String(page) }), { cache: 'no-store', signal: controller.signal });
        const result = await response.json(); if (!response.ok) throw new Error(result.error);
        if(controller.signal.aborted)return;
        if(selectedSpaId){if(result.spa?.id!==selectedSpaId)throw new Error('Không tải được đúng spa đã chọn.');setRows([result.spa]);setTotal(1);setDetail(result);}else{setRows(result.rows); setTotal(result.total);if(result.page)setPage(result.page);}
      } catch (error) { if (!controller.signal.aborted) { setRows([]); setError(platformClientError(error)); } }
      finally { if (!controller.signal.aborted) setLoading(false); }
    }, 180);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [search, status, page, refresh,selectedSpaId]);
  async function mutate(action: string, data: unknown) {
    if (busy) return; setBusy(true); setError(''); setMessage('');
    const payload = JSON.stringify({ action, data });
    if (request.current?.payload !== payload) request.current = { payload, key: crypto.randomUUID() };
    try {
      const response = await fetch('/api/platform/spas', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': request.current!.key }, body: payload });
      const result = await response.json(); if (!response.ok) throw new Error(result.error || 'Không lưu được thay đổi.');
      if(selectedSpaId&&action==='createSpa'){window.location.assign(`/platform/spas/${result.spaId}`);return;}
      request.current = null; setEdit(null); setOwnerEdit(null); setMessage('Đã lưu thay đổi.'); setRefresh(value => value + 1);
    } catch (error) { setError(platformClientError(error)); }
    finally { setBusy(false); }
  }
  const loginFields = (owner?: Owner) => <>
    <label>Tên OWNER<input name="ownerName" required minLength={2} maxLength={100} defaultValue={owner?.name}/></label>
    <label>Email OWNER<input name="email" type="email" maxLength={254} defaultValue={owner?.email}/></label>
    <label>Số điện thoại OWNER<input name="phone" type="tel" maxLength={20} defaultValue={owner?.phone}/></label>
    <p>Cần ít nhất email hoặc số điện thoại để đăng nhập.</p>
  </>;
  return <main className="platform-admin platform-console">
    <aside className="platform-sidebar"><a href="/platform" className="platform-brand">SpaCare<span>QUẢN TRỊ NỀN TẢNG</span></a><nav aria-label="Quản trị nền tảng"><a href="/platform" aria-current={!selectedSpaId?'page':undefined}>▦ Tổng quan & danh sách spa</a>{selectedSpaId&&<span className="platform-sidebar-current">↳ {visibleRows[0]?.name||'Chi tiết spa'}</span>}</nav><div className="platform-sidebar-foot"><strong>Một nền tảng. Từng spa riêng biệt.</strong><p>Quản lý quyền truy cập, danh mục và dữ liệu cho từng spa.</p><span>Tài khoản PLATFORM_ADMIN</span></div></aside>
    <div className="platform-main"><header className="section-head platform-page-head"><div><p className="platform-eyebrow">SPACARE / QUẢN TRỊ NỀN TẢNG</p><h1>{selectedSpaId?visibleRows[0]?.name||'Chi tiết spa':'Không gian quản trị spa'}</h1><p>{selectedSpaId?'Thông tin, dữ liệu và hoạt động của đúng spa đang chọn.':'Theo dõi hệ thống, quản lý spa và đưa dữ liệu vào đúng nơi.'}</p>{selectedSpaId&&<a href="/platform">← Tất cả spa</a>}</div><div className="actions">
      <button className="primary" disabled={busy} onClick={() => { setOwnerEdit(null); setEdit('new'); }}>Tạo spa</button>
      <button disabled={busy} onClick={async () => { const response = await fetch('/api/platform/logout', { method: 'POST' }); if (response.ok) window.location.assign('/platform/login'); else setError('Không thể đăng xuất.'); }}>Đăng xuất</button>
    </div></header>
    {!selectedSpaId&&<><section className="platform-stats" aria-label="Tổng quan hệ thống">{[['Tổng số spa',overview?.stats.total],['Đang hoạt động',overview?.stats.active],['Tạm ngưng',overview?.stats.suspended],['Bật public',overview?.stats.publicEnabled]].map(([label,value])=><article key={label}><span>{label}</span><strong>{value??'—'}</strong><small>{value===undefined?'Đang tải số liệu':'Từ dữ liệu hệ thống'}</small></article>)}</section>{overviewError&&<p role="status">{overviewError}</p>}</>}
    {selectedSpaId&&<nav className="platform-detail-tabs" role="tablist" aria-label="Chi tiết spa">{[['overview','Tổng quan'],['data','Dữ liệu'],['activity','Hoạt động']].map(([key,label])=><button key={key} role="tab" id={`platform-tab-${key}`} aria-controls={`platform-panel-${key}`} aria-selected={section===key} onClick={()=>{setSection(key);setEdit(null);setOwnerEdit(null);}}>{label}</button>)}</nav>}
    {error && <p role="alert" className="alert error">{error}</p>}{message && <p role="status" className="alert success">{message}</p>}
    {edit && (edit==='new'||!selectedSpaId||edit.id===selectedSpaId) && <section className="panel panel-padded"><h2>{edit === 'new' ? 'Tạo spa và OWNER' : 'Sửa thông tin spa'}</h2>
      <form key={edit === 'new' ? 'new' : edit.id} className="platform-form" onSubmit={event => {
        event.preventDefault(); const form = new FormData(event.currentTarget);
        const data = { name: String(form.get('name')), slug: String(form.get('slug')), publicEnabled: form.get('publicEnabled') === 'on' };
        if (edit === 'new') {
          const owner = { name: String(form.get('ownerName')), ...(form.get('email') ? { email: String(form.get('email')) } : {}), ...(form.get('phone') ? { phone: String(form.get('phone')) } : {}), password: String(form.get('password')) };
          if (!owner.email && !owner.phone) { setError('Cần email hoặc số điện thoại OWNER.'); return; }
          void mutate('createSpa', { ...data, owner });
        } else void mutate('updateSpa', { ...data, spaId: edit.id });
      }}>
        <label>Tên spa<input name="name" required minLength={2} maxLength={100} defaultValue={edit === 'new' ? '' : edit.name}/></label>
        <label>Slug<input name="slug" required minLength={2} maxLength={63} pattern="[a-z0-9]+(-[a-z0-9]+)*" defaultValue={edit === 'new' ? '' : edit.slug}/></label>
        <label className="platform-check"><input name="publicEnabled" type="checkbox" defaultChecked={edit === 'new' ? false : edit.publicEnabled}/>Bật trang công khai</label>
        {edit === 'new' && <>{loginFields()}<label>Mật khẩu ban đầu<PasswordInput name="password" required minLength={12} maxLength={128} autoComplete="new-password"/></label><p>Cấp mật khẩu qua kênh riêng; không gửi cùng thông tin đăng nhập trong email công khai.</p></>}
        <div className="actions"><button className="primary" disabled={busy}>Lưu spa</button><button type="button" disabled={busy} onClick={() => setEdit(null)}>Hủy</button></div>
      </form></section>}
    {ownerEdit && (!selectedSpaId||ownerEdit.spa.id===selectedSpaId) && <section className="panel panel-padded"><h2>Sửa OWNER · {ownerEdit.spa.name}</h2>
      <form key={ownerEdit.owner.id} className="platform-form" onSubmit={event => {
        event.preventDefault(); const form = new FormData(event.currentTarget);
        const data = { spaId: ownerEdit.spa.id, ownerId: ownerEdit.owner.id, name: String(form.get('ownerName')), ...(form.get('email') ? { email: String(form.get('email')) } : {}), ...(form.get('phone') ? { phone: String(form.get('phone')) } : {}), expectedUpdatedAt: ownerEdit.owner.updatedAt };
        if (!data.email && !data.phone) { setError('Cần email hoặc số điện thoại OWNER.'); return; }
        if (confirm('Lưu thông tin OWNER và thu hồi các phiên đăng nhập hiện tại?')) void mutate('updateOwner', data);
      }}>
        {loginFields(ownerEdit.owner)}
        <p>Trạng thái tài khoản được quản lý bằng thao tác riêng trên thẻ OWNER.</p>
        <p>Mọi lần lưu đều thu hồi phiên đăng nhập của OWNER này.</p>
        <div className="actions"><button className="primary" disabled={busy}>Lưu OWNER</button><button type="button" disabled={busy} onClick={() => setOwnerEdit(null)}>Hủy</button></div>
      </form></section>}
    {(!selectedSpaId||section==='overview')&&<section className="panel panel-padded" id="platform-panel-overview" role={selectedSpaId?'tabpanel':undefined} aria-labelledby={selectedSpaId?'platform-tab-overview':undefined}><div className="filter-controls">
      {!selectedSpaId&&<>
      <label>Tìm spa<input type="search" value={search} maxLength={100} onChange={event => { setSearch(event.target.value); setPage(1); }}/></label>
      <label>Trạng thái<select value={status} onChange={event => { setStatus(event.target.value); setPage(1); }}><option value="all">Tất cả</option><option value="active">Đang hoạt động</option><option value="suspended">Tạm ngưng</option></select></label>
      </>}
    </div>{!selectedSpaId&&<div className="section-head platform-list-heading"><div><h2>Danh sách spa</h2><p>{loading?'Đang cập nhật…':`${total} spa trong kết quả`}</p></div><button onClick={()=>setRefresh(value=>value+1)} disabled={loading||busy}>Tải lại</button></div>}
    {loading ? <p role="status">Đang tải…</p> : visibleRows.map(spa => <article className="platform-spa" key={spa.id}>
      <div className="section-head"><div><h2>{spa.name}</h2><p>Slug: {spa.slug || 'Chưa thiết lập'}</p></div><span className={'badge ' + (spa.active ? 'badge-ok' : 'badge-warning')}>{spa.active ? 'Đang hoạt động' : 'Tạm ngưng'}</span></div>
      <p>Trang công khai: {spa.publicEnabled ? 'Đã bật' : 'Đã tắt'}</p>
      <p>Ngày tạo: {date(spa.createdAt)}</p>
      {!selectedSpaId&&<a className="platform-detail-link" href={`/platform/spas/${spa.id}`}>Chi tiết spa ↗</a>}
      <div className="actions"><button disabled={busy} onClick={() => { setOwnerEdit(null); setEdit(spa); }}>Sửa spa</button>
        <button disabled={busy} onClick={() => { if (confirm(`${spa.active ? 'Tạm ngưng spa và thu hồi mọi phiên đăng nhập' : 'Kích hoạt lại spa'} “${spa.name}”?`)) void mutate('setSpaStatus', { spaId: spa.id, active: !spa.active }); }}>{spa.active ? 'Tạm ngưng' : 'Kích hoạt lại'}</button></div>
      <h3>Chủ spa (OWNER)</h3>{spa.owners.map(owner => <div className="platform-owner" key={owner.id}>
        <p><strong>{owner.name}</strong> · {owner.active ? 'Hoạt động' : 'Vô hiệu hóa'}<br/>{owner.email || 'Chưa có email'} · {owner.phone || 'Chưa có số điện thoại'}</p>
        <div className="actions"><button disabled={busy || !owner.updatedAt} onClick={() => { setEdit(null); setOwnerEdit({ spa, owner }); }}>Sửa OWNER</button>
          <button disabled={busy || !owner.updatedAt} onClick={() => {
            if (confirm(`${owner.active ? 'Vô hiệu hóa' : 'Kích hoạt'} OWNER “${owner.name}” và thu hồi phiên?`))
              void mutate('setOwnerStatus', { spaId: spa.id, ownerId: owner.id, active: !owner.active, expectedUpdatedAt: owner.updatedAt });
          }}>{owner.active ? 'Vô hiệu hóa OWNER' : 'Kích hoạt OWNER'}</button>
          <button disabled={busy} onClick={() => { if (confirm(`Thu hồi tất cả phiên của “${owner.name}” trong spa này?`)) void mutate('revokeOwnerSessions', { spaId: spa.id, ownerId: owner.id }); }}>Thu hồi phiên</button></div>
      </div>)}
    </article>)}
    {!loading && !rows.length && <p>Không có spa phù hợp.</p>}
    {!selectedSpaId&&<div className="actions platform-pagination"><button disabled={busy || loading || page <= 1} onClick={() => setPage(value => value - 1)}>Trước</button><span>Trang {page} / {Math.max(1,Math.ceil(total/20))}</span><button disabled={busy || loading || page * 20 >= total} onClick={() => setPage(value => value + 1)}>Sau</button></div>}
    </section>}
    {selectedSpaId&&section==='data'&&<section className="panel panel-padded" id="platform-panel-data" role="tabpanel" aria-labelledby="platform-tab-data">
      {detail&&visibleRows[0]?<><div className="platform-stats platform-data-counts">{Object.entries({staff:'Nhân viên',customers:'Khách hàng',services:'Dịch vụ',products:'Sản phẩm'}).map(([key,label])=><article key={key}><span>{label}</span><strong>{detail.counts[key]}</strong><small>Đã có trong spa</small></article>)}</div>
      <PlatformImport key={visibleRows[0].id} spa={visibleRows[0]} onImported={()=>setRefresh(value=>value+1)}/>
      <section className="platform-batch-history"><h3>Lô nhập gần đây</h3>{detail.batches.length?<ul>{detail.batches.map(batch=><li key={batch.id}><strong>{batch.kind==='CUSTOMERS'?'Khách hàng':batch.kind==='SERVICES'?'Dịch vụ':'Sản phẩm'}</strong> · Thêm {batch.counts.created}, bỏ qua {batch.counts.skipped}<small>{date(batch.committedAt)} · Lô {batch.id}</small></li>)}</ul>:<p>Chưa có lô nhập hoàn tất.</p>}</section></>:<p role="status">{error||'Đang tải dữ liệu spa…'}</p>}
    </section>}
    {selectedSpaId&&section==='activity'&&<section className="panel panel-padded" id="platform-panel-activity" role="tabpanel" aria-labelledby="platform-tab-activity"><h2>Hoạt động gần đây</h2><p>Tối đa 12 thao tác quản trị mới nhất của spa này.</p>{detail?<ActivityList rows={detail.activity}/>:<p>{error||'Đang tải…'}</p>}</section>}
    {!selectedSpaId&&<section className="panel panel-padded platform-global-activity"><h2>Hoạt động gần đây</h2><p>Các thao tác quản trị đã được ghi nhận.</p>{overview?<ActivityList rows={overview.activity}/>:<p>{overviewError||'Đang tải hoạt động…'}</p>}</section>}
    <footer className="platform-footer">SpaCare · Quản trị nền tảng <span>Tiếng Việt · Giờ Việt Nam</span></footer></div>
  </main>;
}
