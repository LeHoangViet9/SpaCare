# Ngày nghiệp vụ hóa đơn và lương dự kiến

Yêu cầu ngày 01/12/2026 áp dụng ưu tiên hơn mô tả lịch sử về kỳ hoa hồng hóa đơn. Thay đổi chỉ triển khai/kiểm tra local ở worktree outputs/spa-admin, nhánh feature/platform-spa-admin; không sửa dữ liệu vận hành hoặc backfill.

## Kết quả truy vết trước sửa

| Nội dung | Nguồn trước sửa | Hành vi sau sửa |
|---|---|---|
| Doanh thu, ngày hóa đơn | Invoice.createdAt; issuedOn gán 12:00 Việt Nam; report-read lọc/nhóm createdAt | Giữ nguyên |
| Thời điểm nhập | Invoice.recordedAt; timestamp các ledger/transaction | Giữ nguyên |
| Hoa hồng dịch vụ | earnedAt thường lấy performedAt/new Date | earnedAt căn cứ ngày hóa đơn, performedAt vẫn là thời điểm thực hiện |
| Hoa hồng sản phẩm/gói | openCommissionEarnedAt mặc định ngày ghi | Truyền ngày hóa đơn làm mốc kỳ |
| Kỳ lương | Payroll.month so với ledger.earnedAt, các tập ID gắn payroll khi duyệt | Giữ truy vấn earnedAt, cập nhật DRAFT cùng transaction và projection GET |
| Ngày thu | CashEntry.day từ receivedOn; Payment.createdAt/CashEntry.createdAt là ghi nhận | Giữ nguyên, không cascade theo ngày hóa đơn |
| Sửa ngày | Sửa Invoice.createdAt, giữ recordedAt; chưa chuyển earnedAt, thiếu action tính lại DRAFT | Chuyển ledger chưa chốt và tính lại cả kỳ cũ/mới |
| Đọc lương | DRAFT chủ yếu dùng snapshot; NOT_CREATED chưa có tổng dự kiến | Dùng nguồn live cho DRAFT/NOT_CREATED và tổng quan; không ghi khi GET |

Nguồn code: operations.ts (create, accrueCommission, syncSaleCommission, correctInvoiceDate, updateInvoice, cuối transaction tính lại DRAFT), product-commission.ts, commission-period.ts, invoice-adjustment.ts, invoice-replacement.ts, report-read.ts, payroll-read.ts và salary-overview.ts.

## Hành vi và giới hạn

Hóa đơn 01/11 nhập/thu 01/12 có doanh thu và hoa hồng tháng 11 nếu kỳ mở; phiếu thu ngày 01/12, thời gian nhập/thực hiện/stock không đổi. Sửa ngày chuyển `earnedAt` đúng ngày hóa đơn cho từng ledger chưa chốt, kể cả đổi ngày trong cùng tháng; giữ nguyên amount, beneficiary, source/attribution, ID và `createdAt`. Ledger có bằng chứng thuộc snapshot APPROVED/PAID được giữ nguyên riêng lẻ. Nếu sửa qua tháng và có bất kỳ ledger settled nào thì chặn toàn thao tác để bảo vệ kỳ đã chốt. Audit ghi danh sách/count ledger chuyển và giữ nguyên. Không tự quét/backfill toàn database. Thay thế tư vấn giữ earnedAt nguồn, và đã có trong nhóm mutation tự tính lại nháp. VOID tạo bút toán bù đúng kỳ nghiệp vụ mở; không dùng hoàn tiền để đảo sai sót.

Control, invoice version, idempotency và audit giữ trong transaction snapshot/majority; ghi tuần tự. Khi chuyển kỳ, mọi khoản đã thuộc lương chốt (cả payrollId và danh sách ID legacy) làm thao tác đổi tháng bị chặn 409, rollback toàn bộ. Chưa có cơ chế chuyển lịch sử chi trả giữa hai kỳ đã chốt. Theo cập nhật BR-PAYROLL-SNAPSHOT-PERIOD-001 (02/12/2026), khoản mới và điều chỉnh hóa đơn chưa chốt luôn bám theo ngày nghiệp vụ hóa đơn, không tự đẩy sang tháng kế tiếp chỉ vì có bản ghi Payroll APPROVED/PAID; chỉ bút toán bù của chính ledger đã thực sự chốt trong snapshot mới đi sau các kỳ đã có snapshot thực tế. Snapshot đã chốt thực sự không đổi vì GET hoặc mutation nguồn; bản ghi APPROVED/PAID cũ không có bằng chứng ledger snapshot được tính động theo earnedAt khi GET.

