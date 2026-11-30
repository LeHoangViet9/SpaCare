# Candidate riêng: hoa hồng bán sản phẩm

Ngày chuẩn bị: 30/11/2026. Nhánh `release/product-commission-rc1`, xuất phát trực tiếp từ `origin/main` tại `c46d8192ea7ec4098f0174589f4bcd3f738bf674`. Nguồn sản phẩm đã push là feature HEAD `ee6f864b4cf42ae6d2d7414a19e0d5067e3249ca`. Không merge nguyên nhánh feature; không push/PR/merge/deploy trong lượt này.

Yêu cầu mới nhất cho phép chuẩn bị nhánh release riêng để review main. Các dòng phạm vi “chỉ feature/Preview” trong tài liệu nguồn ngày 29/11 là lịch sử; candidate này không tự cho phép phát hành Production hoặc chạy migration/backfill.

## Commit được chọn và phụ thuộc

| Commit release | Nguồn | Nội dung |
| --- | --- | --- |
| e305357 | 0b8004c | 5% thực thu cộng dồn/floor, product ledger, adjustment delta, payroll/report/export, hồi quy. Giải quyết conflict docs bằng đúng các đoạn hoa hồng, không kéo context public/ảnh. |
| 26c1dc1 | 72aa5fd | ProductSellerField và payload; backend active/cùng spa/quyền; tách seller khỏi creator, cập nhật fixture thiếu seller. |
| ff6b931 | phần chọn lọc 5fb883e | financialRevision khi chuẩn hóa paid/credit sau hoàn, helper kỳ còn mở và hồi quy. Không lấy nguyên commit. |
| c888a9a | 32f2292 | Chi tiết sản phẩm một lần, seller snapshot riêng, legacy fallback, lịch sử tiếng Việt và fallback mã sự kiện. |
| be9a748 | ee6f864 | Thẻ Hoa hồng gọn, badge payroll, ẩn sourceId, giữ nút mở invoiceId; tests responsive. |
| Commit chốt candidate ở HEAD | hồi quy/bản kê riêng release | Ca thật trên DB test 50.000đ → 2.500đ, retry, seller khác creator, report/payroll/export không cộng đôi và reversal không đổi stock; tài liệu này. Xem git log origin/main..HEAD để lấy SHA. |

Phụ thuộc giữ lại từ 5fb883e: `syncSaleCommission` dùng chung cho bán gói và hóa đơn hỗn hợp gói/sản phẩm. Delta gói trên hóa đơn hỗn hợp cũng phải đi kỳ mở để không mắc kẹt trong lương đã chốt trong khi delta sản phẩm đã chuyển kỳ. Thay đổi earnedAt áp dụng cả nhánh gói đơn/chia nhiều người của helper chung; không thay quỹ/cách chia, không cập nhật ledger cũ. Đây là thay đổi tài chính dùng chung cần reviewer chú ý, không phải tính năng bán gói mới.

Backend hành động/adjustment, helper hoa hồng và hai component chi tiết/Hoa hồng được đối chiếu với feature ee6f864, không có khác biệt ngoài cơ sở main của các tính năng đã loại. Schema chỉ thêm snapshot seller/version/accrued và PRODUCT_SALE; không thay Spa, User hoặc vai trò.

## Đã loại khỏi candidate

- `83c9dfa`: routing `/s/{slug}`, publicEnabled/active/slug trên Spa, booking theo slug và đổi URL cũ.
- `01c3c23`: quyền ảnh công khai/nội bộ, v2 URL/cache và chỉnh danh sách sản phẩm.
- `6705ce5`, `e92163c`, `7751127`: trigger deployment, origin Preview và ignore Vercel local.
- Phần DB/Preview guard, index slug, scripts public-spa-index và runbook phát hành chung trong `5fb883e`.
- Toàn bộ reset mật khẩu Preview, CLI cấp spa/provenance/schema, test provisioning, test/audit tenant local và báo cáo audit chung chưa push.
- Test unique slug lẫn trong product-commission-integration của 5fb883e cũng bị bỏ; không đưa public-spa-index vào chỉ để chạy test ngoài phạm vi.

Không có thay đổi package.json/package-lock, auth, db connection, API/page công khai, image route, Spa/User, migration/seed, môi trường Vercel/Atlas hoặc secret trong diff release. Các hành vi sẵn có của origin/main ở những nơi này được giữ nguyên, kể cả giới hạn/rủi ro cũ; không tuyên bố candidate hoa hồng đã sửa chúng.

## Kiểm chứng trực tiếp trong checkout release

| Lệnh | Kết quả cuối |
| --- | --- |
| npm.cmd test | 282/282 đạt, 0 skip/fail; không chứa test reset/provisioning local |
| SPACARE_TEST_MONGOD trỏ binary local; node --import tsx scripts/run-cash-flow-integration.mjs | 79/79 đạt, rs0/spacare_test/dbpath mới, runner exit 0 |
| node scripts/test-input-ui.mjs rồi Chrome cài sẵn, SPACARE_UI_EXTERNAL_SERVER=1, npm.cmd run test:ui -- --workers=2 | 122/122 desktop/mobile đạt |
| npm.cmd run typecheck | Đạt |
| npm.cmd run build | Đạt; cảnh báo middleware deprecated có sẵn |
| git diff --check và git diff --check origin/main...HEAD | Đạt |

