import type {ClientSession} from 'mongoose';
import {type CommissionRows, settledCommissionLedgerIdSet, settledStaffPayrollMonths} from './commission-settlement';
import {monthBounds} from './payroll-rules';
import {ensure, spaDay} from './rules';

// Unsettled commissions follow the invoice business date rather than skipping
// months solely because an APPROVED/PAID payroll record exists for that month.
export async function openCommissionEarnedAt(_spaId:string,_staffId:unknown,_session:ClientSession,now=new Date()):Promise<Date> {
  return now;
}

export async function nextOpenPayrollMonth(
  spaId:string,
  staffId:unknown,
  preferredMonth:string,
  session:ClientSession,
):Promise<string> {
  const settledMonths=await settledStaffPayrollMonths({spaId},staffId,session);
  let month=preferredMonth;
  for(let i=0;i<120&&settledMonths.has(month);i++){
    month=spaDay(monthBounds(month).end).slice(0,7);
  }
  ensure(!settledMonths.has(month),'Không tìm thấy kỳ lương mở cho điều chỉnh.',409);
  return month;
}

/**
 * Keeps new commissions on the invoice business date, while routing adjustments
 * for ledgers already settled in an APPROVED/PAID snapshot to the next open period.
 */
export async function openAdjustedCommissionEarnedAt(
  spaId:string,
  staffId:unknown,
  rows:Partial<CommissionRows>,
  session:ClientSession,
  businessDate=new Date(),
):Promise<Date> {
  const hasRows=Object.values(rows).some(list=>list&&list.length>0);
  if(!hasRows)return businessDate;
  const settledIds=await settledCommissionLedgerIdSet({spaId},{
    commission:rows.commission||[],
    invoiceLineCommission:rows.invoiceLineCommission||[],
    saleCommission:rows.saleCommission||[],
    sharedSaleCommission:rows.sharedSaleCommission||[],
  },session);
  if(!settledIds.size)return businessDate;
  const preferredMonth=spaDay(businessDate).slice(0,7);
  const openMonth=await nextOpenPayrollMonth(spaId,staffId,preferredMonth,session);
  return openMonth===preferredMonth?businessDate:monthBounds(openMonth).start;
}
