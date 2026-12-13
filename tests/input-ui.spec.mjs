import {test,expect} from '@playwright/test';
import {tsImport} from 'tsx/esm/api';
const {xlsxTemplate:platformTemplate}=await tsImport('../src/lib/platform-xlsx.ts',import.meta.url);

test('platform dashboard shows real empty counts and preserves existing create flow',async({page},testInfo)=>{
 await page.goto('/platform?platformEmpty=1');
 await expect(page.getByRole('heading',{name:'Không gian quản trị spa',exact:true})).toBeVisible();
 await expect(page.locator('.platform-stats article strong').first()).toHaveText('0');
 await expect(page.getByText('Không có spa phù hợp.',{exact:true})).toBeVisible();
 await expect(page.getByText('Chưa có hoạt động quản trị được ghi nhận.',{exact:true})).toBeVisible();
 await page.getByRole('button',{name:'Tạo spa',exact:true}).click();
 await expect(page.getByRole('heading',{name:'Tạo spa và OWNER',exact:true})).toBeVisible();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 await page.screenshot({path:testInfo.outputPath('platform-empty.png'),fullPage:true});
});

test('platform Excel import is bound to chosen spa and requires preview plus exact final confirmation',async({page},testInfo)=>{
 await page.goto('/platform/spas/'+'1'.repeat(24));
 await expect(page.getByRole('heading',{name:'Synthetic Spa Alpha',level:1})).toBeVisible();
 await page.getByRole('tab',{name:'Dữ liệu',exact:true}).click();
 await expect(page.locator('.platform-target')).toContainText('Synthetic Spa Alpha');
 await expect(page.getByRole('link',{name:/Tải mẫu Excel/})).toHaveAttribute('href',`/api/platform/spas/${'1'.repeat(24)}/imports?kind=CUSTOMERS`);
 await page.locator('input[type=file]').setInputFiles({name:'spa-data.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:platformTemplate(['Họ và tên','Số điện thoại'],[['Khách thật','0900000011']])});
 const sheets=page.getByRole('combobox',{name:'Sheet dữ liệu',exact:true});await expect(sheets).toBeVisible();
 await expect(sheets.locator('option')).toHaveCount(2);
 await expect(page.getByRole('combobox',{name:'Ghép Họ và tên',exact:true})).toHaveValue('A');
 expect(await page.evaluate(()=>window.__platformImportRequests.some(row=>row.mode==='commit'))).toBe(false);
 await page.getByRole('button',{name:'Kiểm tra & xem trước',exact:true}).click();
 await expect(page.getByRole('region',{name:'Bản xem trước dữ liệu'})).toContainText('1 bản ghi mới');
 await expect(page.getByRole('region',{name:'Bản xem trước dữ liệu'})).toContainText('1 trùng / bỏ qua');
 const confirm=page.getByRole('button',{name:'Xác nhận nhập 1 bản ghi',exact:true});await expect(confirm).toBeDisabled();
 await page.getByLabel('Nhập đúng tên spa để xác nhận').fill('Spa khác');await expect(confirm).toBeDisabled();
 await page.getByLabel('Nhập đúng tên spa để xác nhận').fill('Synthetic Spa Alpha');await expect(confirm).toBeEnabled();
 await page.screenshot({path:testInfo.outputPath('platform-import-preview.png'),fullPage:true});
 await confirm.click();
 await expect(page.getByRole('status')).toContainText('Đã nhập 1 bản ghi vào Synthetic Spa Alpha');
 await expect(page.locator('.platform-batch-history')).toContainText('Thêm 1, bỏ qua 1');
 const requests=await page.evaluate(()=>window.__platformImportRequests);expect(requests.filter(row=>row.mode==='commit')).toHaveLength(1);
 expect(requests.find(row=>row.mode==='preview').url).toBe(`/api/platform/spas/${'1'.repeat(24)}/imports`);
 expect(requests.find(row=>row.mode==='commit').body.targetSpaId).toBeUndefined();
 await page.getByRole('tab',{name:'Hoạt động',exact:true}).click();
 await expect(page.getByText('Chưa có hoạt động quản trị được ghi nhận.',{exact:true})).toBeVisible();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

test('customer form accepts an empty phone without requiring an identity', async ({page}) => {
 await page.goto('/workspace/customers');
 await page.getByRole('button',{name:'＋ Thêm khách hàng',exact:true}).click();
 const phone=page.getByLabel('Số điện thoại (không bắt buộc)',{exact:true});
 await expect(phone).toBeVisible();
 expect(await phone.evaluate(input=>input.required)).toBe(false);
 await page.getByRole('textbox',{name:'Họ và tên',exact:true}).fill('Khách không có điện thoại');
 await phone.fill('   ');
 expect(await phone.evaluate(input=>input.form.checkValidity())).toBe(true);
 await page.getByRole('button',{name:'Lưu thông tin',exact:true}).click();
 await expect(phone).toHaveCount(0);
});

test('per-line people: distinct product sellers and both ordered performers survive the cashier payload',async({page})=>{
 await page.goto('/repeated-services?multiPeople=1');
 await page.getByRole('button',{name:/Nhóm QA.*1 dịch vụ/}).click();
 await page.getByRole('button',{name:/^Massage nhóm/}).click();
 const service=page.locator('.cashier-service-line').first();
 await service.getByRole('button',{name:/Chọn kĩ thuật viên/}).click();
 await service.getByRole('checkbox',{name:'Kỹ thuật viên Bình'}).check();
 await service.getByRole('checkbox',{name:'Kỹ thuật viên An'}).check();
 await page.getByRole('button',{name:'Sản phẩm',exact:true}).click();
 await page.getByRole('button',{name:/^Dầu gội QA/}).click();
 await page.getByRole('button',{name:/^Kem dưỡng QA/}).click();
 const sellers=page.getByRole('combobox',{name:'Nhân viên bán sản phẩm',exact:true});
 await expect(sellers).toHaveCount(2);
 await sellers.nth(0).selectOption('1'.repeat(24));await sellers.nth(1).selectOption('2'.repeat(24));
 await page.getByRole('button',{name:'Lưu toàn bộ giỏ'}).click();
 const saved=JSON.parse(await page.locator('#saved-cashier').textContent());
 expect(saved.values.additionalProducts.map(row=>row.productSellerId)).toEqual(['1'.repeat(24),'2'.repeat(24)]);
 expect(saved.values.items[0].performerIds).toEqual(['2'.repeat(24),'1'.repeat(24)]);
 expect(saved.values.items[0].performerId).toBe('2'.repeat(24));
});

test('per-line people: invoice details show both performers and the seller beside each product',async({page})=>{
 await page.goto('/invoice-detail?multiPeople=1');
 await expect(page.locator('.invoice-service-lines').first()).toContainText('Kỹ thuật viên: Thư, Quỳnh');
 const lines=page.locator('.invoice-product-lines p');
 await expect(lines.nth(0)).toContainText('Dầu gội QA');await expect(lines.nth(0)).toContainText('Người bán: Kỹ thuật viên An');
 await expect(lines.nth(1)).toContainText('Kem dưỡng QA');await expect(lines.nth(1)).toContainText('Người bán: Kỹ thuật viên Bình');
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

test('per-line people: edit form retains each seller and both performers and updates the intended line',async({page})=>{
 await page.goto('/line-edit');
 const service=page.getByRole('group',{name:'Dịch vụ 1',exact:true});
 await expect(service.getByRole('combobox',{name:'Kỹ thuật viên',exact:true})).toHaveValue('1'.repeat(24));
 await expect(service.getByRole('combobox',{name:'Kỹ thuật viên cùng thực hiện',exact:true})).toHaveValue('2'.repeat(24));
 const products=page.getByRole('combobox',{name:'Người bán sản phẩm',exact:true});
 await expect(products.nth(0)).toHaveValue('1'.repeat(24));await expect(products.nth(1)).toHaveValue('2'.repeat(24));
 await products.nth(0).selectOption('2'.repeat(24));
 await service.getByRole('combobox',{name:'Kỹ thuật viên cùng thực hiện',exact:true}).selectOption('');
 const saved=JSON.parse(await page.locator('#saved-line-edit').textContent());
 expect(saved.productItems.map(row=>row.productSellerId)).toEqual(['2'.repeat(24),'2'.repeat(24)]);
 expect(saved.serviceItems[0].performerIds).toEqual(['1'.repeat(24)]);
});
import { randomUUID } from 'node:crypto';

test('platform administration provisions privately and edits, suspends and revokes only the selected spa owner',async({page})=>{
 await page.goto('/platform');
 await expect(page.getByRole('heading',{name:'Synthetic Spa Alpha',exact:true})).toBeVisible();
 await page.getByRole('button',{name:'Tạo spa',exact:true}).click();
 await page.getByLabel('Tên spa',{exact:true}).fill('Synthetic Spa Beta');
 await page.getByLabel('Slug',{exact:true}).fill('synthetic-beta');
 await expect(page.getByLabel('Bật trang công khai')).not.toBeChecked();
 await page.getByLabel('Tên OWNER',{exact:true}).fill('Synthetic Owner Beta');
 await page.getByLabel('Email OWNER',{exact:true}).fill('beta@example.test');
 await page.getByLabel('Mật khẩu ban đầu').fill(randomUUID());
 await page.getByRole('button',{name:'Lưu spa',exact:true}).click();
 const beta=page.locator('.platform-spa').filter({has:page.getByRole('heading',{name:'Synthetic Spa Beta',exact:true})});
 await expect(beta).toBeVisible(); await expect(beta).toContainText('Synthetic Owner Beta');
 page.on('dialog',dialog=>dialog.accept());
 await beta.getByRole('button',{name:'Tạm ngưng',exact:true}).click();
 await expect(beta.locator('.badge')).toHaveText('Tạm ngưng');
 await beta.getByRole('button',{name:'Kích hoạt lại',exact:true}).click();
 await expect(beta.locator('.badge')).toHaveText('Đang hoạt động');
 await beta.getByRole('button',{name:'Sửa spa',exact:true}).click();
 await page.getByLabel('Slug',{exact:true}).fill('synthetic-beta-renamed');
 await page.getByRole('button',{name:'Lưu spa',exact:true}).click();
 await expect(beta).toContainText('synthetic-beta-renamed');
 await beta.getByRole('button',{name:'Sửa OWNER',exact:true}).click();
 await page.getByLabel('Tên OWNER',{exact:true}).fill('Updated Owner Beta');
 await expect(page.getByLabel('Tài khoản hoạt động',{exact:true})).toHaveCount(0);
 await page.getByRole('button',{name:'Lưu OWNER',exact:true}).click();
 await expect(beta).toContainText('Updated Owner Beta');
 await beta.getByRole('button',{name:'Vô hiệu hóa OWNER',exact:true}).click();
 await expect(beta.getByRole('button',{name:'Kích hoạt OWNER',exact:true})).toBeVisible();
 await beta.getByRole('button',{name:'Thu hồi phiên',exact:true}).click();
 await expect.poll(()=>page.evaluate(()=>window.__platformRequests.filter(row=>row.action==='revokeOwnerSessions').length)).toBe(1);
 const commands=await page.evaluate(()=>window.__platformRequests);
 expect(commands[0].data.publicEnabled).toBe(false); expect(commands[0].data.owner.role).toBeUndefined();
 for(const row of commands.slice(1))expect(row.data.spaId).toBe('3'.repeat(24));
 expect(commands.find(row=>row.action==='updateOwner').data.ownerId).toBe('4'.repeat(24));
 expect(commands.find(row=>row.action==='updateOwner').data.active).toBeUndefined();
 expect(commands.find(row=>row.action==='setOwnerStatus').data.expectedUpdatedAt).toBeTruthy();
 await page.getByLabel('Tìm spa',{exact:true}).fill('Alpha');
 await expect(page.locator('.platform-spa')).toHaveCount(1); await expect(page.locator('.platform-spa')).toContainText('Synthetic Owner Alpha');
 await page.getByLabel('Trạng thái').selectOption('suspended');
 await expect(page.getByText('Không có spa phù hợp.',{exact:true})).toBeVisible();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

test('stale owner profile form reports conflict and never submits an active flag',async({page})=>{
 await page.goto('/platform');
 await page.getByRole('button',{name:'Sửa OWNER',exact:true}).click();
 await page.getByLabel('Tên OWNER',{exact:true}).fill('Stale owner edit');
 await page.evaluate(()=>window.__disableOwnerExternally());
 page.on('dialog',dialog=>dialog.accept());
 await page.getByRole('button',{name:'Lưu OWNER',exact:true}).click();
 await expect(page.getByRole('alert')).toContainText('Thông tin OWNER đã thay đổi');
 const command=await page.evaluate(()=>window.__platformRequests.at(-1));
 expect(command.data.active).toBeUndefined();expect(command.data.expectedUpdatedAt).toBe('2026-10-23T00:00:00.000Z');
});

test('platform provisioning keeps the form after failure and retries with the same idempotency key',async({page})=>{
 await page.goto('/platform?platformFailure=1');
 await page.getByRole('button',{name:'Tạo spa',exact:true}).click();
 await page.getByLabel('Tên spa',{exact:true}).fill('Synthetic retry spa');
 await page.getByLabel('Slug',{exact:true}).fill('synthetic-retry');
 await page.getByLabel('Tên OWNER',{exact:true}).fill('Synthetic retry owner');
 await page.getByLabel('Email OWNER',{exact:true}).fill('retry@example.test');
 await page.getByLabel('Mật khẩu ban đầu').fill(randomUUID());
 await page.getByRole('button',{name:'Lưu spa',exact:true}).click();
 await expect(page.getByRole('alert')).toContainText('Lỗi tổng hợp');
 await expect(page.getByLabel('Tên spa',{exact:true})).toHaveValue('Synthetic retry spa');
 await page.getByRole('button',{name:'Lưu spa',exact:true}).click();
 await expect(page.getByRole('heading',{name:'Synthetic retry spa',exact:true})).toBeVisible();
 const requests=await page.evaluate(()=>window.__platformRequests); expect(requests).toHaveLength(2); expect(requests[0].key).toBe(requests[1].key);
});

for(const width of [320,360,390,430,1440])test(`product cards keep thumbnail beside content at ${width}px`,async({page},testInfo)=>{
 await page.setViewportSize({width,height:900});
 await page.route('**/api/product-images/**',route=>route.request().url().endsWith('a'.repeat(24))
  ?route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="120" height="240"><rect width="120" height="240" fill="#e8eee5"/><rect x="35" y="40" width="50" height="160" rx="8" fill="#356454"/></svg>'})
  :route.fulfill({status:404,body:''}));
 await page.goto('/workspace/products?productCards=1');
 const cards=page.locator('article.product-card');await expect(cards).toHaveCount(3);
 const first=cards.first(),image=first.locator('.product-image-wrap'),body=first.locator(width<=700?'.product-card-top':'.product-card-body');
 await expect(first.locator('.product-thumb')).toBeVisible();
 await expect(first.locator('.product-thumb')).toHaveAttribute('src','/api/product-images/v2/'+'a'.repeat(24));
 await expect.poll(()=>first.locator('.product-thumb').evaluate(el=>el.naturalWidth)).toBe(120);
 const photo=await image.boundingBox(),content=await body.boundingBox(),name=await first.locator('.product-card-top strong').boundingBox();
 expect(photo.width).toBe(72);expect(photo.height).toBe(72);
 expect(content.x).toBeGreaterThanOrEqual(photo.x+photo.width+8);if(width<=700)expect(Math.abs(content.y-photo.y)).toBeLessThan(4);
 else expect(Math.abs(content.y+content.height/2-photo.y-photo.height/2)).toBeLessThan(4);
 if(width<=700){
  await expect(first.locator('.product-thumb')).toHaveCSS('object-fit','contain');
  expect(name.height).toBeGreaterThan(35);
 }else await expect(first.locator('.product-thumb')).toHaveCSS('object-fit','cover');
 for(const card of await cards.all()){
  expect(await card.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
  const actions=await card.locator('.product-card-body > .actions').boundingBox(),info=await card.locator('.product-card-top').boundingBox();
  if(width<=700){expect(actions.y).toBeGreaterThanOrEqual(info.y+info.height);expect(actions.width).toBeGreaterThanOrEqual(info.width);}
  for(const button of await card.locator('.product-card-body > .actions button').all()){
   const bounds=await button.boundingBox();expect(bounds.height).toBeGreaterThanOrEqual(width<=700?44:32);expect(bounds.width).toBeGreaterThanOrEqual(width<=700?44:32);
  }
 }
 await expect(cards.nth(1).locator('.product-thumb')).toBeHidden();
 await expect(cards.nth(2).locator('.product-image-wrap')).toHaveCount(0);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 if(testInfo.project.name==='desktop'&&[390,1440].includes(width))await page.screenshot({path:testInfo.outputPath('product-card-'+width+'.png'),fullPage:true});
 await first.getByRole('button',{name:'Sửa',exact:true}).click();
 await expect(page.getByRole('heading',{name:'Sửa sản phẩm',exact:true})).toBeVisible();
});

test('product card viewing does not grant staff management actions',async({page})=>{
 await page.goto('/workspace/products?productCards=readonly');
 const cards=page.locator('.product-card');await expect(cards).toHaveCount(3);
 await expect(cards.locator('.product-card-body > .actions button')).toHaveCount(0);
});

test('product card layout does not change payroll service cards',async({page},testInfo)=>{
 await page.goto('/workspace/commission?cleanupPreview=1&productCards=payroll');
 const card=page.locator('.payroll-config .payroll-people > article');
 await expect(card).toHaveCount(1);await expect(card).toContainText('Dịch vụ đối chứng payroll');
 await expect(card).toHaveCSS('display','flex');
 await expect(card).toHaveCSS('flex-direction',testInfo.project.name==='mobile'?'column':'row');
 await expect(card).toHaveCSS('grid-template-columns','none');
 await expect(page.locator('.product-workspace')).toHaveCount(0);
});

test('commission cards group product amounts, labeled people and payroll badges without source IDs',async({page},testInfo)=>{
 await page.goto('/workspace/commission?cleanupPreview=1&commissionLayout=1');
 const records=page.locator('.commission-record');await expect(records).toHaveCount(4);
 const first=records.first();
 await expect(first.getByRole('heading',{name:'SYNTHETIC Product 1'})).toBeVisible();
 await expect(first.locator('.commission-amount')).toHaveText('2.500 đ');
 await expect(first.locator('.commission-kind')).toHaveText('Bán sản phẩm · Tỷ lệ: 5%');
 await expect(first.locator('dl')).toContainText('Người nhậnNhân viên A');
 await expect(first.locator('dl')).toContainText('Khách hàngKhách kiểm thử · 0900000000');
 await expect(first.locator('time')).toHaveAttribute('datetime','2026-10-23T05:00:00Z');
 await expect(first.locator('time')).toContainText('12:00');
 await expect(first.locator('.badge.pending')).toHaveText('Chưa được ghi nhận trong bảng lương');
 await expect(records.nth(1).locator('.badge.draft')).toHaveText('Đã có trong bản nháp · Chưa chốt lương');
 await expect(records.nth(1).locator('.commission-kind')).toContainText('Quỹ 5% · Chia đều 2 người');
 await expect(records.nth(2).locator('.badge.settled')).toHaveText('Đã chi · 2026-10');
 await expect(records.nth(2).getByRole('button',{name:'Xem hóa đơn'})).toHaveCount(0);
 await expect(records.nth(3).locator('.commission-amount.negative')).toHaveText('-1.250 đ');
 await expect(records.nth(3).locator('.commission-kind')).toContainText('Điều chỉnh hóa đơn');
 await expect(records.nth(3).locator('.badge.settled')).toHaveText('Đã duyệt · 2026-10');
 await expect(records.nth(3).locator('dl')).toContainText('Khách hàngChưa ghi nhận');
 for(const record of await records.all()){
  await expect(record).not.toContainText('#');await expect(record).not.toContainText('02f675');
  expect(await record.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
 }
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 const bounds=await first.boundingBox();expect(bounds.height).toBeLessThan(300);
 const second=await records.nth(1).boundingBox();
 if(testInfo.project.name==='desktop')expect(Math.abs(bounds.y-second.y)).toBeLessThan(2);
 else expect(second.y).toBeGreaterThan(bounds.y+bounds.height);
 await page.screenshot({path:testInfo.outputPath('commission-cards.png'),fullPage:true});
 await first.getByRole('button',{name:'Xem hóa đơn',exact:true}).click();
 await expect.poll(()=>page.evaluate(()=>window.__invoiceRequests)).toContain('/api/invoices/'+ 'a'.repeat(24)+'?signaturePage=1');
});

test('commission details preserve payroll states and open the invoice ID rather than the service source', async ({page}) => {
 await page.goto('/workspace/commission?cleanupPreview=1');
 const records = page.locator('.payroll-record');
 await expect(records).toHaveCount(3);
 await expect(records.nth(0)).toContainText('Chưa được ghi nhận trong bảng lương');
 await expect(records.nth(1)).toContainText('Đã có trong bản nháp · Chưa chốt lương');
 await expect(records.nth(2)).toContainText('Đã chi · 2026-10');
 await expect(records.nth(2).getByRole('button',{name:'Xem hóa đơn'})).toHaveCount(0);
 for (const [index,invoiceId] of [[0,'a'.repeat(24)],[1,'b'.repeat(24)]]) {
  await records.nth(index).getByRole('button',{name:'Xem hóa đơn',exact:true}).click();
  await expect.poll(()=>page.evaluate(()=>window.__invoiceRequests)).toContain(`/api/invoices/${invoiceId}?signaturePage=1`);
  await expect(page.locator('.detail-modal')).toContainText('HD000123');
  await page.locator('.detail-modal').getByRole('button',{name:'Đóng',exact:true}).click();
 }
});

test('cash cards remove origin controls while preserving invoice action and receipt confirmation', async ({page}) => {
 await page.goto('/workspace/cash_cards?cleanupPreview=1&cardOrigin=GIFT');
 const table = page.locator('.card-manager-table');
 await expect(table.locator('tbody tr')).toHaveCount(2);
 await expect(table.locator('th')).toHaveCount(8);
 await expect(page.getByRole('combobox',{name:'Loại thẻ'})).toHaveCount(0);
 await expect(table).not.toContainText('Loại thẻ');
 await expect(table.getByRole('button',{name:'Xem hóa đơn gói'})).toBeVisible();
 const requests=await page.evaluate(()=>window.__cashCardRequests);
 expect(requests.length).toBeGreaterThan(0);
 expect(requests.every(url=>!new URL(url,'http://fixture.test').searchParams.has('origin'))).toBe(true);
 await page.getByRole('button',{name:'+ Tạo thẻ mới',exact:true}).click();
 const modal = page.getByRole('dialog');
 await expect(modal).not.toContainText('Khách phải trả đủ mệnh giá');
 await expect(modal.getByRole('checkbox',{name:'Đã kiểm tra và thực nhận đủ tiền mua thẻ'})).toBeVisible();
});

test('cash ledger keeps readable columns and scrolls horizontally on narrow screens', async ({page}, testInfo) => {
 await page.goto('/workspace/cash?ledgerLayout=1');
 const table = page.locator('.cash-ledger-table');
 await expect(table.locator('thead th')).toHaveCount(8);
 await expect(table.locator('tbody tr')).toHaveCount(8);
 const note = table.locator('.cash-entry-note').first();
 await expect(note.locator('strong')).toHaveText('Hủy/đối soát hóa đơn');
 await expect(note).toContainText('Lý do: Ghi nhầm phương thức thanh toán');
 await expect(note).toContainText('Hóa đơn: HD000190');
 await expect(table).not.toContainText('d8047b9b');
 await expect(table).not.toContainText('Giao dịch gốc:');
 await expect(table.locator('tbody tr').nth(1)).toContainText('Hóa đơn: HD000191');
 const layout = await page.locator('.cash-ledger .table-scroll').evaluate(el => {
  el.scrollLeft = el.scrollWidth;
  return { width: el.clientWidth, total: el.scrollWidth, scroll: el.scrollLeft,
   pageOverflow: document.documentElement.scrollWidth > innerWidth,
   headerVisible: getComputedStyle(el.querySelector('thead')).position !== 'absolute' };
 });
 expect(layout.headerVisible).toBe(true);
 expect(layout.pageOverflow).toBe(false);
 if (testInfo.project.name === 'desktop') expect(layout.total).toBe(layout.width);
 if (layout.total > layout.width) expect(layout.scroll).toBeGreaterThan(0);
 await page.locator('.cash-ledger .table-scroll').evaluate(el => { el.scrollLeft = 0; });
 await page.screenshot({path:`outputs/input-ui/cash-ledger-${testInfo.project.name}.png`,fullPage:true});
});

for(const form of ['commercial','cashier'])for(const mode of ['active','error'])test(`retired programs: ${form} ${mode} still allows manual discount without API reads`,async({page})=>{
 await page.goto((form==='commercial'?'/pre-service':'/repeated-services')+'?program='+mode);
 if(form==='commercial')await page.getByRole('combobox',{name:'Dịch vụ',exact:true}).selectOption('c'.repeat(24));
 else {await page.getByRole('button',{name:'Sản phẩm',exact:true}).click();await page.getByRole('button',{name:/^Dầu gội QA/}).click();await page.getByRole('combobox',{name:'Nhân viên bán sản phẩm',exact:true}).selectOption('1'.repeat(24));}
 await expect(page.getByRole('region',{name:'Chương trình giảm giá áp dụng'})).toHaveCount(0);
 await page.getByRole('combobox',{name:'Loại giảm giá',exact:true}).selectOption('PERCENT');
 await page.getByRole('spinbutton',{name:'Phần trăm giảm giá (0–100)',exact:true}).fill('10');
 await page.getByRole('button',{name:form==='commercial'?'Lưu thông tin':'Lưu toàn bộ giỏ',exact:true}).click();
 const saved=JSON.parse(await page.locator(form==='commercial'?'#saved-advance':'#saved-cashier').textContent());const values=form==='commercial'?saved:saved.values;
 expect(values.discount).toEqual({type:'PERCENT',value:10});expect(values.discountProgram).toBeUndefined();
 expect(await page.evaluate(()=>window.__programRequests)).toBe(0);
});
test('retired programs: management navigation and screen are absent',async({page})=>{
 await page.goto('/workspace/discount_programs');await expect(page.getByRole('button',{name:'Chương trình giảm giá',exact:true})).toHaveCount(0);
 await expect(page.locator('.discount-program-manager')).toHaveCount(0);expect(await page.evaluate(()=>window.__programRequests)).toBe(0);
});

test('discount program: invoice detail displays the saved historical program',async({page})=>{
 await page.goto('/invoice-detail?programSnapshot=1');await expect(page.getByText(/Chương trình giảm giá: Chương trình cũ/)).toContainText('GG_OLD');await expect(page.getByText(/Chương trình giảm giá: Chương trình cũ/)).toContainText('500.000 đ');
});

for(const form of ['commercial','cashier'])for(const date of ['','2026-12-01'])test(`invoice deadline: ${form} creation ${date?'with date':'blank'}`,async({page})=>{
 await page.goto(form==='commercial'?'/pre-service':'/repeated-services');
 if(form==='commercial')await page.getByRole('combobox',{name:'Dịch vụ',exact:true}).selectOption('c'.repeat(24));
 else {await page.getByRole('button',{name:'Sản phẩm',exact:true}).click();await page.getByRole('button',{name:/^Dầu gội QA/}).click();await page.getByRole('combobox',{name:'Nhân viên bán sản phẩm',exact:true}).selectOption('1'.repeat(24));}
 const due=page.getByLabel('Hạn thanh toán',{exact:true});await expect(due).toHaveValue('');
 expect(await due.getAttribute('required')).toBeNull();
 if(date)await due.fill(date);
 await page.getByRole('button',{name:form==='commercial'?'Lưu thông tin':'Lưu toàn bộ giỏ',exact:true}).click();
 const saved=JSON.parse(await page.locator(form==='commercial'?'#saved-advance':'#saved-cashier').textContent());
 const values=form==='commercial'?saved:saved.values;
 expect(values.dueDate).toBe(date||undefined);
});

for(const variant of ['debt','missing','paid','stale-paid'])test(`invoice deadline detail: ${variant}`,async({page})=>{
 await page.goto('/invoice-detail?deadlineCase='+variant);
 const dialog=page.getByRole('dialog',{name:'Chi tiết hóa đơn'});
 await expect(dialog.getByText('Tổng thanh toán sau giảm',{exact:false})).toBeVisible();
 await expect(dialog.getByText('Hạn thanh toán: 2026-12-01',{exact:true})).toHaveCount(['debt','stale-paid'].includes(variant)?1:0);
 if(variant==='missing'||variant==='paid')await expect(dialog.getByText(/^Hạn thanh toán:/)).toHaveCount(0);
});

test('invoice correction date: correctionOnly form prefills, submits, and previews issue date without unlocking totals',async({page})=>{
 await page.goto('/invoice-adjustment-date');
 const date=page.getByLabel('Ngày hóa đơn',{exact:true});
 await expect(date).toHaveValue('2026-11-05');
 await date.fill('2026-11-04');
 await expect(page.getByLabel('Tổng tiền sau sửa (VNĐ)',{exact:true})).toHaveCount(0);
 await page.getByLabel('Lý do',{exact:true}).fill('Ngày hóa đơn nhập sai');
 await page.getByRole('button',{name:'Xem trước đính chính',exact:true}).click();
 await page.waitForFunction(()=>window.__invoiceAdjustmentRequests?.length===1);
 const request=await page.evaluate(()=>window.__invoiceAdjustmentRequests[0]);
 expect(request.action).toBe('previewInvoiceAdjustment');
 expect(request.data.issuedOn).toBe('2026-11-04');
 const dateRow=page.getByRole('row').filter({hasText:'Ngày hóa đơn'});
 await expect(dateRow).toContainText('5/11/2026');
 await expect(dateRow).toContainText('4/11/2026');
});

async function repeatedCart(page,count){
 await page.goto('/repeated-services');
 await page.getByRole('button',{name:/Nhóm QA.*1 dịch vụ/}).click();
 for(let i=0;i<count;i++)await page.getByRole('button',{name:/^Massage nhóm/}).click();
 await page.locator('.cashier-cart-group > summary').click();
 await expect(page.getByText(/phân bổ.*từng dịch vụ/)).toHaveCount(0);
}
async function assignOccurrence(page,index,name){
 const unit=page.locator('.cashier-cart-unit').nth(index);
 await unit.locator(':scope > summary').click();
 await unit.getByRole('button',{name:/Chọn kĩ thuật viên/}).click();
 await unit.getByRole('checkbox',{name,exact:true}).check();
 await unit.getByRole('button',{name:new RegExp(name)}).click();
}
for(const count of [2,3])for(const different of [false,true])test(`repeated services: ${count} occurrences, ${different?'different':'same'} technicians`,async({page})=>{
 await repeatedCart(page,count);
 for(let index=0;index<count;index++)await assignOccurrence(page,index,different&&index%2?'Kỹ thuật viên Bình':'Kỹ thuật viên An');
 await page.getByRole('button',{name:'Lưu toàn bộ giỏ'}).click();
 const saved=JSON.parse(await page.locator('#saved-cashier').textContent());
 expect(saved.action).toBe('serviceInvoice');expect(saved.values.items).toHaveLength(count);
 expect(saved.values.items.map(row=>row.performerId)).toEqual(Array.from({length:count},(_,index)=>(different&&index%2?'2':'1').repeat(24)));
 expect(saved.values.items.reduce((sum,row)=>sum+row.total,0)).toBe(350000*count);
 expect(new Set(saved.values.items.map(row=>row.serviceId)).size).toBe(1);
});
test('repeated services: removing the middle occurrence preserves other technicians and prices',async({page},testInfo)=>{
 await repeatedCart(page,3);
 await assignOccurrence(page,0,'Kỹ thuật viên An');
 await assignOccurrence(page,2,'Kỹ thuật viên Bình');
 const middle=page.locator('.cashier-cart-unit').nth(1);
 await middle.locator(':scope > summary').click();
 await middle.getByRole('button',{name:'Bỏ dịch vụ',exact:true}).click();
 await expect(page.locator('.cashier-cart-unit')).toHaveCount(2);
 await page.locator('.cashier-cart-unit').nth(1).getByLabel('Giá dịch vụ (VNĐ)').fill('400000');
 await page.getByRole('button',{name:'Lưu toàn bộ giỏ'}).click();
 const saved=JSON.parse(await page.locator('#saved-cashier').textContent());
 expect(saved.values.items.map(row=>[row.performerId,row.total])).toEqual([['1'.repeat(24),350000],['2'.repeat(24),400000]]);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 await page.screenshot({path:testInfo.outputPath('repeated-services.png')});
});

for(const count of [1,2,3])test(`technician requirement: immediate service row ${count} blocks save without creator fallback`,async({page},testInfo)=>{
 if(count===1){await page.goto('/repeated-services');await page.getByRole('button',{name:/Nhóm QA.*1 dịch vụ/}).click();await page.getByRole('button',{name:/^Massage nhóm/}).click();}
 else {await repeatedCart(page,count);for(let i=0;i<count-1;i++)await assignOccurrence(page,i,'Kỹ thuật viên An');}
 await page.getByRole('button',{name:'Lưu toàn bộ giỏ'}).click();
 await expect(page.getByRole('alert')).toHaveText(`Chọn kỹ thuật viên cho dòng dịch vụ ${count} (Massage nhóm).`);
 await expect(page.locator('#saved-cashier')).toHaveText('');
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 await page.getByRole('alert').scrollIntoViewIfNeeded();await page.screenshot({path:testInfo.outputPath('missing-technician.png')});
});

test('technician requirement: purchased package occurrences each require their own technician',async({page})=>{
 await page.goto('/repeated-services');await page.getByRole('button',{name:'Dùng gói đã mua',exact:true}).click();
 for(let i=0;i<2;i++)await page.getByRole('button',{name:/^Gói chăm sóc da/}).click();
 await page.locator('.cashier-cart-group > summary').click();
 for(const unit of await page.locator('.cashier-cart-unit').all())await unit.locator(':scope > summary').click();
 await expect(page.getByLabel('Người nhận dịch vụ',{exact:true})).toHaveCount(0);
 await expect(page.getByLabel('Số điện thoại người nhận',{exact:true})).toHaveCount(0);
 const selectors=page.getByLabel('Kĩ thuật viên lượt này',{exact:true});
 await selectors.nth(0).selectOption('1'.repeat(24));
 await page.getByRole('button',{name:'Lưu toàn bộ giỏ'}).click();
 await expect(page.getByRole('alert')).toHaveText('Chọn kỹ thuật viên cho lượt dùng gói 2 (Gói chăm sóc da).');
 await expect(page.locator('#saved-cashier')).toHaveText('');
 await selectors.nth(1).selectOption('2'.repeat(24));await page.getByRole('button',{name:'Lưu toàn bộ giỏ'}).click();
 const saved=JSON.parse(await page.locator('#saved-cashier').textContent());
 expect(saved.values.treatments.map(row=>row.performerId)).toEqual(['1'.repeat(24),'2'.repeat(24)]);
 expect(saved.values.customerId).toBe('b'.repeat(24));
 for(const row of saved.values.treatments){
  for(const field of ['recipientCustomerId','recipientName','recipientPhone','isShared'])expect(row[field]).toBeUndefined();
 }
});

test('purchased package saves one occurrence without recipient or signature input',async({page})=>{
 await page.goto('/repeated-services');await page.getByRole('button',{name:'Dùng gói đã mua',exact:true}).click();
 await page.getByRole('button',{name:/^Gói chăm sóc da/}).click();
 await expect(page.getByLabel('Người nhận dịch vụ',{exact:true})).toHaveCount(0);
 await expect(page.getByLabel('Số điện thoại người nhận',{exact:true})).toHaveCount(0);
 await page.getByLabel('Kĩ thuật viên lượt này',{exact:true}).selectOption('1'.repeat(24));
 await page.getByRole('button',{name:'Lưu toàn bộ giỏ'}).click();
 const saved=JSON.parse(await page.locator('#saved-cashier').textContent());
 expect(saved.action).toBe('invoice');expect(saved.values.customerId).toBe('b'.repeat(24));
 expect(saved.values.treatments).toEqual([{treatmentId:'d'.repeat(24),remainingBefore:8,performerId:'1'.repeat(24)}]);
 expect(saved.values.signature).toBeUndefined();
});

test('product seller: owner must choose an active seller before saving products',async({page})=>{
 await page.goto('/repeated-services');
 await expect(page.getByRole('combobox',{name:'Nhân viên bán sản phẩm',exact:true})).toHaveCount(0);
 await page.getByRole('button',{name:'Sản phẩm',exact:true}).click();
 await page.getByRole('button',{name:/^Dầu gội QA/}).click();
 const seller=page.getByRole('combobox',{name:'Nhân viên bán sản phẩm',exact:true});
 await expect(seller).toHaveValue('');await expect(seller).toHaveAttribute('required','');
 await expect(seller.locator('option')).toHaveText(['Chọn nhân viên bán sản phẩm…','Kỹ thuật viên An','Kỹ thuật viên Bình']);
 await page.getByRole('button',{name:'Lưu toàn bộ giỏ'}).click();
 await expect(page.locator('#saved-cashier')).toHaveText('');
 await seller.selectOption('2'.repeat(24));await page.getByRole('button',{name:'Lưu toàn bộ giỏ'}).click();
 const saved=JSON.parse(await page.locator('#saved-cashier').textContent());
 expect(saved.action).toBe('productInvoice');expect(saved.values.items[0].productSellerId).toBe('2'.repeat(24));
 expect(saved.values.staffId).toBeUndefined();expect(saved.values.rate).toBeUndefined();
});

test('product seller: staff defaults to self and cashier may choose another active staff',async({page})=>{
 await page.goto('/repeated-services?staffSeller=1');
 await page.getByRole('button',{name:'Sản phẩm',exact:true}).click();
 await page.getByRole('button',{name:/^Dầu gội QA/}).click();
 const seller=page.getByRole('combobox',{name:'Nhân viên bán sản phẩm',exact:true});
 await expect(seller).toHaveValue('1'.repeat(24));
 await seller.selectOption('2'.repeat(24));await page.getByRole('button',{name:'Lưu toàn bộ giỏ'}).click();
 expect(JSON.parse(await page.locator('#saved-cashier').textContent()).values.items[0].productSellerId).toBe('2'.repeat(24));
 await page.getByRole('button',{name:'Bỏ sản phẩm',exact:true}).click();
 await expect(seller).toHaveCount(0);
});

test('product seller: ordinary staff can only select self in the field',async({page})=>{
 await page.goto('/repeated-services?staffSeller=plain');
 await page.getByRole('button',{name:'Sản phẩm',exact:true}).click();
 await page.getByRole('button',{name:/^Dầu gội QA/}).click();
 const seller=page.getByRole('combobox',{name:'Nhân viên bán sản phẩm',exact:true});
 await expect(seller).toBeVisible();await expect(seller).toHaveValue('1'.repeat(24));
 await expect(seller).toHaveAttribute('required','');
 await expect(seller.locator('option')).toHaveText(['Chọn nhân viên bán sản phẩm…','Kỹ thuật viên An']);
 // The fixture only captures payloads. Backend tests separately reject sales
 // by non-cashiers; this assertion grants no new sales permission.
 await page.getByRole('button',{name:'Lưu toàn bộ giỏ'}).click();
 expect(JSON.parse(await page.locator('#saved-cashier').textContent()).values.items[0].productSellerId).toBe('1'.repeat(24));
});

for(const [mode,item,action]of [['Bán gói mới','Gói dùng sau QA','sellPackage'],['Sản phẩm','Dầu gội QA','productInvoice']])test(`technician requirement: ${action} saves without a technician`,async({page})=>{
 await page.goto('/repeated-services');await page.getByRole('button',{name:mode,exact:true}).click();
 await page.getByRole('button',{name:new RegExp('^'+item)}).click();
 if(action==='sellPackage')await page.getByRole('combobox',{name:'Người tư vấn',exact:true}).selectOption('1'.repeat(24));
 else await page.getByLabel('Nhân viên bán sản phẩm',{exact:false}).selectOption('2'.repeat(24));
 await page.getByRole('button',{name:'Lưu toàn bộ giỏ'}).click();
 const saved=JSON.parse(await page.locator('#saved-cashier').textContent());expect(saved.action).toBe(action);
 expect(saved.values.staffId).toBeUndefined();expect(saved.values.performerId).toBeUndefined();
});

test('technician requirement: advance invoice saves without a technician',async({page})=>{
 await page.goto('/pre-service');await page.getByRole('combobox',{name:'Dịch vụ',exact:true}).selectOption('c'.repeat(24));
 await page.getByRole('button',{name:'Lưu thông tin',exact:true}).click();
 const saved=JSON.parse(await page.locator('#saved-advance').textContent());expect(saved.staffId).toBeUndefined();expect(saved.serviceId).toBe('c'.repeat(24));
});

for(const type of ['AMOUNT','PERCENT'])test(`new invoice ${type} discount previews net amount and saves its input`,async({page},testInfo)=>{
 await page.goto('/pre-service');await page.getByRole('combobox',{name:'Dịch vụ',exact:true}).selectOption('c'.repeat(24));
 await page.getByRole('combobox',{name:'Loại giảm giá',exact:true}).selectOption(type);
 if(type==='AMOUNT')await page.getByRole('textbox',{name:'Số tiền giảm (VNĐ)',exact:true}).fill('20.000');
 else await page.getByRole('spinbutton',{name:'Phần trăm giảm giá (0–100)',exact:true}).fill('20');
 await expect(page.locator('.invoice-discount-fields')).toContainText('Tạm tính: 100.000 đ');
 await expect(page.locator('.invoice-discount-fields')).toContainText('Tổng thanh toán sau giảm: 80.000 đ');
 await page.getByRole('textbox',{name:'Tiền mặt',exact:true}).fill('50000');
 await page.getByRole('checkbox',{name:'Đã thực nhận tiền mặt',exact:true}).check();
 await page.getByRole('button',{name:'Lưu thông tin',exact:true}).click();
 const saved=JSON.parse(await page.locator('#saved-advance').textContent());
 expect(saved.discount).toEqual({type,value:type==='AMOUNT'?20000:20});expect(saved.total).toBe(100000);
 expect(saved.payments[0].amount).toBe(50000);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 await page.screenshot({path:testInfo.outputPath('invoice-discount.png'),fullPage:true});
});

test('covered package form has no discount input',async({page})=>{
 await page.goto('/pre-service');await page.getByRole('checkbox',{name:/Gói chăm sóc da/}).check();
 await expect(page.getByRole('combobox',{name:'Loại giảm giá',exact:true})).toHaveCount(0);
});

test('cashier discount preserves repeated line prices and is sent once',async({page})=>{
 await repeatedCart(page,2);
 await assignOccurrence(page,0,'Kỹ thuật viên An');await assignOccurrence(page,1,'Kỹ thuật viên Bình');
 await page.getByRole('combobox',{name:'Loại giảm giá',exact:true}).selectOption('PERCENT');
 await page.getByRole('spinbutton',{name:'Phần trăm giảm giá (0–100)',exact:true}).fill('10');
 await expect(page.locator('.invoice-discount-fields')).toContainText('Tổng thanh toán sau giảm: 630.000 đ');
 await page.getByRole('button',{name:'Lưu toàn bộ giỏ',exact:true}).click();
 const saved=JSON.parse(await page.locator('#saved-cashier').textContent());
 expect(saved.values.discount).toEqual({type:'PERCENT',value:10});expect(saved.values.items.map(row=>row.total)).toEqual([350000,350000]);
 expect(saved.values.items.map(row=>row.performerId)).toEqual(['1'.repeat(24),'2'.repeat(24)]);
});

test('technician requirement: recording a package in the invoice form requires an explicit line technician',async({page},testInfo)=>{
 await page.goto('/pre-service');await page.getByRole('checkbox',{name:/Gói chăm sóc da/}).check();
 const technician=page.getByRole('combobox',{name:'Kỹ thuật viên lượt dùng gói 1 (Gói chăm sóc da)',exact:true});
 await expect(technician).toHaveValue('');await page.getByRole('button',{name:'Lưu thông tin',exact:true}).click();
 await expect(page.locator('#saved-advance')).toHaveText('');
 expect(await page.getByRole('dialog').evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
 await technician.scrollIntoViewIfNeeded();await page.screenshot({path:testInfo.outputPath('package-technician.png')});
 await technician.selectOption('a'.repeat(24));await page.getByRole('button',{name:'Lưu thông tin',exact:true}).click();
 const saved=JSON.parse(await page.locator('#saved-advance').textContent());expect(saved.treatments[0].performerId).toBe('a'.repeat(24));
});

test('invoice list opens one payment form for both methods', async ({page}) => {
 await page.goto('/workspace/invoices');
 await expect(page.locator('.invoice-list-actions').getByRole('button',{name:'Thanh toán',exact:true})).toBeVisible();
 await page.getByRole('button',{name:'Thanh toán',exact:true}).click();
 await expect(page.getByRole('dialog')).toBeVisible();
 await expect(page.getByRole('textbox',{name:'Tiền mặt',exact:true})).toBeVisible();
 await expect(page.getByRole('textbox',{name:'Chuyển khoản / QR',exact:true})).toBeVisible();
});

test('split payment validates totals, confirms each method and preserves partial debt', async ({page},testInfo) => {
 await page.goto('/split-payment?paid=300000');
 const dialog = page.getByRole('dialog');
 await expect(dialog.locator('.payment-summary')).toContainText('Còn phải thanh toán1.200.000 đ');
 const submit=dialog.getByRole('button',{name:'Xác nhận đã nhận tiền'});
 await expect(submit).toBeDisabled();
 await dialog.getByRole('textbox',{name:'Tiền mặt',exact:true}).fill('1000000');
 await dialog.getByRole('textbox',{name:'Chuyển khoản / QR',exact:true}).fill('500000');
 await expect(dialog.getByRole('alert')).toHaveText('Tổng thu vượt số còn phải thanh toán.');
 await expect(submit).toBeDisabled();
 await dialog.getByRole('textbox',{name:'Chuyển khoản / QR',exact:true}).fill('200000');
 await expect(dialog.locator('.payment-collection-total')).toHaveText('Tổng thu lần này: 1.200.000 đ');
 await dialog.getByRole('checkbox',{name:'Đã đếm và thực nhận tiền mặt'}).check();
 await expect(submit).toBeDisabled();
 await dialog.getByRole('checkbox',{name:'Đã kiểm tra tài khoản và thực nhận chuyển khoản'}).check();
 await submit.click();
 const saved=JSON.parse(await page.locator('#saved-payment').textContent());
 expect(saved.payments.map(row=>[row.method,row.amount,row.receivedConfirmation])).toEqual([['CASH',1000000,true],['BANK_TRANSFER',200000,true]]);
 expect(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
 const bounds = await dialog.boundingBox();
 expect(bounds.x).toBeGreaterThanOrEqual(0);
 expect(bounds.x + bounds.width).toBeLessThanOrEqual(page.viewportSize().width);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 await dialog.locator('.payment-collection-total').scrollIntoViewIfNeeded();
 await page.screenshot({path:testInfo.outputPath('split-payment.png')});
});

test('split payment supports one method and blank unused amount', async ({page}) => {
 await page.goto('/split-payment');
 await page.getByRole('textbox',{name:'Tiền mặt',exact:true}).fill('');
 await page.getByRole('textbox',{name:'Chuyển khoản / QR',exact:true}).fill('1500000');
 await page.getByRole('checkbox',{name:'Đã kiểm tra tài khoản và thực nhận chuyển khoản'}).check();
 await page.getByRole('button',{name:'Xác nhận đã nhận tiền'}).click();
 const saved=JSON.parse(await page.locator('#saved-payment').textContent());
 expect(saved.payments).toHaveLength(1); expect(saved.payments[0].method).toBe('BANK_TRANSFER');
 expect(saved.payments[0].amount).toBe(1500000);
});

test('partial mixed receipts on multiple services require only actual receipts and confirmation',async({page})=>{
 await page.goto('/split-payment?lines=1');
 await page.getByRole('textbox',{name:'Tiền mặt',exact:true}).fill('200000');
 await page.getByRole('textbox',{name:'Chuyển khoản / QR',exact:true}).fill('100000');
 await page.getByRole('checkbox',{name:'Đã đếm và thực nhận tiền mặt'}).check();
 await page.getByRole('checkbox',{name:'Đã kiểm tra tài khoản và thực nhận chuyển khoản'}).check();
 await page.getByRole('textbox',{name:'Tiền mặt',exact:true}).fill('199999');
 await expect(page.getByRole('checkbox',{name:'Đã đếm và thực nhận tiền mặt'})).not.toBeChecked();
 await expect(page.getByRole('button',{name:'Xác nhận đã nhận tiền'})).toBeDisabled();
 await page.getByRole('textbox',{name:'Tiền mặt',exact:true}).fill('200000');
 await page.getByRole('checkbox',{name:'Đã đếm và thực nhận tiền mặt'}).check();
 await page.getByRole('button',{name:'Xác nhận đã nhận tiền'}).click();
 const saved=JSON.parse(await page.locator('#saved-payment').textContent());
 expect(saved.payments.map(row=>[row.method,row.amount])).toEqual([['CASH',200000],['BANK_TRANSFER',100000]]);
 expect(saved.payments.every(row=>!('lineAllocations' in row))).toBe(true);
 await expect(page.getByRole('dialog').getByText(/phân bổ/i)).toHaveCount(0);
});

for(const scenario of [
 {name:'single partial',query:'lines=single',cash:600000,bank:0},
 {name:'single settled',query:'lines=single',cash:1500000,bank:0},
 {name:'multiple partial single method',query:'lines=1&total=2300000',cash:2000000,bank:0},
 {name:'multiple partial mixed methods',query:'lines=1&total=2300000',cash:1500000,bank:500000},
 {name:'multiple settled mixed methods',query:'lines=1&paid=300000',cash:800000,bank:400000},
 {name:'historical one outstanding',query:'lines=one-owing',cash:100000,bank:200000},
])test('invoice-level payment without allocation: '+scenario.name,async({page},testInfo)=>{
 await page.goto('/split-payment?'+scenario.query);
 const dialog=page.getByRole('dialog');
 await dialog.getByRole('textbox',{name:'Tiền mặt',exact:true}).fill(String(scenario.cash));
 await dialog.getByRole('textbox',{name:'Chuyển khoản / QR',exact:true}).fill(String(scenario.bank));
 await expect(dialog.locator('input[inputmode="numeric"]')).toHaveCount(2);
 await expect(dialog.locator('input[type="date"]')).toHaveCount(Number(!!scenario.cash)+Number(!!scenario.bank));
 const receivedDays=await dialog.locator('input[type="date"]').evaluateAll(inputs=>inputs.map(input=>input.value));
 await expect(dialog.locator('input[name*="Allocations"],.payment-service-allocation')).toHaveCount(0);
 await expect(dialog.getByText(/phân bổ/i)).toHaveCount(0);
 if(scenario.cash)await dialog.getByRole('checkbox',{name:'Đã đếm và thực nhận tiền mặt'}).check();
 if(scenario.bank)await dialog.getByRole('checkbox',{name:'Đã kiểm tra tài khoản và thực nhận chuyển khoản'}).check();
 await dialog.getByRole('button',{name:'Xác nhận đã nhận tiền'}).click();
 const saved=JSON.parse(await page.locator('#saved-payment').textContent());
 expect(saved.payments.reduce((sum,row)=>sum+row.amount,0)).toBe(scenario.cash+scenario.bank);
 expect(saved.payments.map(row=>row.receivedOn)).toEqual(receivedDays);
 expect(saved.payments.every(row=>!('lineAllocations' in row))).toBe(true);
 expect(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 await dialog.locator('.payment-summary').scrollIntoViewIfNeeded();
 await page.screenshot({path:testInfo.outputPath(scenario.name.replaceAll(' ','-')+'.png')});
});

for(const variant of ['single','multiple','legacy','missing-seller','free','note','mixed'])test(`product invoice detail: ${variant} lists products once and separates seller from creator`,async({page},testInfo)=>{
 await page.goto('/invoice-detail?productDetail='+variant);
 const dialog=page.getByRole('dialog',{name:'Chi tiết hóa đơn'});
 const products=dialog.getByRole('region',{name:'Sản phẩm trong hóa đơn'});
 await expect(products).toBeVisible();
 expect((await dialog.innerText()).match(/SYNTHETIC Product 1/g)).toHaveLength(1);
 const rows=products.locator(':scope > p');await expect(rows).toHaveCount(variant==='multiple'?2:1);
 await expect(rows.first()).toContainText(variant==='legacy'?'Số lượng: 2 chai':'Số lượng: 1 Sản phẩm');
 await expect(rows.first()).toContainText('Đơn giá: '+(variant==='free'?'0 đ':variant==='legacy'?'25.000 đ':'50.000 đ'));
 await expect(rows.first()).toContainText('Thành tiền: '+(variant==='free'?'0 đ':'50.000 đ'));
 if(variant==='multiple'){
  expect((await dialog.innerText()).match(/SYNTHETIC Product 2/g)).toHaveLength(1);
  await expect(rows.nth(1)).toContainText('Số lượng: 2 Sản phẩm · Đơn giá: 25.000 đ');
  await expect(rows.nth(1)).toContainText('Thành tiền: 50.000 đ');
 }
 await expect(dialog).not.toContainText('Sản phẩm mua thêm');
 await expect(dialog).not.toContainText('Đã xuất kho');
 await expect(dialog.getByText('Người bán sản phẩm:',{exact:false})).toHaveText('Người bán sản phẩm: '+(variant==='missing-seller'?'Chưa ghi nhận':'Nhân viên bán Bình'));
 await expect(dialog.getByText('Người tạo:',{exact:false})).toHaveText('Người tạo: Preview Owner');
 await expect(dialog.getByText('Tạo hóa đơn bán sản phẩm',{exact:false})).toBeVisible();
 if(variant==='note')await expect(dialog.getByRole('heading',{name:'Ghi chú riêng cần giữ'})).toBeVisible();
 const payments=dialog.getByRole('region',{name:'Phương thức thanh toán'});
 if(variant==='free')await expect(payments).toContainText('Chưa có khoản thu trực tiếp được ghi nhận.');
 else await expect(payments.getByRole('listitem')).toHaveText(['Tiền mặt:50.000 đ']);
 await expect(dialog.locator('.invoice-detail-money > span').filter({hasText:'Tổng thanh toán sau giảm'})).toHaveText('Tổng thanh toán sau giảm'+(variant==='multiple'?'100.000 đ':variant==='free'?'0 đ':'50.000 đ'));
 await expect(dialog.locator('.invoice-detail-money > span').filter({hasText:'Còn nợ'})).toHaveText('Còn nợ'+(variant==='multiple'?'50.000 đ':'0 đ'));
 expect(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
 if(variant==='single')await page.screenshot({path:testInfo.outputPath('product-detail.png'),fullPage:true});
});

test('invoice history translates product creation and retains receipts and payment events',async({page})=>{
 await page.goto('/invoice-detail?productHistory=1');
 const dialog=page.getByRole('dialog',{name:'Chi tiết hóa đơn'});
 await expect(dialog.getByText('Tạo hóa đơn bán sản phẩm',{exact:false})).toBeVisible();
 await expect(dialog.getByText('Thu tiền hóa đơn · 500.000 đ',{exact:false})).toBeVisible();
 await expect(dialog.getByText('Thanh toán hóa đơn theo phương thức · 1.000.000 đ',{exact:false})).toBeVisible();
 await expect(dialog.getByText('Thao tác khác',{exact:false})).toBeVisible();
 await expect(dialog).not.toContainText('productInvoice');
 await expect(dialog).not.toContainText('untranslatedInternalEvent');
 await expect(dialog.getByRole('region',{name:'Phương thức thanh toán'}).getByRole('listitem')).toHaveText([
  'Chuyển khoản:500.000 đ','Tiền mặt:600.000 đ','Tiền mặt:400.000 đ',
 ]);
 await expect(dialog.locator('.invoice-detail-money > span')).toHaveText(['Tạm tính1.500.000 đ','Giảm giá (Không áp dụng)0 đ','Tổng thanh toán sau giảm1.500.000 đ','Đã thanh toán1.500.000 đ','Còn nợ0 đ']);
});

test('invoice detail keeps per-service staff, separate receipts and totals on desktop and mobile', async ({page}, testInfo) => {
 const errors = [];
 page.on('pageerror', error => errors.push(error.message));
 await page.goto('/invoice-detail');
 const dialog = page.getByRole('dialog', {name:'Chi tiết hóa đơn'});
 const services = dialog.locator('.invoice-service-lines p');
 await expect(services).toHaveCount(3);
 await expect(services.nth(0)).toContainText('Massage CVG');
 await expect(services.nth(0)).toContainText('Kỹ thuật viên: Thư');
 await expect(services.nth(1)).toContainText('Kỹ thuật viên: Quỳnh');
 await expect(services.nth(2)).toContainText('Kỹ thuật viên: Chưa có');
 const payments = dialog.getByRole('region', {name:'Phương thức thanh toán'}).getByRole('listitem');
 await expect(payments).toHaveText(['Chuyển khoản:500.000 đ', 'Tiền mặt:600.000 đ', 'Tiền mặt:400.000 đ']);
 await expect(dialog.locator('.invoice-detail-money > span')).toHaveText(['Tạm tính1.500.000 đ', 'Giảm giá (Không áp dụng)0 đ', 'Tổng thanh toán sau giảm1.500.000 đ', 'Đã thanh toán1.500.000 đ', 'Còn nợ0 đ']);
 await expect(dialog.getByText('Người tạo:', {exact:false})).toContainText('Chủ spa kiểm thử');
 await expect(dialog.getByText(/hệ thống sẽ kiểm tra và chặn|Nhân viên đã ghi nhận|Đã thực hiện:/)).toHaveCount(0);
 expect(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 await page.screenshot({path:testInfo.outputPath('invoice-detail.png'),fullPage:true});
 await dialog.getByRole('region', {name:'Phương thức thanh toán'}).scrollIntoViewIfNeeded();
 await page.screenshot({path:testInfo.outputPath('invoice-payments.png'),fullPage:true});
 expect(errors).toEqual([]);
});
test('packages search keeps its DOM node, focus and middle caret across delayed fetch and URL sync',async({page})=>{
 await page.goto('/workspace/packages');const input=page.getByRole('textbox',{name:'Tìm kiếm',exact:true});await expect(input).toBeVisible();
 await input.focus();await input.pressSequentially('Nguyễn Ánh 0900',{delay:45});await page.waitForTimeout(800);
 await expect(input).toHaveValue('Nguyễn Ánh 0900');await expect(input).toBeFocused();
 await input.press('Home');await input.press('ArrowRight');await input.pressSequentially('X');await page.waitForTimeout(800);
 await expect(input).toHaveValue('NXguyễn Ánh 0900');await expect(input).toBeFocused();
 expect(await input.evaluate(el=>el.selectionStart)).toBe(2);
 await input.evaluate(el=>{el.dataset.identity='original-node';});
 await input.pressSequentially('Y');await page.waitForTimeout(800);expect(await input.getAttribute('data-identity')).toBe('original-node');
 // Vietnamese composition must not publish a stale partial URL into the draft.
 await input.dispatchEvent('compositionstart');await input.fill('liệu trình');await page.waitForTimeout(500);await input.dispatchEvent('compositionend');await page.waitForTimeout(500);await expect(input).toHaveValue('liệu trình');await expect(input).toBeFocused();
});
test('money draft keeps caret, stores numeric VND, optional fields stay optional and invalid values survive',async({page})=>{
 await page.goto('/workspace/packages');const form=page.locator('#money-test');const input=form.locator('input[name="amount"]');
 await input.pressSequentially('1.000.000');await expect(input).toHaveValue('1.000.000');await expect(input).toBeFocused();
 await form.getByRole('button',{name:'Lưu tiền kiểm thử'}).click();await expect(page.locator('#saved-money')).toHaveText('1000000');
 await input.fill('1.00');await form.getByRole('button',{name:'Lưu tiền kiểm thử'}).click();await expect(form.locator('.field-error')).toBeVisible();await expect(input).toHaveValue('1.00');
 await expect(form.locator('label:has(input[name="amount"]) .required-mark')).toHaveCount(1);
 await expect(form.locator('label:has(textarea) .required-mark')).toHaveCount(0);
});
test('packages remove duplicate metrics and keep both date inputs in the same row without horizontal overflow',async({page})=>{
 await page.goto('/workspace/packages');await expect(page.getByRole('textbox',{name:'Tìm kiếm',exact:true})).toBeVisible();
 await expect(page.getByText('Tổng số gói',{exact:true})).toHaveCount(0);await expect(page.getByText('Số buổi còn lại',{exact:true})).toHaveCount(0);await expect(page.getByText('Còn 8/10 buổi',{exact:true})).toBeVisible();
 const from=await page.getByRole('textbox',{name:'Từ ngày',exact:true}).boundingBox(),to=await page.getByRole('textbox',{name:'Đến ngày',exact:true}).boundingBox();
 expect(Math.abs(from.y-to.y)).toBeLessThan(2);expect(to.x).toBeGreaterThan(from.x);expect(from.height).toBeGreaterThanOrEqual(40);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
});
