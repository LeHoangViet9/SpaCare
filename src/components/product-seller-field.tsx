'use client';

type Person={_id:string;name:string;role:string;active:boolean};
type User={id?:string;_id?:string;role:string;cashier?:boolean};

export default function ProductSellerField({people,user,value,onChange,disabled}:{
  people:Person[];user:User;value:string;onChange:(id:string)=>void;disabled?:boolean;
}) {
  const actorId=user.id||user._id;
  const canChooseOthers=user.role==='OWNER'||user.cashier===true;
  const options=people.filter(person=>person.active&&['OWNER','STAFF'].includes(person.role)&&
    (canChooseOthers||person._id===actorId));
  return <label>Nhân viên bán sản phẩm<select name="productSellerId" aria-label="Nhân viên bán sản phẩm" required disabled={disabled}
    value={options.some(person=>person._id===value)?value:''} onChange={event=>onChange(event.target.value)}>
    <option value="">Chọn nhân viên bán sản phẩm…</option>
    {options.map(person=><option key={person._id} value={person._id}>{person.name}</option>)}
  </select><small>Người nhận hoa hồng bán sản phẩm 5%.</small></label>;
}
