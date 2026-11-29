'use client';
import { Fragment, useState, type ReactNode } from 'react';
import {unpaidLeaveWarning} from '@/lib/leave-rules';
import { formatCurrency as money } from '@/lib/currency';
type Row = Record<string, any>;
const statuses: Record<string,string> = { DRAFT:'Bản nháp', APPROVED:'Chờ chi', PAID:'Đã chi', NOT_CREATED:'Chưa tính lương' };
export default function SalaryTable({rows,owner,onEdit,onApprove,onPay,onAttendance,renderSettings,canCreate=true}: {
 rows:Row[];owner:boolean;onAttendance?:(row:Row)=>void;renderSettings?:(row:Row)=>ReactNode;canCreate?:boolean;onEdit:(row:Row)=>void;onApprove:(row:Row)=>void;onPay:(row:Row)=>void;
}) {
 const [expanded,setExpanded]=useState<string|null>(null);
 const reward=(r:Row)=>r.bonus || 0;
 const actions=(r:Row)=><div className="actions">{r.status==='DRAFT' && (r.currentLeaveStats || r.leaveStats)?.unpaid>0 && <small role="status">{unpaidLeaveWarning}</small>}{onAttendance&&<button type="button" onClick={()=>onAttendance(r)}>Nghỉ phép</button>}{owner&&r.status==='NOT_CREATED'&&<button type="button" className="primary" disabled={!canCreate} onClick={()=>onEdit(r)}>Tính lương tháng</button>}{owner&&r.status==='DRAFT'&&<><button type="button" onClick={()=>onEdit(r)}>Cập nhật nháp</button><button type="button" className="primary" disabled={!!r.needsRecalculation} onClick={()=>onApprove(r)}>Duyệt lương</button></>}{owner&&r.status==='APPROVED'&&<button type="button" className="primary" onClick={()=>onPay(r)}>Ghi nhận chi</button>}{renderSettings?.(r)}{r.status==='PAID'?<small>Đã hoàn tất</small>:!owner?<small>Chỉ xem</small>:null}</div>;
 const headers=['Nhân viên','Lương cơ bản','Ngày nghỉ','Lương tính','HH dịch vụ','HH bán hàng','Tổng hoa hồng','Thưởng / phụ cấp thêm','Phạt / khấu trừ','Tạm ứng','Tổng thực nhận','Trạng thái','Thao tác'];
 return <><div className="salary-mobile"><table className="salary-mobile-table"><thead><tr><th>Nhân viên</th><th>Thưởng thêm</th><th>Phạt</th><th>Thực nhận</th></tr></thead><tbody>{rows.map(r=><Fragment key={r._id}><tr><td><strong>{r.staffName}</strong><small>{statuses[r.status] || r.status}</small><button type="button" aria-expanded={expanded===r._id} aria-controls={'salary-detail-'+r._id} onClick={()=>setExpanded(expanded===r._id?null:r._id)}>{expanded===r._id?'Thu gọn':'Chi tiết'}</button></td><td>{money(reward(r))}{r.status==='NOT_CREATED'&&<small>Tạm tính</small>}</td><td>{r.status==='NOT_CREATED'?'—':money(r.deductions)}</td><td><strong>{r.status==='NOT_CREATED'?'Chưa tính':money(r.total)}</strong></td></tr>{expanded===r._id&&<tr className="salary-mobile-detail"><td colSpan={4} id={'salary-detail-'+r._id}><dl>
 <dt>Lương cơ bản</dt><dd>{r.baseSalary==null?'Chưa cài':money(r.baseSalary)}</dd><dt>Lương tính</dt><dd>{r.status==='NOT_CREATED'?'Chưa tính':money(r.earnedBase ?? r.baseSalary)}</dd>
 <dt>Hoa hồng dịch vụ</dt><dd>{money(r.serviceCommissionTotal ?? r.commissionTotal)}</dd><dt>Hoa hồng bán hàng</dt><dd>{money(r.saleCommissionTotal)}</dd><dt>Tổng hoa hồng</dt><dd>{money(r.commissionTotal ?? ((r.serviceCommissionTotal || 0)+(r.saleCommissionTotal || 0)))}</dd><dt>Thưởng / phụ cấp thêm</dt><dd>{r.status==='NOT_CREATED'?'Chưa nhập':money(r.bonus)}</dd>
 <dt>Phạt / khấu trừ</dt><dd>{r.status==='NOT_CREATED'?'Chưa nhập':money(r.deductions)}</dd><dt>Tạm ứng</dt><dd>{r.status==='NOT_CREATED'?'Chưa nhập':money(r.advance)}</dd><dt>Tiền trừ do nghỉ</dt><dd>{money(r.leaveDeduction || 0)} · Khoản này đã được tính vào lương kỳ này</dd>
 <dt>Nghỉ có phép / không phép</dt><dd>{(r.currentLeaveStats || r.leaveStats)?.permitted || 0} / {(r.currentLeaveStats || r.leaveStats)?.unpermitted || 0} ngày</dd>
 {r.carryoverCount>0&&<><dt>Hoa hồng tồn kỳ trước</dt><dd>{r.carryoverCount} khoản</dd></>}{r.note&&<><dt>Ghi chú</dt><dd>{r.note}</dd></>}{r.paidAt&&<><dt>Đã chi lúc</dt><dd>{new Date(r.paidAt).toLocaleString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh'})}</dd></>}
 </dl>{actions(r)}</td></tr>}</Fragment>)}</tbody></table></div><div className="table-scroll salary-table-scroll" role="region" aria-label="Bảng lương chi tiết, cuộn ngang để xem các cột" tabIndex={0}><table className="salary-table"><caption className="salary-caption">Bảng lương nhân viên theo tháng</caption><thead><tr>{headers.map(h=><th scope="col" key={h}>{h}</th>)}</tr></thead><tbody>{rows.map(r=><tr key={r._id}>
 <td><div className="salary-cell"><strong>{r.staffName}</strong><small>Kỳ {r.month}</small>{r.carryoverCount>0&&<small>Gồm {r.carryoverCount} khoản hoa hồng tồn kỳ trước</small>}{r.note&&<small>Ghi chú: {r.note}</small>}</div></td>
 <td className="salary-money">{r.baseSalary == null ? 'Chưa cài' : money(r.baseSalary)}</td>
 <td><small>Nghỉ có phép: {(r.currentLeaveStats || r.leaveStats)?.permitted || 0} ngày</small><small>Không phép: {(r.currentLeaveStats || r.leaveStats)?.unpermitted || 0} ngày</small></td>
 <td className="salary-money">{r.status==='NOT_CREATED'?'Chưa tính':money(r.earnedBase ?? r.baseSalary)}<small>Tiền trừ do nghỉ: {money(r.leaveDeduction || 0)}<br/>Khoản này đã được tính vào lương kỳ này</small></td>
 <td className="salary-money">{money(r.serviceCommissionTotal ?? r.commissionTotal)}</td><td className="salary-money">{money(r.saleCommissionTotal)}</td>
 <td className="salary-money"><strong>{money(r.commissionTotal ?? ((r.serviceCommissionTotal || 0)+(r.saleCommissionTotal || 0)))}</strong>{r.status==='NOT_CREATED'&&<small>Tạm tính, chưa chốt</small>}</td>
 <td className="salary-money">{r.status==='NOT_CREATED'?'Chưa nhập':money(r.bonus || 0)}<small>Không gồm hoa hồng</small></td><td className="salary-money">{r.status==='NOT_CREATED'?'—':money(r.deductions)}</td><td className="salary-money">{r.status==='NOT_CREATED'?'—':money(r.advance)}</td>
 <td className="salary-money salary-net"><strong>{r.status==='NOT_CREATED'?'Chưa tính':money(r.total)}</strong></td>
 <td><span className={'badge '+String(r.status).toLowerCase()}>{statuses[r.status] || r.status}</span>{r.paidAt&&<small>{new Date(r.paidAt).toLocaleString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh'})}</small>}</td>
 <td className="table-actions">{actions(r)}</td>
 </tr>)}</tbody></table></div></>;
}
