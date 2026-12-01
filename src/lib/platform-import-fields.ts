export type ImportKind='CUSTOMERS'|'SERVICES'|'PRODUCTS';
export const importFields={
  CUSTOMERS:[['name','Họ và tên',true],['phone','Số điện thoại',false],['notes','Ghi chú',false]],
  SERVICES:[['name','Tên dịch vụ',true],['category','Nhóm dịch vụ',false],['price','Giá bán (VNĐ)',true],['commission','Hoa hồng cố định (VNĐ)',false],['duration','Thời lượng (phút)',false]],
  PRODUCTS:[['name','Tên sản phẩm',true],['sku','Mã sản phẩm',true],['sizeMl','Dung tích (ml)',true],['price','Giá bán (VNĐ)',true],['description','Mô tả',false],['origin','Xuất xứ',false],['minStock','Ngưỡng tồn tối thiểu',false]],
} as const;
