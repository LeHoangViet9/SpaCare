import type {ClientSession} from 'mongoose';
import {Payroll} from './models';
import {ensure,spaDay} from './rules';
import {monthBounds} from './payroll-rules';

// New sales ledger entries must remain payable/adjustable after this month's
// payroll is settled. Never mutate or strand a delta in APPROVED/PAID snapshots.
export async function openCommissionEarnedAt(spaId:string,staffId:unknown,session:ClientSession,now=new Date()):Promise<Date> {
  let month=spaDay(now).slice(0,7);
  for(let i=0;i<120;i++) {
    if(!await Payroll.exists({spaId,staffId,month,status:{$in:['APPROVED','PAID']}}).session(session))
      return month===spaDay(now).slice(0,7)?now:monthBounds(month).start;
    month=spaDay(monthBounds(month).end).slice(0,7);
  }
  ensure(false,'Không tìm thấy kỳ lương mở cho hoa hồng bán hàng.',409);
}