DRAFT được tính lại từ nguồn tại mutation, kể cả correctInvoiceDate; giữ metadata và createdAt. GET phản ánh nguồn hiện tại, không tạo Payroll hoặc thay trạng thái. NOT_CREATED có tổng dự kiến khi đã cài lương cơ bản; thiếu lương cơ bản giữ null. Khi duyệt DRAFT, refresh ledger trong cùng transaction rồi đối chiếu expectedTotal người dùng đã xem, kiểm attendanceDigest/pendingLeaves và quyền sở hữu từng ledger; không âm thầm duyệt số tiền mới hơn màn hình. Thưởng, phạt/khấu trừ, tạm ứng và điều kiện ngày nghỉ vẫn giữ. Tổng âm bị chặn duyệt và cần chủ spa đối soát. Snapshot APPROVED/PAID không đổi vì GET hoặc mutation nguồn.

Panel lương tải lại sau mutation, khi focus/trở lại tab và tối đa 30 giây khi trang hiển thị. Nút chỉnh nháp dùng để sửa cấu hình/thưởng/khấu trừ; không phải điều kiện làm mới hoa hồng. Không cần lập/duyệt/chi payroll để xem dự kiến. API không tự sửa dữ liệu khi đọc.

## Kiểm thử

- invoice-business-date-fixture.ts: model doubles, clock 01/12/2026, hóa đơn 01/11; hai KTV, hai người bán sản phẩm/quỹ 5% số lẻ, hai kỳ DRAFT; giữ dòng tiền/stock/recordedAt/performedAt và createdAt payroll/ledger; chuyển tháng, sửa cùng ngày để đối soát ledger sai kỳ, retry, lỗi audit rollback, VOID, PAID bất biến và khóa legacy APPROVED.
- invoice-adjustment-fixture.ts: CORRECT date-only chuyển hóa đơn tháng 12 → 11 → 10; gọi report-read để xác nhận doanh thu từng tháng và tổng cộng, employee commission theo earnedAt cho bốn ledger types, DRAFT payroll của kỳ cũ/mới, attribution/ID không đổi, khoản thu/công nợ độc lập, no-op không sinh adjustment/audit và ledger thiếu earnedAt bị từ chối.
- invoice-business-date-integration.ts: harness MongoDB local spacare_test; report doanh thu kỳ cũ/mới, thu tiền kỳ hiện tại, GET payroll dự kiến/salarySummary, refresh DRAFT khi duyệt không gọi savePayroll, rollback và khóa kỳ đã chốt.
- invoice-adjustment-business-date-integration.ts: MongoDB thật; doanh thu dùng hóa đơn dịch vụ thường, SESSION 0 đồng liên kết với purchase invoice/Treatment/TreatmentUse; xác nhận Payment của purchase được snapshot; mixed settled/unsettled same-month move riêng từng ledger, cross-month settled rejection, ledger-save rollback và snapshot/recalculation invariants.

Quy ước kỹ thuật hiện tại của `report-read.ts`: invoice count đếm mọi Invoice trong khoảng ngày, gồm cả SESSION 0 đồng; SESSION không cộng doanh thu hoặc công nợ vì total và paid đều bằng 0. Đây là mô tả hành vi code, không tự xác nhận chính sách đếm báo cáo mới.
- salary-overview/salary-table: chưa lập payroll vẫn có dự kiến, baseSalary chưa cài không bịa tổng; DRAFT đọc nguồn mới, APPROVED/PAID giữ snapshot. Bộ kiểm thử điều chỉnh/thay thế hiện có giữ các ca retry/rollback và nhân viên.

Các kỳ trên xác định theo Asia/Ho_Chi_Minh. Không nạp file env Preview/Production để chạy test. Không deploy/commit/push hoặc migration/backfill trong công việc này.