Tất cả chạy với cwd checkout release, không lấy kết quả feature để suy đạt. Dependency node_modules dùng junction tới bộ cài hiện có, package/lock của release giữ đúng main; không chép env/secret. Mongo binary chỉ dùng làm server tạm trên loopback, không tái sử dụng DB đang chạy. Không dùng database Production hoặc dữ liệu khách thật.

Ca acceptance bổ sung trong product-commission-integration:

- Bán 1 sản phẩm giá 50.000đ, chọn STAFF khác OWNER lập hóa đơn; DTO giữ creator và productSellerId/productSellerName riêng.
- Thu và retry cùng key: đúng 1 Payment, đúng 1 product commission = 2.500đ; report employee, payroll product/sales totals và bảng kê đều chỉ tính 2.500đ.
- Đảo khoản thu và retry đảo: tổng product commission về 0, không xuất kho lần hai hoặc tự nhập trả hàng.
- Hồi quy có sẵn vẫn chạy: giảm giá, nhiều đợt, hỗn hợp dịch vụ/gói/sản phẩm, floor VNĐ, rollback, hoàn một phần → metadata → thu tiếp, immutable payroll APPROVED/PAID và kỳ mở, ID/role seller sai, no-backfill và snapshot, CSV/PDF.

Lượt đầu integration/build bị lỗi trùng tên biến trong test acceptance mới, đã sửa tên biến và chạy lại đạt; không tính lượt lỗi là đạt. Log cuối nằm trong outputs/release-{unit,integration-final,ui,typecheck,build-final}.log của checkout này.

## Kết luận review

**Đủ điều kiện mở PR review riêng về phạm vi hoa hồng**, sau khi người dùng cho phép push/tạo PR. Đây không phải phê duyệt merge hoặc Production. Các gate review/checks trên merge result, backup/rollback, DB/index thực tế và cấu hình deployment vẫn cần làm trước phát hành.

Đặc biệt: release cố ý không sửa route ảnh public/immutable và public booking cũ của main. Các rủi ro cách ly/public/cache đã được audit ở nhánh feature không được giải quyết bởi PR này. Nếu cổng Production toàn hệ thống còn chặn các mục đó, phải xử lý ở release bảo mật riêng hoặc quy trình được duyệt; không giấu bằng cách kéo tính năng ngoài phạm vi vào candidate hoa hồng.

Working tree feature gốc được giữ nguyên; đã hash mọi file local ban đầu (bao gồm reset/provisioning) trước/sau. Không stage hoặc commit chúng. Nhánh main và feature vẫn giữ nguyên HEAD; chỉ nhánh release có các commit chuẩn bị review.

## Danh sách file của candidate

Danh sách đầy đủ được ghi bên dưới từ diff với origin/main; dùng `git diff --name-only origin/main...HEAD` để kiểm tra lại trước PR.

- `docs/API.md`
- `docs/BRD.md`
- `docs/BUSINESS_RULES.md`
- `docs/DATA_MODEL.md`
- `docs/DESIGN.md`
- `docs/PRODUCT_COMMISSION.md`
- `docs/PRODUCT_COMMISSION_RELEASE.md`
- `src/app/ui.css`
- `src/components/cashier.tsx`
- `src/components/invoice-detail.tsx`
- `src/components/payroll.tsx`
- `src/components/product-seller-field.tsx`
- `src/components/reports.tsx`
- `src/components/salary-table.tsx`
- `src/lib/audit-view.ts`
- `src/lib/cashier-cart.ts`
- `src/lib/commission-period.ts`
- `src/lib/export-read.ts`
- `src/lib/invoice-adjustment.ts`
- `src/lib/invoice-product-view.ts`
- `src/lib/models.ts`
- `src/lib/operations.ts`
- `src/lib/payroll-read.ts`
- `src/lib/payroll-rules.ts`
- `src/lib/product-commission-rules.ts`
- `src/lib/product-commission.ts`
- `src/lib/product-rules.ts`
- `src/lib/report-read.ts`
- `src/lib/salary-overview.ts`
- `tests/audit-view.test.mjs`
- `tests/cash-card-operation-fixture.ts`
- `tests/cashier-cart-fixture.ts`
- `tests/commission-period-fixture.ts`
- `tests/commission-period.test.mjs`
- `tests/input-ui-fixture.tsx`
- `tests/input-ui.spec.mjs`
- `tests/integration.test.ts`
- `tests/invoice-amount-cash-flow-fixture.ts`
- `tests/invoice-discount-integration.ts`
- `tests/invoice-product-view.test.mjs`
- `tests/multi-use-invoice-push-fixture.ts`
- `tests/pdf-export-fixture.ts`
- `tests/product-commission-fixture.ts`
- `tests/product-commission-integration.ts`
- `tests/product-commission.test.mjs`
- `tests/product-seller-input.ts`
- `tests/receipt-creation-fixture.ts`
- `tests/split-payment-fixture.ts`
