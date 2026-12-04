'use client';
import { formatCurrency } from '@/lib/currency';
import AttendanceDialog from './attendance-dialog';
import SalaryTable from './salary-table';
import PdfExport from './pdf-export';
import { useEffect, useState } from 'react';
type Row = Record<string, any>;
type Field = { key: string; label: string; type?: string; min?: number; step?: number; max?: number; optional?: boolean; options?: [string, string][]; hint?: string };
const money = formatCurrency;
const status: Record<string, string> = { DRAFT: 'Bản nháp', APPROVED: 'Đã duyệt', PAID: 'Đã chi' };
export default function PayrollPanel({ user, section, today, refreshKey, onOpen, onInvoice }: {
  user: Row; section: 'salary' | 'commission'; today: string; refreshKey: unknown;
  onOpen: (title: string, action: string, fields: Field[], defaults?: Row, description?: string) => void;
  onInvoice: (id: string) => void;
}) {
  const owner = user.role === 'OWNER';
  const [attendanceRecord,setAttendanceRecord]=useState<Row|null>(null);
  const [month, setMonth] = useState(today.slice(0, 7));
  const [employee, setEmployee] = useState('');
  const [page, setPage] = useState(1);
  const [leavePage, setLeavePage] = useState(1);
  const [workPage,setWorkPage] = useState(1);
  const [data, setData] = useState<Row | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [serviceSearch, setServiceSearch] = useState('');
  const [servicePage, setServicePage] = useState(1);
  useEffect(() => {
    const refresh = () => { if (document.visibilityState === 'visible') setRetry(value => value + 1); };
    const timer = window.setInterval(refresh, 30000);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);
  const query = new URLSearchParams({ month, employee, view: section, page: String(page), leavePage: String(leavePage), workPage:String(workPage) }).toString();
  useEffect(() => {
    const controller = new AbortController(); setLoading(true); setError('');
    fetch('/api/payroll?' + query, { signal: controller.signal, cache: 'no-store' }).then(async r => { const body = await r.json(); if (!r.ok) throw new Error(body.error); return body; })
      .then(result => { if (!controller.signal.aborted) { setData(result); setLoading(false); } }).catch(e => { if (!controller.signal.aborted) { setError(e.message); setLoading(false); } });
    return () => controller.abort();
  }, [query, refreshKey, retry]);
  useEffect(() => { setEmployee(''); setPage(1); setLeavePage(1); setWorkPage(1); }, [section]);
  const people: Row[] = (data?.people || []).filter((p: Row) => section === 'commission' || p.role === 'STAFF');
  const numberField = (key: string, label: string): Field => ({ key, label, type: 'number', min: 0, max: 1_000_000_000_000 });
  const services: Row[] = data?.services || [];
  const filteredServices = services.filter(s => s.name.toLocaleLowerCase('vi').includes(serviceSearch.trim().toLocaleLowerCase('vi')));
  const configPage = Math.min(servicePage, Math.max(1, Math.ceil(filteredServices.length / 10)));
  function configureCommission(service?: Row) {
    onOpen(service ? 'Sửa hoa hồng dịch vụ' : 'Tạo hoa hồng dịch vụ', 'setServiceCommission', [
      { key: 'serviceId', label: 'Dịch vụ', options: services.map(s => [s._id, s.name + (s.active ? '' : ' (đã ngừng)')]) },
      numberField('commission', 'Hoa hồng cố định / lần thực hiện (VNĐ)'),
    ], { serviceId: service?._id || '', commission: service?.commission ?? 0 }, 'Ví dụ: Gội đầu 10.000đ, Nặn mụn 20.000đ. Mỗi dịch vụ có một mức cố định, dùng chung cho nhân viên thực hiện. Không đổi khoản hoa hồng đã ghi nhận hoặc snapshot trên hóa đơn đã tạo.');
  }
  function editPayroll(person: Row, record?: Row) {
    onOpen(record ? 'Cập nhật bảng lương nháp' : 'Lập bảng lương tháng', 'savePayroll', [numberField('baseSalary', 'Lương cơ bản tháng (VNĐ)'), {...numberField('bonus', 'Thưởng / phụ cấp thêm (chưa gồm hoa hồng) (VNĐ)'),optional:true}, {...numberField('deductions', 'Phạt / khấu trừ (VNĐ)'),optional:true}, {...numberField('advance','Tạm ứng đã nhận (VNĐ)'),optional:true}, { key: 'note', label: 'Lý do thưởng / khấu trừ', optional: true }],
      { ...(record ? { id: record._id } : {}), staffId: person._id, month, advance:record?.advance || 0, attendanceConfirmed:record?.attendanceConfirmed || false, baseSalary: record?.baseSalary ?? person.baseSalary ?? 0, bonus: record?.bonus || 0, deductions: record?.deductions || 0, note: record?.note || '' },
      `${person.name} · ${month}`);
  }
  function pay(record: Row) {
    onOpen('Ghi nhận chi lương', 'payPayroll', [
      { key: 'method', label: 'Phương thức chi', options: [['CASH', 'Tiền mặt'], ['BANK_TRANSFER', 'Chuyển khoản']] },
      { key: 'receivedConfirmation', label: 'Đã thực chi / chuyển tiền cho nhân viên', type: 'checkbox' },
      { key: 'transferReference', label: 'Tham chiếu chuyển khoản (nếu có)', optional: true }, { key: 'note', label: 'Ghi chú chi lương', optional: true },
    ], { id: record._id, method: 'CASH' }, `${record.staffName} · ${record.month} · ${money(record.total)}. Số tiền lấy từ bảng đã duyệt; chi thực tế mới ghi sổ. Khoản dương cần sổ hôm nay đang mở.`);
  }
  return <div className={section === 'salary' ? 'payroll-workspace panel salary-frame' : 'payroll-workspace'}>
    {section === 'salary' && <div className="section-head"><h3>Bảng lương tháng {month.slice(5)}/{month.slice(0,4)}</h3><span className="badge">{loading ? '…' : `${data?.total || 0} nhân viên`}</span></div>}
    <section className="list-filters"><div className="filter-controls"><label>Tháng<input type="month" value={month} required onChange={e => { if (e.target.value) { setMonth(e.target.value); setPage(1); setLeavePage(1); setWorkPage(1); } }} /></label>
      {owner && <label>Nhân viên<select value={employee} onChange={e => { setEmployee(e.target.value); setPage(1); setLeavePage(1); setWorkPage(1); }}><option value="">Tất cả</option>{people.map(p => <option key={p._id} value={p._id}>{p.name}{p.role === 'OWNER' ? ' (Chủ spa)' : ''}{p.active ? '' : ' (đã ngừng)'}</option>)}</select></label>}
      {owner && section === 'commission' && <button type="button" aria-pressed={employee === user.id} onClick={() => { setEmployee(user.id); setPage(1); }}>Hoa hồng của tôi</button>}
    </div>{section === 'commission' && <PdfExport endpoint={'/api/payroll/export?' + new URLSearchParams({ month, employee }).toString()} />}</section>
    {error && <div className="alert error" role="alert">{error} <button onClick={() => setRetry(n => n + 1)}>Thử lại</button></div>}
    {section === 'commission' && <div className="profile-summary"><div><small>Hoa hồng dịch vụ</small><strong>{loading ? "…" : money(data?.summary.serviceCommission)}</strong></div><div><small>Hoa hồng bán hàng 5%</small><strong>{loading ? "…" : money(data?.summary.saleCommission)}</strong></div><div><small>Hoa hồng trong tháng</small><strong>{loading ? '…' : money(data?.summary.commission)}</strong></div><div><small>Ca / buổi dịch vụ ghi nhận</small><strong>{loading ? '…' : data?.summary.sessions || 0}</strong></div><div><small>Chưa chốt lương (gồm nháp)</small><strong>{loading ? '…' : money(data?.summary.unsettled)}</strong></div></div>}
    <section className={section === 'salary' ? 'salary-frame-content' : 'panel panel-padded'}>{section !== 'salary' && <h3>Chi tiết hoa hồng</h3>}
      {loading ? <p role="status">Đang tải…</p> : !data?.rows.length ? <p>{section === 'salary' ? 'Chưa có nhân viên phù hợp trong tháng này.' : 'Chưa có bản ghi trong tháng này.'}</p> : section === 'salary' ? <SalaryTable rows={data.rows} owner={owner}
        onEdit={r => editPayroll(people.find(p => p._id === r.staffId) || { _id: r.staffId, name: r.staffName }, r.status === 'NOT_CREATED' ? undefined : r)}
        onAttendance={setAttendanceRecord} canCreate={month <= today.slice(0,7)}
        renderSettings={r=>{const p=people.find(p=>p._id===r.staffId) || {_id:r.staffId,name:r.staffName,baseSalary:r.baseSalary};return owner ? <details className="salary-row-settings"><summary>Cài đặt</summary><div className="actions"><button disabled={loading} onClick={() => onOpen('Cài lương cơ bản', 'setStaffSalary', [numberField('baseSalary', 'Lương cơ bản / tháng (VNĐ)')], { staffId: p._id, baseSalary: p.baseSalary ?? 0 }, p.name + '. Chỉ áp dụng cấu hình, không sửa bảng lương đã lập.')}>Cài lương</button><button disabled={loading} onClick={()=>onOpen('Cấu hình lương lịch sử','setSalaryPolicy',[
 {key:'standardDays',label:'Ngày công chuẩn / tháng',type:'number',min:1,max:31,step:0.5},
 {key:'paidLeaveDays',label:'Hạn mức ngày nghỉ hưởng lương / tháng',type:'number',min:0,max:31,step:0.5},
 {key:'mode',label:'Cách tính lương',options:[['NONE','Lương tháng, không tự khấu trừ'],['DAILY','Theo ngày công (cấu hình lịch sử)']]},
],{staffId:p._id,...(p.salaryPolicy || {standardDays:26,paidLeaveDays:0,mode:'NONE'})},'Các giá trị ban đầu chỉ là gợi ý. Chủ spa lưu mới áp dụng. Luồng mới chỉ ghi nghỉ và giữ lương tháng. Công thức DAILY cũ dựa vào ngày công, chưa áp dụng thành công thức giảm chỉ theo ngày nghỉ; chủ spa đối soát khấu trừ có lý do khi chốt kỳ.')}>Chính sách lương</button></div></details>:null;}}
        onApprove={r => onOpen('Duyệt bảng lương', 'approvePayroll', [], { id: r._id, expectedTotal: r.total }, `${r.staffName} · ${r.month} · ${money(r.total)}. Bao gồm hoa hồng trong bảng. Duyệt khóa số liệu; chưa ghi chi tiền.`)}
        onPay={pay} /> : <div className="payroll-records commission-records">{data.rows.map((r: Row) => {
          const product = r.category === 'PRODUCT_SALE', sale = product || r.category === 'PACKAGE_SALE';
          const adjusted = ['PRODUCT_INVOICE_ADJUSTMENT','INVOICE_ADJUSTMENT'].includes(r.sourceType);
          const kind = product ? 'Bán sản phẩm' : r.category === 'PACKAGE_SALE' ? 'Bán gói' : r.sourceType === 'TREATMENT_USE' ? 'Buổi liệu trình' : 'Dịch vụ lẻ';
          const payrollState = r.payrollId ? 'settled' : r.inDraft ? 'draft' : 'pending';
          return <article key={r._id} className="payroll-record commission-record">
            <header className="commission-record-heading"><h4>{(product ? r.productItems?.map((p:Row)=>p.name).join(' + ') : r.serviceName) || 'Chưa ghi nhận tên'}</h4><strong className={`commission-amount ${r.amount<0?'negative':'positive'}`} aria-label="Tiền hoa hồng">{money(r.amount)}</strong></header>
            <div className="commission-kind">{kind}{adjusted && ' · Điều chỉnh hóa đơn'}{sale && <span> · {r.shareCount>1 ? `Quỹ 5% · Chia đều ${r.shareCount} người` : 'Tỷ lệ: 5%'}</span>}</div>
            <dl className="commission-record-meta">
              <div><dt>Người nhận</dt><dd>{r.staffName || 'Chưa ghi nhận'}</dd></div>
              <div><dt>Khách hàng</dt><dd>{r.customerName || 'Chưa ghi nhận'}{r.customerPhone && <span className="commission-customer-phone"> · {r.customerPhone}</span>}</dd></div>
              <div className="commission-record-time"><dt>Thời điểm ghi nhận</dt><dd><time dateTime={r.earnedAt}>{new Date(r.earnedAt).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}</time></dd></div>
            </dl>
            <footer className="commission-record-footer">
              <span className={`badge commission-payroll-badge ${payrollState}`}>{r.payrollId ? `${status[r.payrollStatus] || 'Đã vào bảng lương'}${r.payrollMonth ? ' · '+r.payrollMonth : ''}` : r.inDraft ? 'Đã có trong bản nháp · Chưa chốt lương' : 'Chưa được ghi nhận trong bảng lương'}</span>
              {r.invoiceId && <button type="button" onClick={() => onInvoice(r.invoiceId)}>Xem hóa đơn</button>}
            </footer>
          </article>;
        })}</div>}
      {!loading && data && data.total > 10 && <div className="table-pagination"><button disabled={data.page <= 1} onClick={() => setPage(data.page - 1)}>Trước</button><span>Trang {data.page}/{Math.ceil(data.total / 10)}</span><button disabled={data.page * 10 >= data.total} onClick={() => setPage(data.page + 1)}>Sau</button></div>}
    </section>
    {section === 'salary' && attendanceRecord && <AttendanceDialog person={attendanceRecord} month={month} today={today} user={user} refreshKey={refreshKey} onClose={()=>setAttendanceRecord(null)} onOpen={onOpen} />}
    {owner && section === 'commission' && <section className="panel payroll-config">
      <div className="section-head"><h3>Hoa hồng theo dịch vụ</h3><button className="primary" disabled={loading || !services.length} onClick={() => configureCommission()}>＋ Tạo hoa hồng</button></div>
      <label><strong>Tìm dịch vụ</strong><input type="search" placeholder="Nhập tên dịch vụ" value={serviceSearch} onChange={e => { setServiceSearch(e.target.value); setServicePage(1); }} /></label>
      {!loading && !services.length && <p>Chưa có dịch vụ. <a href="/workspace/services">Thêm dịch vụ</a> trước khi cài hoa hồng.</p>}
      {!loading && services.length > 0 && !filteredServices.length && <p>Không tìm thấy dịch vụ.</p>}
      <div className="payroll-people">{filteredServices.slice((configPage - 1) * 10, configPage * 10).map(s => <article key={s._id}><div><strong>{s.name}</strong><p>{money(s.commission)} / lần{s.active ? '' : ' · Đã ngừng'}</p></div><button disabled={loading} onClick={() => configureCommission(s)}>Sửa hoa hồng</button></article>)}</div>
      {filteredServices.length > 10 && <div className="customer-picker-pages"><button disabled={configPage <= 1} onClick={() => setServicePage(configPage - 1)}>Trước</button><span>Trang {configPage}/{Math.ceil(filteredServices.length / 10)}</span><button disabled={configPage * 10 >= filteredServices.length} onClick={() => setServicePage(configPage + 1)}>Sau</button></div>}
    </section>}
  </div>;
}
