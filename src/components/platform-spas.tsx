'use client';
import { useEffect, useRef, useState } from 'react';
import PasswordInput from './password-input';
type Owner = { id: string; name: string; email: string; phone: string; active: boolean; updatedAt: string | null };
type Spa = { id: string; name: string; slug: string; active: boolean; publicEnabled: boolean; owners: Owner[] };
export default function PlatformSpas() {
  const [rows, setRows] = useState<Spa[]>([]), [total, setTotal] = useState(0), [page, setPage] = useState(1);
  const [search, setSearch] = useState(''), [status, setStatus] = useState('all'), [refresh, setRefresh] = useState(0);
  const [error, setError] = useState(''), [message, setMessage] = useState(''), [busy, setBusy] = useState(false), [loading, setLoading] = useState(true);
  const [edit, setEdit] = useState<Spa | 'new' | null>(null), [ownerEdit, setOwnerEdit] = useState<{ spa: Spa; owner: Owner } | null>(null);
  const request = useRef<{ payload: string; key: string } | null>(null);
  useEffect(() => {
    const controller = new AbortController(); setLoading(true); setError('');
    const timer = setTimeout(async () => {
      try {
        const response = await fetch('/api/platform/spas?' + new URLSearchParams({ search, status, page: String(page) }), { cache: 'no-store', signal: controller.signal });
        const result = await response.json(); if (!response.ok) throw new Error(result.error);
        setRows(result.rows); setTotal(result.total);
      } catch (error) { if (!controller.signal.aborted) { setRows([]); setError((error as Error).message); } }
      finally { if (!controller.signal.aborted) setLoading(false); }
    }, 180);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [search, status, page, refresh]);
  async function mutate(action: string, data: unknown) {
    if (busy) return; setBusy(true); setError(''); setMessage('');
    const payload = JSON.stringify({ action, data });
    if (request.current?.payload !== payload) request.current = { payload, key: crypto.randomUUID() };
    try {
      const response = await fetch('/api/platform/spas', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': request.current!.key }, body: payload });
      const result = await response.json(); if (!response.ok) throw new Error(result.error || 'Không lưu được thay đổi.');
      request.current = null; setEdit(null); setOwnerEdit(null); setMessage('Đã lưu thay đổi.'); setRefresh(value => value + 1);
    } catch (error) { setError((error as Error).message); }
    finally { setBusy(false); }
  }
  const loginFields = (owner?: Owner) => <>
    <label>Tên OWNER<input name="ownerName" required minLength={2} maxLength={100} defaultValue={owner?.name}/></label>
    <label>Email OWNER<input name="email" type="email" maxLength={254} defaultValue={owner?.email}/></label>
    <label>Số điện thoại OWNER<input name="phone" type="tel" maxLength={20} defaultValue={owner?.phone}/></label>
    <p>Cần ít nhất email hoặc số điện thoại để đăng nhập.</p>
  </>;
  return <main className="platform-admin">
    <header className="section-head"><div><h1>Quản trị Spa</h1><p>Khu vực quản trị nền tảng SpaCare</p></div><div className="actions">
      <button className="primary" disabled={busy} onClick={() => { setOwnerEdit(null); setEdit('new'); }}>Tạo spa</button>
      <button disabled={busy} onClick={async () => { const response = await fetch('/api/platform/logout', { method: 'POST' }); if (response.ok) window.location.assign('/platform/login'); else setError('Không thể đăng xuất.'); }}>Đăng xuất</button>
    </div></header>
    <section className="panel panel-padded"><div className="filter-controls">
      <label>Tìm spa<input type="search" value={search} maxLength={100} onChange={event => { setSearch(event.target.value); setPage(1); }}/></label>
      <label>Trạng thái<select value={status} onChange={event => { setStatus(event.target.value); setPage(1); }}><option value="all">Tất cả</option><option value="active">Đang hoạt động</option><option value="suspended">Tạm ngưng</option></select></label>
    </div><p>{total} spa</p>
    {error && <p role="alert" className="negative">{error}</p>}{message && <p role="status">{message}</p>}
    {loading ? <p role="status">Đang tải…</p> : rows.map(spa => <article className="platform-spa" key={spa.id}>
      <div className="section-head"><div><h2>{spa.name}</h2><p>Slug: {spa.slug || 'Chưa thiết lập'}</p></div><span className={'badge ' + (spa.active ? 'badge-ok' : 'badge-warning')}>{spa.active ? 'Đang hoạt động' : 'Tạm ngưng'}</span></div>
      <p>Trang công khai: {spa.publicEnabled ? 'Đã bật' : 'Đã tắt'}</p>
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
    <div className="actions"><button disabled={busy || loading || page <= 1} onClick={() => setPage(value => value - 1)}>Trước</button><span>Trang {page}</span><button disabled={busy || loading || page * 20 >= total} onClick={() => setPage(value => value + 1)}>Sau</button></div>
    </section>
    {edit && <section className="panel panel-padded"><h2>{edit === 'new' ? 'Tạo spa và OWNER' : 'Sửa thông tin spa'}</h2>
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
    {ownerEdit && <section className="panel panel-padded"><h2>Sửa OWNER · {ownerEdit.spa.name}</h2>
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
  </main>;
}
