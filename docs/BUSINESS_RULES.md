# SpaCare — Quy tắc nghiệp vụ

## BR-CASH-OPENING-001 — Điều chỉnh tiền đầu ngày và Tổng quan Chi — 14/12/2026

**CONFIRMED theo yêu cầu mới nhất:** chỉ OWNER được điều chỉnh tiền đầu ngày khi bản ghi `Day` đang `OPEN`; bắt buộc nhập lý do. Ngày `CLOSED` không được sửa trực tiếp: OWNER phải dùng luồng Mở lại sổ hiện hữu. Ngày tương lai và số tiền âm/không nguyên/vượt giới hạn bị từ chối. Điều chỉnh có thể áp dụng cho ngày quá khứ chỉ khi đã được mở lại.

Điều chỉnh chỉ thay `Day.opening`; không tạo, sửa hoặc xóa `CashEntry`, và không ảnh hưởng doanh thu, chi phí, công nợ hay tiền cọc. Số dư ngày mở được tính lại từ opening mới và các dòng tiền hợp lệ hiện có. Lưu before/after, Day ID, actor, thời điểm và lý do trong Audit cùng transaction. Dùng Idempotency-Key và Control transaction hiện có; `expectedOpening` bắt stale update để không ghi đè một điều chỉnh cạnh tranh. Không thêm schema/index/migration.

Tổng quan OWNER hiển thị thẻ **Chi** thay cho **Cọc còn sử dụng**. Giá trị là tổng `CashEntry` OUT hợp lệ trong ngày hiện tại Việt Nam UTC+7, cùng rule loại dòng đã reversed và bút toán đảo liên kết đang dùng bởi sổ quỹ/báo cáo. Không đổi logic đặt cọc.

## BR-INV-CORRECT-VOID-002 — OWNER xác nhận chỉnh sửa, hủy và hoàn buổi — 08/12/2026

**CONFIRMED theo quyết định OWNER:** chỉ OWNER được CORRECT/VOID; backend xác minh quyền trong phiên và transaction. Form có preview before/after, lý do, tác động tài chính/quyền lợi và lưu actor/thời điểm. CORRECT không tạo phiếu thu từ `paid`, không tự hoàn tiền và không đổi ngày thu/thời điểm nhập. Payroll DRAFT cập nhật theo quy tắc hiện hành; APPROVED/PAID và ledger gốc không bị ghi đè.

OWNER được sửa ngày, khách, dịch vụ/sản phẩm/gói, số lượng, giá/giảm/tổng, nhân viên/KTV/người bán theo dòng khi backend chứng minh đối soát được. Đổi khách chỉ cho phép khi không có khoản thu/cọc/thẻ, lịch hẹn, lượt dùng, hoa hồng, quà/thẻ tặng, xuất kho hoặc tham chiếu chuyển sổ/đã phát sinh cần chuyển; các gói chưa dùng được chuyển cùng invoice và phải cùng spa. Thiếu hoặc không khớp nguồn thì chặn với lý do cụ thể. Sửa sản phẩm phải bù movement kho; sửa nhân viên phải bù hoa hồng theo rule hiện hành. Không sửa lịch sử tài chính/buổi đã chốt.

VOID giữ Invoice trạng thái `CANCELLED`, snapshot trước hủy, actor/thời gian/lý do; giữ mọi `TreatmentUse`, Payment, ledger, invoice và movement gốc. Không tự hủy lịch, hoàn tiền thật hoặc nhập kho nếu chưa xác nhận hàng trả. OWNER chọn giữ quyền lợi, dừng quyền lợi chưa dùng, và/hoặc yêu cầu hoàn bù từng lượt sử dụng đã ghi nhưng chưa thực hiện dịch vụ. Lượt có chữ ký, lịch hẹn COMPLETED hoặc bằng chứng thực hiện bị chặn theo luồng thường.

J1 — theo OWNER: mọi luồng `recordUse` hiện tại tạo TreatmentUse sau khi ghi nhận buổi đã thực hiện, gồm `performedAt` và snapshot xác nhận. Vì chưa có loại evidence nguồn được xác nhận cho TreatmentUse bị ghi nhầm nhưng chưa thực hiện, restoration hiện bị khóa cho mọi TreatmentUse; checkbox, invoice hủy hoặc Appointment CANCELLED không ghi đè evidence thực hiện. Các trường hợp này cần OWNER đối soát riêng, không sửa TreatmentUse/counter tự động.

Hoàn buổi cần checkbox xác nhận nguyên văn “Tôi xác nhận khách chưa thực hiện dịch vụ này” và lý do bắt buộc. Mỗi `TreatmentUse` chỉ hoàn một lần. Số dùng hiệu lực = số lượt `TreatmentUse` gốc trừ các adjustment hợp lệ. Chỉ hỗ trợ tự động khi quota nền và counter khớp lịch sử: gói SESSIONS phải chứng minh `totalSessions - remaining` (hoặc `openingRemaining - remaining` với gói chuyển sổ) khớp số lượt hiệu lực; TIME phải có thời hạn, `usedSessions` và lịch sử số lượt liên tục khớp nhau. Gói chuyển sổ thiếu quota/counter nền cũng bị chặn. Counter lệch, thiếu quota, thiếu số thứ tự hoặc adjustment không khớp thì fail-closed, không tự suy diễn/sửa counter/ghi một phần; hướng OWNER đối soát riêng. Gói mở không giới hạn chỉ được xử lý nếu các điều kiện nền TIME nêu trên đều chứng minh được.

Action `treatment` hiện chỉ nhận tổng buổi cố định; server ghi rõ `packageType=SESSIONS` để counter dùng sau này có loại gói xác định. Hồ sơ cũ thiếu loại/quota nền vẫn bị chặn, không backfill.

Nếu sau này có luồng restoration được OWNER xác nhận, hóa đơn SESSION phải tồn tại cùng spa, liên kết chính xác tới lượt/liệu trình, đã hủy có actor/lý do và không có dấu vết thực hiện, ảnh hưởng tiền, khoản thu/cọc/thẻ hoặc ledger hoa hồng. Appointment trực tiếp/cùng Treatment phải cùng spa, khớp Treatment/customer/service, ở trạng thái CANCELLED và có lý do khớp Audit hủy; thiếu hoặc sai quan hệ chặn. Kiểm tra trong transaction; dữ liệu liên kết thay đổi làm preview cũ mất hiệu lực. Báo cáo số buổi nhân viên chỉ trừ adjustment hợp lệ cùng spa, liên kết đúng lượt/liệu trình/hóa đơn, có actor và snapshot hợp lệ; adjustment sai hoặc trùng không làm giảm số liệu.

Adjustment là append-only và có unique theo `(spaId,treatmentUseId)`; cập nhật counter, adjustment, InvoiceAdjustment, Audit, VOID và idempotency trong cùng transaction tuần tự. Retry/đồng thời không tạo trùng; lỗi bất kỳ rollback toàn bộ.

## BR-PAYROLL-SNAPSHOT-PERIOD-001 — 02/12/2026

CONFIRMED theo yêu cầu mới nhất (Phương án C): SpaCare hiện chưa áp dụng quy trình chốt lương hàng tháng. Hoa hồng phát sinh mới, hoa hồng điều chỉnh và hoa hồng khi đổi ngày hóa đơn luôn bám theo tháng của ngày nghiệp vụ hóa đơn (`Invoice.createdAt`), **không** tự động đẩy `earnedAt` sang tháng kế tiếp chỉ vì tồn tại bản ghi `Payroll` có `status` `APPROVED`/`PAID`.

CONFIRMED: chỉ bảo vệ đúng các ledger đã thực sự được chốt trong một snapshot bảng lương hợp lệ, và không khóa toàn bộ nhân viên hoặc toàn bộ tháng chỉ dựa trên sự tồn tại của `Payroll` `APPROVED`/`PAID`:
- **Bằng chứng snapshot thực tế** (`isSettledPayrollSnapshot`): bản ghi `Payroll` `APPROVED`/`PAID` có ít nhất một ledger ID trong `commissionIds` / `invoiceLineCommissionIds` / `saleCommissionIds` / `sharedSaleCommissionIds`, hoặc có ledger đang gắn `payrollId` trỏ về bảng lương đó, hoặc có dấu vết duyệt/chi thực tế (`approvedBy` + `approvedAt` / `paidBy` + `paidAt` / `receiptId`) đối với kỳ có `commissionTotal === 0` và `commissionCount === 0`.
- Bản ghi `Payroll` cũ chỉ có trạng thái `APPROVED`/`PAID` nhưng **không có bằng chứng ledger snapshot** không làm khóa kỳ hóa đơn, không chặn sửa nội dung/thay tư vấn và không đóng băng số hiển thị trên bảng lương: `readPayroll` / `salaryOverviewRows` tính động hoa hồng và tổng theo `earnedAt` mà không xóa hay sửa trực tiếp bản ghi lịch sử.
- Khi ledger của chính hóa đơn **đã thực sự thuộc snapshot chốt lương** (có `payrollId` không phải `DRAFT` hoặc nằm trong `*CommissionIds` của payroll `APPROVED`/`PAID`): giữ nguyên bất biến snapshot; chặn đổi tháng/xóa/hủy/thay tư vấn làm thay đổi ledger đã chốt; nếu phát sinh bút toán bù `adjustInvoice` cho chính ledger đã chốt đó thì bút toán bù vẫn đi vào kỳ mở sau các kỳ có snapshot chốt thực sự.

Quy tắc này thay thế phần của `BR-INVOICE-BUSINESS-PERIOD-001` (và các mục `Bút toán bán hàng sau khi chốt lương` trước đó) về việc tự động đẩy khoản mới/điều chỉnh sang tháng mở tiếp theo hoặc khóa toàn bộ tháng/nhân viên chỉ theo `Payroll.status in ['APPROVED', 'PAID']`. Không mở rộng quyền sửa hóa đơn đã thanh toán; mọi giới hạn hiện có của `updateInvoice`/`applyInvoiceAdjustment`/`replacePackageAdvisor` về khoản thu, kho, quyền lợi và chữ ký được giữ nguyên.

## [Đã được cập nhật một phần bởi BR-PAYROLL-SNAPSHOT-PERIOD-001] BR-INVOICE-BUSINESS-PERIOD-001 — 01/12/2026

CONFIRMED theo yêu cầu mới nhất: kỳ doanh thu/hoa hồng hóa đơn theo ngày nghiệp vụ, độc lập thời điểm nhập và thực thu. Với kỳ mở, hóa đơn tháng 11 nhập/thu tháng 12 tạo hoa hồng tháng 11; chuyển ngày qua tháng chuyển các ledger chưa chốt trong cùng transaction và tính lại DRAFT cả hai kỳ. Không đổi createdAt của ledger/payroll, nguồn/amount/ID ledger, lịch sử thu, tồn kho hoặc performedAt chỉ để chuyển kỳ. Giữ quỹ sản phẩm 5% cộng/làm tròn cấp tổng rồi phân bổ tỷ trọng; hai KTV vẫn lưu đủ, hoa hồng cố định chỉ cho người chính.

CONFIRMED: số dự kiến không cần duyệt/chi hoặc bấm cập nhật để thấy số mới. APPROVED/PAID không đổi. PROPOSED kỹ thuật: dùng Invoice.createdAt làm ngày nghiệp vụ theo contract hiện có, recordedAt là nhập liệu, ledger.earnedAt là kỳ được trả; khoản mới/điều chỉnh nhắm kỳ đã chốt đi theo cơ chế kỳ mở đầu tiên hiện có. Chưa có cơ chế an toàn chuyển cả ledger đã gắn payroll chốt: từ chối đổi tháng hóa đơn đó bằng 409 để đối soát, kể cả tham chiếu payroll legacy. Xem [bản đồ ngày, phạm vi và kiểm thử](INVOICE_BUSINESS_DATE.md). Quy tắc mới ưu tiên hơn phần lịch sử mô tả sửa ngày không ảnh hưởng kỳ hoa hồng.

## Nguồn đăng nhập Preview — 01/12/2026

PROPOSED kỹ thuật theo yêu cầu sửa 403: backend giữ kiểm tra nguồn trước xác thực/ghi dữ liệu; chỉ bổ sung HTTPS origin chính xác của deployment/nhánh từ biến hệ thống Vercel khi `VERCEL=1`, `VERCEL_ENV=preview`. Production vẫn chỉ tin `APP_ORIGIN`. Không wildcard Vercel, không tin header Host/Referer để cấp quyền nguồn, không thay mật khẩu/session/quyền tenant hoặc dữ liệu. Chi tiết tại [API](API.md) và [cấu hình Preview](PREVIEW_ORIGIN.md).

## Index bảo vệ throttle đăng nhập — 01/12/2026

PROPOSED kỹ thuật: LoginAttempt cần unique index trên `key` và TTL index `expiresAt=0` trước khi ghi bộ đếm. Setup quản trị đảm bảo index theo cách bổ sung/idempotent, không drop hoặc thay index hiện hữu; tenant và platform login từ chối ghi bộ đếm bằng 503 nếu index không khớp/chưa sẵn sàng. Request đăng nhập không tự tạo index. Không thay đổi chính sách/ngưỡng throttle nghiệp vụ trong nội dung này.

## BR-PLATFORM-IMPORT — 01/12/2026

CONFIRMED: chỉ PLATFORM_ADMIN hoạt động; chọn và hiển thị rõ spa đích, xem trước rồi xác nhận, mọi đọc/ghi giới hạn đúng spa; không tin tenant ID client làm căn cứ quyền. Không nhập credentials/tài khoản nhân viên hoặc tài chính; mặc định không ghi đè. Audit thành công ghi actor/tenant/thời gian/loại/số lượng/mã lô, không chứa nội dung file.

PROPOSED kỹ thuật: create-only cho khách hàng/dịch vụ/sản phẩm; trùng SKIP mặc định hoặc ERROR chặn cả lô, không cập nhật/rollback. Preview 30 phút thuộc actor; commit xác nhận tên spa, đối chiếu lại digest trong transaction, retry lô thành công không ghi lặp. Khóa revision admin/Control, ghi tuần tự và audit nguyên tử; không đổi giá, quy tắc hoa hồng hoặc tồn kho vận hành. Chi tiết khóa trùng/giới hạn xem [PLATFORM_DATA_IMPORT.md](PLATFORM_DATA_IMPORT.md).

## BR-INVOICE-LINE-PEOPLE — 30/11/2026

CONFIRMED: mỗi dòng sản phẩm có người bán riêng, tên lấy từ nhân sự cùng spa đã được backend xác thực. Quỹ sản phẩm vẫn `floor(floor(netPaid × productGross / allGross)/20)` như trước. Chia quỹ theo tỷ trọng thực thu sản phẩm của từng người, phần lẻ ổn định; không làm tròn quỹ riêng từng người hoặc cộng lặp theo số sản phẩm. Dịch vụ giữ đủ danh sách KTV theo thứ tự chọn; hoa hồng cố định chỉ thuộc người đầu, người cùng thực hiện không phát sinh hoa hồng thứ hai. Người thao tác/thu tiền tiếp tục lưu riêng.

PROPOSED kỹ thuật: dùng tỷ trọng gross đã gộp theo staffId, tương đương tỷ trọng thực thu chính xác trước làm tròn vì mọi dòng dùng chung hệ số netPaid/allGross. Phân bổ số nguyên bằng phần nguyên, chia VNĐ còn lại cho số dư lớn nhất, hòa thì staffId chuẩn hóa tăng dần. Tính target cộng dồn rồi ghi delta so ledger của từng người, nên chia đợt/retry không cộng trùng; có thể có bút toán cân lại 1 VNĐ do phần lẻ. Đổi người bán ở form Sửa hóa đơn dùng preview/phiên bản/idempotency và bút toán bù hiện có; khóa nguồn thuộc lương đã chốt giữ nguyên. Không migration hoặc hồi tố hóa đơn thiếu phiên bản hoa hồng sản phẩm.

## BR-CUSTOMER-PHONE-OPTIONAL / BR-PAYROLL-AUTO-DRAFT — 30/11/2026

CONFIRMED: thêm/sửa khách cho phép bỏ số điện thoại, kể cả chuỗi rỗng hoặc khoảng trắng. Giá trị trống không tham gia kiểm trùng; số có nhập giữ chuẩn hóa 0/+84 và 10–11 chữ số, kiểm trùng trong spa, loại chính khách khi sửa. Không đổi yêu cầu số điện thoại đăng nhập nhân viên hoặc đặt lịch công khai.

CONFIRMED: lương nháp tự cập nhật hoa hồng đủ điều kiện khi nguồn bán hàng đổi; không thay lương đã duyệt/chi. PROPOSED kỹ thuật: sau mutation hoa hồng, trong cùng Control transaction, đọc lại bốn ledger theo nhân viên/spa/tháng/quyền sở hữu, thay tổng và danh sách ID của DRAFT rồi audit. Không cộng vào tổng cũ, không ghi qua GET, không bỏ kiểm expectedTotal và tập ledger lúc duyệt. Nghỉ/chính sách thay đổi vẫn giữ kiểm attendanceDigest hiện có. Nếu tổng phải trả âm, giữ guard không cho tổng âm, đánh dấu nháp cần đối soát; không tự đặt cách thu hồi khoản vượt lương.

Sửa kỹ thuật immutable: tự tính DRAFT chỉ gán các tổng, số lượng, danh sách ID ledger, earnedBase/leaveDeduction/total và cờ needsRecalculation qua fillPayroll. Không gán lại snapshot document hoặc các trường `_id`, `spaId`, `createdAt`, `updatedAt`; save trong transaction để Mongoose quản lý updatedAt. Giữ nguyên strict/immutable/timestamps và trạng thái bảng lương.

Đối chiếu 01/12/2026: thay tư vấn gói cũng thuộc mutation tự tính DRAFT. needsRecalculation=false là hợp lệ khi tổng tiền và tập ID ledger đã được tính lại trước commit; không yêu cầu true chỉ vì nguồn vừa thay đổi. Nếu tổng phải trả âm, giữ true để đối soát theo guard hiện có. Trường hợp người còn lại giữ cùng số tiền nhưng thay tập ID vẫn phải cập nhật snapshot. Không bỏ kiểm số tiền/ledger/attendance lúc duyệt; APPROVED/PAID giữ nguyên. Xem [INVOICE_REPLACEMENT.md](INVOICE_REPLACEMENT.md).

## BR-PLATFORM-SPA-001 — 30/11/2026

CONFIRMED bổ sung: createSpa không đưa mật khẩu vào fingerprint nhanh. Retry phải kiểm cả metadata và mật khẩu bằng cơ chế chậm có salt hoặc HMAC có khóa riêng. Suspend giữ event nhưng không tạo reminder/event mới và không gửi dữ liệu từ event đang chờ; spa khác tiếp tục hoạt động. Sửa tên/email/phone OWNER không nhận active; bật/tắt riêng, phiên bản cũ trả 409. Thay quy tắc sửa thông tin/active chung ở mô tả MVP bên dưới.

PROPOSED kỹ thuật: PlatformRequest v2 fingerprint chỉ SHA-256 metadata không có password; credentialHash select:false dùng cùng hash scrypt có salt của lần tạo, chỉ phục vụ so retry, không vào audit/response. Legacy request thiếu version 2 bị từ chối 409. updateOwner và setOwnerStatus đều nhận expectedUpdatedAt; updatedAt được tăng đơn điệu trong Control transaction. Suspend thu hồi Session và chuyển PENDING outbox sang SKIPPED cùng transaction; reactivation không gửi lại event SKIPPED. Producer kiểm Spa active trong transaction; dispatcher kiểm lại ngay trước mỗi lần gửi. Push đã rời máy chủ trước suspend không thể thu hồi.

CONFIRMED: PLATFORM_ADMIN có quyền quản lý spa và OWNER theo phạm vi MVP đã yêu cầu; OWNER/STAFF bị từ chối ở server, không có đăng ký spa công khai. Tạo đúng một OWNER active cùng Spa/Control trong transaction; trùng slug/email/phone hoặc lỗi audit phải rollback. Sửa OWNER phải thuộc đúng spa và giữ role OWNER; không cho đổi spaId hoặc nâng role. Không xóa cứng spa/dữ liệu vận hành. Audit gồm người thao tác, spa mục tiêu, hành động và thời điểm, không mật khẩu/token.

PROPOSED kỹ thuật: tách PlatformAdmin/PlatformSession khỏi User/Session. Spa mới active=true, publicEnabled=false ở giao diện (server yêu cầu boolean tường minh). Tạm ngưng thu hồi mọi tenant session; kích hoạt lại không khôi phục session cũ. Sửa thông tin/active OWNER hoặc lệnh thu hồi phiên xóa session đúng spa/user; không sửa mật khẩu đã lưu. Mọi mutation có Idempotency-Key, khóa PlatformAdmin và Control theo spa trong transaction, revalidate quyền từ DB. Slug được chuẩn hóa chữ thường, 2–63 ký tự a-z/0-9/gạch nối, cấm tên route dành riêng. Email/phone giữ quy tắc global unique đang dùng. Spa legacy thiếu active được coi đang hoạt động, thiếu publicEnabled không công khai; không backfill dữ liệu.

## Bút toán bán hàng sau khi chốt lương — 29/11/2026

PROPOSED kỹ thuật sửa lỗi trong cơ chế ledger hiện hành: bút toán mới bán gói (một/nhiều người) và sản phẩm cùng dùng kỳ earnedAt đầu tiên từ tháng hiện tại chưa APPROVED/PAID của đúng người/cùng spa. Giữ số tiền, quỹ 5%, chia đều, source/idempotency và thời điểm phiếu tiền; không sửa bảng lương đã chốt. Tránh bút toán âm/dương mới bị kẹt ở tháng đã khóa do payroll chỉ lấy earnedAt trong tháng. Không di chuyển hoặc backfill ledger lịch sử; khoản kẹt đã tồn tại cần đối soát riêng.

## Đối soát sau hoàn tiền khi sửa metadata — 29/11/2026

PROPOSED kỹ thuật sửa lỗi theo quy tắc thực thu đã CONFIRMED: CORRECT có thể chuyển paid gộp của hóa đơn đã hoàn tiền sang paid sau hoàn ngay cả khi chỉ đổi mô tả/hạn. Nếu paid hoặc adjustmentCredit đổi thì phải ghi financialRevision; các khoản thu/điều chỉnh sau đó không trừ refunded lịch sử thêm lần nữa. Không tạo thu/hoàn, không đổi tỷ lệ 5%, không sửa ledger gốc hoặc payroll đã chốt. Kiểm thử dữ liệu giả tái hiện hoa hồng sản phẩm 18 thay vì 20 trước sửa và 20 sau sửa.

## BR-PRODUCT-SELLER-001 — Chọn người bán thực tế — 29/11/2026

CONFIRMED: giỏ có sản phẩm bắt buộc chọn người bán. STAFF mặc định chọn chính mình trên UI; OWNER/nhân sự có cashier được chọn người khác. Backend tra lại User cùng spa đang active, role OWNER/STAFF theo nhóm người hưởng hiện có, và kiểm quyền chọn khác; không tin ID/tên/quyền client. Quyền bán sản phẩm vẫn yêu cầu OWNER/cashier như hiện hành, không cấp quyền bán mới cho STAFF thường. OWNER để trống ban đầu để chủ động chọn. Thiếu người bán chặn toàn giao dịch, kể cả sản phẩm 0đ. Không nhận tỷ lệ hoa hồng từ client; cố định 5% phần thực thu sản phẩm theo cơ chế cộng dồn hiện có.

Invoice.createdBy/creatorName, StockMovement.actorId/actorName và Audit.actorId giữ người thực hiện; productSellerId/productSellerName và ledger staffId/staffName giữ người bán được xác thực/snapshot. Tách với KTV và tư vấn bán gói; không ảnh hưởng hoa hồng dịch vụ/gói, thanh toán, kho, payroll chốt hoặc dữ liệu cũ. Quyết định này thay phần tự lấy người thao tác trong BR-PRODUCT-COMMISSION-001, chỉ cho giao dịch bán mới, không đổi người bán lịch sử qua khoản thu sau đó.

## BR-PRODUCT-COMMISSION-001 — 29/11/2026

CONFIRMED: hoa hồng bán mọi sản phẩm = 5% phần thực thu cho sản phẩm, cộng dồn và floor VNĐ; thu lại/retry không ghi trùng. Người bán là OWNER/STAFF đang thực hiện bán từ phiên đã kiểm active/cashier/cùng spa ở backend, không phải người thu nợ sau đó, tư vấn khách hoặc KTV. Tên người hưởng/sản phẩm giữ snapshot. Bao phủ sellProduct, productInvoice, additionalProducts và checkout được hỗ trợ. Tổng bán hàng/lương STAFF/báo cáo gồm PRODUCT_SALE, phân biệt nhãn Bán sản phẩm · 5% với Bán gói. Không hồi tố hoặc sửa lương APPROVED/PAID; giữ quyền và cơ chế ledger điều chỉnh hiện hành.

PROPOSED kỹ thuật đang áp dụng: phân bổ thực thu cộng dồn theo tỷ trọng tổng giá trị dòng sản phẩm trên tổng giá trị mọi dòng, trước giảm giá; giảm giá chung được chia cùng tỷ trọng. BigInt bảo toàn VNĐ khi nhân/chia; target=floor(floor(netPaid × productGross / allGross)/20), ledger chỉ ghi target − accrued. Hóa đơn mới vừa sản phẩm vừa gói áp cùng tỷ trọng cho phần gói, quỹ gói vẫn 5%/chia đều hiện hành; không lấy tiền sản phẩm tính thêm bán gói. Không đổi hóa đơn thiếu productCommissionVersion=1. Bút toán đảo/điều chỉnh âm chuyển vào kỳ lương đầu tiên chưa chốt; nháp cần cập nhật. Hoàn adjustmentCredit sau giảm nghĩa vụ không trừ hoa hồng lần hai. Giới hạn và ví dụ tại [PRODUCT_COMMISSION.md](PRODUCT_COMMISSION.md).

## Ghi nhận dùng gói theo khách đứng tên — 13/11/2026 (ưu tiên mới nhất)

CONFIRMED — BR-TRT-OWNER-USE-001 theo yêu cầu mới nhất, mỗi TreatmentUse mới gắn customerId và ownerCustomerId lấy từ Treatment.customerId đã kiểm tra cùng spa. Không thu thập tên, điện thoại hoặc hồ sơ người nhận riêng khi dùng/tặng lượt gói. Mỗi lượt thành công trừ đúng một buổi SESSIONS, retry cùng Idempotency-Key không trừ lại và lỗi rollback toàn bộ. Giỏ nhiều lượt tường minh vẫn trừ một buổi cho từng lượt. Quy tắc TIME, quota, số thứ tự buổi, ngày thực hiện, KTV, hoa hồng và quyền giữ như hiện tại.

Quyết định này thay yêu cầu ghi người nhận/chữ ký theo người nhận trong BR-TRT-003 cho dữ liệu mới. Các chữ ký chung vẫn dùng quy tắc hiện có của luồng hóa đơn/lịch hẹn; lịch sử chữ ký và người nhận riêng đã lưu được bảo toàn. PROPOSED kỹ thuật, use cùng sessions[], invoice.treatments[] và completeTreatmentAppointment.treatments[] bỏ recipientCustomerId/recipientName/recipientPhone/isShared khỏi payload hỗ trợ. use/sessions[] strict từ chối trường dư trước khi ghi. invoice.treatments[] và completeTreatmentAppointment.treatments[] giữ cơ chế loại field dư hiện có, nên payload cũ không sinh thông tin người nhận. Signature tham chiếu lượt đầu chỉ khi digest chữ ký trùng; các chữ ký riêng đã gửi theo lượt vẫn được giữ đúng.

## BR-INV-PACKAGE-PRINT-001 — Số buổi trên bản in — 13/11/2026

CONFIRMED theo yêu cầu người dùng, bản in gói theo số buổi hiển thị “Buổi X/Y · Còn lại: Z buổi”. Chỉ dùng quyền lợi gói và lượt sử dụng đã lưu. Chưa dùng buổi thì chỉ hiện số còn lại bằng tổng số buổi. Mỗi gói có số liệu riêng, dịch vụ lẻ và sản phẩm giữ nội dung hiện có.

PROPOSED kỹ thuật, hóa đơn bán gói đọc lượt gần nhất của Treatment, hóa đơn SESSION đọc lượt liên kết với chính hóa đơn bằng treatmentUseId hoặc checkoutInvoiceId. X lấy sessionNumber đã lưu, Y lấy Treatment.totalSessions, Z lấy snapshot.remainingBefore trừ 1 và dùng totalSessions trừ sessionNumber khi snapshot cũ thiếu số dư. Đọc toàn bộ lượt liên quan, độc lập phân trang chữ ký. Gói chuyển sổ thiếu tổng gốc và dữ liệu thiếu nguồn định danh không được tự gán X/Y.

CONFIRMED bổ sung, TIME có lượt đã lưu phải hiện số thứ tự từ TreatmentUse.sessionNumber dù không có quota. SESSION chỉ dùng TreatmentUse gắn với chính hóa đơn; nhiều lượt TIME cùng một gói trên chứng từ vẫn ghép theo treatmentUseId của từng dòng. TIME có totalSessions là số nguyên dương an toàn thì Z=max(0,totalSessions−sessionNumber). TIME thiếu/không hợp lệ quota không sinh tổng hoặc số còn lại. Không dùng Treatment.usedSessions, tiền hoặc mô tả để đoán số thứ tự.

PROPOSED kỹ thuật, với TIME không dùng snapshot.remainingBefore để tính Z vì field này là bộ đếm lượt dùng trước buổi. Hóa đơn bán gói tiếp tục đọc lượt gần nhất, SESSION đọc lượt gắn với chứng từ. Bổ sung này thay quyết định kỹ thuật bỏ qua TIME của phiên bản trước.

CONFIRMED sửa lặp, mỗi lượt in số thứ tự một lần từ TreatmentUse.sessionNumber của đúng dòng/chứng từ. PROPOSED kỹ thuật, lấy tên gói riêng từ snapshot.name của lượt, fallback Treatment.name. Không suy số lượt hoặc xóa từ trong tên bằng regex. TIME không có tổng hiển thị số lượt ngay trên tên; gói có tổng hiển thị một dòng tiến trình sau KTV. Lượt lịch sử có recipientName/isShared trong snapshot giữ thông tin người nhận khi dựng lại tiêu đề. Nếu cả snapshot và Treatment đều thiếu tên riêng, giữ nội dung dòng cũ và chỉ thêm số dư có nguồn xác minh.

## Gỡ chương trình giảm giá theo ngày — 11/11/2026 (ưu tiên mới nhất)

CONFIRMED — BR-DISCOUNT-PROGRAM-RETIRED-001: ngừng toàn bộ quản lý và tự áp dụng chương trình, kể cả bản ghi enabled=true hoặc chồng ngày còn lưu. invoice/serviceInvoice/productInvoice/sellProduct/sellPackage/checkout chỉ dùng discount tiền/% nhập trực tiếp; completeAppointment không tra hoặc áp chương trình, không bổ sung giảm thủ công vào luồng này. Thanh toán hóa đơn cũ không tính lại giảm giá.

Giữ nguyên collection, bản ghi và các snapshot programId/programCode/programName/type/value/amount/subtotal. Detail/PDF/báo cáo đọc snapshot đã lưu, không join chương trình để tính lại tiền. Lịch sử audit quản lý chương trình tiếp tục đọc được. Quyết định này thay thế BR-DISCOUNT-PROGRAM-001 về quản lý, xóa cấu hình và tự áp dụng. Giữ các quy tắc giảm thủ công và transaction/idempotency/audit hiện có.

## [Lịch sử — đã được thay thế] BR-DISCOUNT-PROGRAM-001 — Chương trình theo ngày — 11/11/2026

CONFIRMED bổ sung: chỉ active OWNER cùng spa xóa chương trình chưa được dùng, sau xác nhận. Chặn xóa khi có tham chiếu trong hóa đơn hoặc lịch sử áp dụng, kể cả chương trình đang tắt; hướng dẫn tắt thay vì xóa. Xóa không thay đổi hóa đơn, khoản thu, công nợ hay snapshot. Công tắc chương trình đã tạo lưu ngay, bật lại vẫn kiểm chồng lấn; sửa/tắt chương trình đang chạy vẫn cần xác nhận.

PROPOSED kỹ thuật: deleteDiscountProgram kiểm expectedUpdatedAt và confirmDelete=true trong cùng Control transaction với kiểm tham chiếu Invoice.discount, Invoice.documentHistory, InvoiceAdjustment.before/after và audit invoiceDiscount. Chỉ xóa cấu hình chưa dùng; audit lưu toàn bộ before, after=null. Idempotency retry trả kết quả cũ sau khi bản cấu hình đã xóa; lỗi audit rollback cả xóa. Control tuần tự hóa xóa với tạo hóa đơn để tránh tham chiếu mất nguồn.

CONFIRMED: chỉ active OWNER cùng spa quản lý; tên không trống, ngày lịch thực, endsOn >= startsOn, percent nguyên 0–100 (cùng Math.round tới VNĐ đang dùng cho giảm hóa đơn), enabled bắt buộc. Ngày áp dụng = spaDay(Invoice.createdAt) tại Asia/Ho_Chi_Minh; issuedOn hồi tố dùng ngày hồi tố đó. Đầu/cuối bao gồm. Không chương trình bật nào trong cùng phạm vi có startsOn <= endsOn của chương trình kia và endsOn >= startsOn của chương trình kia. Chương trình tắt được trùng; bật lại vẫn phải kiểm tra chồng lấn. Trùng ngày biên cũng là chồng lấn.

CONFIRMED: chương trình bật trong ngày tự thay giảm thủ công ở hóa đơn bán mới đủ điều kiện có tạm tính dương. Không cộng dồn, kể cả chương trình 0%; gửi thủ công khi đang có chương trình bị từ chối rõ ràng. Không có chương trình hiệu lực giữ giảm thủ công. Snapshot được chốt lúc tạo, gồm mã/tên/ID/phần trăm/số giảm; thay đổi sau đó không tính lại hóa đơn cũ. Giá dòng và hoa hồng dịch vụ cố định giữ nguyên; hoa hồng gói vẫn theo thực nhận, không theo tạm tính. Không áp chương trình vào thanh toán/cọc/thẻ/điều chỉnh hóa đơn cũ, openingBalance, GIFT hoặc buổi gói thuần 0đ.

PROPOSED kỹ thuật: phạm vi duy nhất ALL_NEW_SALES mỗi spa; invoice/serviceInvoice/productInvoice/sellProduct/sellPackage/checkout và completeAppointment thực sự tạo hóa đơn mới được áp dụng. SESSION chỉ phần bán thêm dương; gói/quà nguồn không đổi. Checkout áp phần trăm độc lập trên từng chứng từ bán mới nếu giỏ tạo nhiều chứng từ, làm tròn riêng trên từng hóa đơn; không phân bổ giảm ngược vào dòng. Guard giảm thủ công cho giỏ nhiều chứng từ giữ nguyên. Đây là lựa chọn triển khai, không mở thêm chính sách chia giảm giá giữa dòng/phạm vi.

PROPOSED kỹ thuật: OWNER sửa/tắt chương trình đang bật và trong ngày chạy phải gửi confirmedRunning=true và expectedUpdatedAt đúng. Backend kiểm source trong transaction, không tin trạng thái form. Mọi quản lý qua Control/idempotency/audit; tạo hai khoảng trùng đồng thời chỉ một thành công. Reader/creator gặp dữ liệu bật chồng lấn trả 409. Preview form có discountProgram {id,updatedAt} hoặc null; nguồn thay đổi sau preview trả 409, yêu cầu tải lại form, không âm thầm đổi số tiền trước thu. Client cũ không gửi preview vẫn được server tự áp từ nguồn đã kiểm tra. Retry key cũ giữ snapshot cũ dù chương trình đã sửa/tắt.

## BR-INV-DEADLINE-001 — Hạn thanh toán tùy chọn — 11/11/2026

CONFIRMED: trường Hạn thanh toán của form tạo là tùy chọn; trống/không gửi nghĩa là không có hạn, không suy từ ngày hóa đơn hoặc tự cộng số ngày. Hạn nhập phải là ngày lịch thực; giữ kiểm tra hạn gói không trước ngày bán hiện có. Khi sửa, vẫn có thể bỏ trống/xóa hạn bằng content.dueDate=null theo quy trình điều chỉnh hiện hành; không thay quyền, xác nhận hay audit.

CONFIRMED: chỉ hiển thị dòng Hạn thanh toán ở chi tiết/PDF khi Invoice.dueDate có giá trị và Invoice.total > Invoice.paid. Không phụ thuộc Invoice.status; total đã bao gồm giảm giá, không cộng giá dòng hoặc trừ giảm giá lần hai. Tất toán chỉ ẩn dòng hiển thị, không sửa/xóa ngày hạn trong dữ liệu. Luồng báo cáo/công nợ/khoản thu và các màn hình ngoài phạm vi giữ nguyên.

## BR-INV-DISCOUNT-001 — Giảm giá lúc tạo — 11/11/2026

CONFIRMED theo yêu cầu người dùng: giảm theo tiền hoặc phần trăm chỉ tại lúc tạo; không sửa/thêm trên hóa đơn cũ. Giá dòng/hoa hồng dịch vụ cố định không đổi, không phân bổ giảm giá ngược vào dòng. Invoice.total là tổng sau giảm, mọi thu/cọc/thẻ/công nợ/báo cáo giữ nguồn tổng hiện hành; hoa hồng gói vẫn 5% thực thu theo cơ chế cũ. Tổng và số giảm không âm, số giảm không vượt tạm tính. Giữ thu theo tổng hóa đơn, không tạo phân bổ dòng mới. Quy tắc này thay phần chưa có giảm giá trong BR-INV-CONTENT-001 và bổ sung phép trừ giảm giá vào BR-INV-PRICE-001.

PROPOSED kỹ thuật: AMOUNT là số nguyên VNĐ 0–MAX_MONEY; PERCENT là số nguyên 0–100, amount = Math.round(subtotal × value / 100). Đây là lựa chọn về độ chính xác/làm tròn, chưa phải spa xác nhận riêng. Snapshot subtotal/discount bất biến sau tạo; điều chỉnh tổng qua quy trình cũ được hiển thị riêng là Điều chỉnh sau lập, không đổi loại/giá trị giảm hoặc tính lại phần trăm. Không tự điều chỉnh hóa đơn lịch sử.

PROPOSED kỹ thuật về phạm vi: invoice/serviceInvoice/sellPackage/sellProduct/productInvoice và checkout tạo một hóa đơn chung nhận discount cấp ngoài. Giỏ nhiều chứng từ bị chặn nguyên tử khi có discount; không tự chia. SESSION chỉ hỗ trợ khi có dịch vụ/sản phẩm bán thêm có tổng dương, các buổi đã mua vẫn 0đ. GIFT, buổi gói thuần 0đ, openingBalance và các thao tác khác từ chối discount. Áp sau ráp dòng/gộp gói và trước thu/thẻ; lỗi rollback cả hóa đơn/kho/gói/hoa hồng/tiền/audit. Retry cùng key/nội dung không nhân đôi, đổi giảm giá với key cũ bị chặn.

CONFIRMED về trình bày: KTV từng dòng dịch vụ ở chi tiết/PDF, thiếu ghi Chưa có, không fallback người tạo hoặc người chung vào dòng thiếu. PDF có Tạm tính, Giảm giá (loại và số tiền), Tổng thanh toán sau giảm, Đã trả, Còn nợ; giữ lời cảm ơn. Bỏ hai cảnh báo tra cứu/thời điểm xuất và dòng Xuất lúc của PDF hóa đơn; PDF báo cáo khác giữ cách xuất hiện có.

## BR-INV-UNIFIED-EDIT-001 — Một form sửa tại chi tiết — 10/11/2026

CONFIRMED: chỉ OWNER sửa qua Xử lý hóa đơn → Sửa hóa đơn; bỏ nút Đính chính dịch vụ / kỹ thuật viên riêng. Dùng chung form sửa từ danh sách, điền sẵn đúng dịch vụ và KTV từng dòng, kể cả nhiều lượt trùng serviceId. Bắt lý do, xem trước giá trị trước/sau, tổng/đã thanh toán/công nợ, chênh lệch và hoa hồng trước xác nhận. Giữ đầy đủ người sửa/thời điểm/lý do/nội dung trong chứng từ và audit. Thay mô tả điểm vào riêng trong BR-INV-TECH-UI-001; không thay chính sách người tư vấn bán gói hoặc hoàn tiền thực tế.

CONFIRMED: chỉ đổi KTV giữ nguyên total/paid/công nợ, Payment/CashEntry và ngày thu. Sửa dịch vụ/giá đủ điều kiện theo BR-INV-CONTENT-001 và cơ chế điều chỉnh hiện có; không tự nhận hoặc trả tiền. Giữ active OWNER/cùng spa, trạng thái, đối soát, preview token/phiên bản, transaction tuần tự và idempotency. Không ghi đè lương APPROVED/PAID; bù hoa hồng và đánh dấu nháp cần tính lại theo quy tắc hiện có.

PROPOSED kỹ thuật: cùng InvoiceAdjustmentDialog gọi previewInvoiceAdjustment/applyInvoiceAdjustment; không gọi nối tiếp hai mutation để gộp UI. `correctionOnly` tiếp tục khóa giá/tổng/khoản thu nhưng vẫn cho sửa riêng ngày hóa đơn theo BRD ngày 11/12/2026. Nếu request đồng thời có `serviceCorrections` thực sự và ngày khác ngày gốc, backend hiện trả 409; không nới giới hạn này vì điều chỉnh KTV và chuyển kỳ hoa hồng cần được đối soát riêng. `technicianOnly` của buổi gói giữ dịch vụ/quyền lợi/chữ ký/thời điểm. Dòng chưa thực hiện đủ điều kiện vẫn sửa giá/nội dung như trước. Các giới hạn nguồn/lịch/phân bổ/lương chốt không được nới. serviceCorrections bổ sung lineNumber để đối chiếu đúng lượt trùng dịch vụ; lineId/sourceIndex vẫn là nguồn xác định, không ghép theo tên hay serviceId.

## BR-CASH-METHOD-001 — Báo cáo và xem trước chốt sổ theo phương thức — 09/11/2026

CONFIRMED theo yêu cầu người dùng: Báo cáo Thu chi hiển thị bốn tổng Thu tiền mặt/Chi tiền mặt/Thu chuyển khoản/Chi chuyển khoản, kèm CSV; giữ các tổng và bảng hiện hành. Nguồn CashEntry.day trong khoảng lọc bao gồm hai đầu, cùng spa; loại reversed=true và REVERSAL có originalId, giữ REFUND là chi thật. Chốt sổ hiển thị riêng bốn tổng, đầu ngày, kỳ vọng cuối ngày và chuyển khoản ròng; chỉ yêu cầu counted tiền mặt. expected = opening + cashIn − cashOut; bankNet = bankIn − bankOut, không cộng chuyển khoản vào tiền cần đếm.

PROPOSED kỹ thuật: GET days OPEN thêm bankIn/bankOut bên cạnh cashIn/cashOut/liveExpected/liveBankNet; GET reports thêm bốn tổng từ methods hiện có. Client gửi expectedFlowPreview gồm opening và bốn tổng; backend tính lại từ CashEntry cùng spa/ngày trong transaction và trả 409 nếu bất kỳ tổng nào khác, kể cả các khoản bù trừ giữ nguyên số ròng. Giữ expectedPreview và tương thích client cũ không gửi object mới. Không ghi snapshot khi đọc, không đổi schema/index hoặc snapshot CLOSED; không thay quy trình OPEN về sửa sai ngày đã chốt.

## BR-INV-TECH-UI-001 — Điền KTV và đính chính trong form sửa — 08/11/2026

CONFIRMED: OWNER chọn KTV mới cho dịch vụ lẻ độc lập đã thực hiện khi nguồn đủ đối soát, điền sẵn KTV hiện hành. Bắt lý do/xem trước/xác nhận; append hoa hồng âm/dương liên kết ledger gốc và audit trước/sau. Không sửa chữ ký/ngày thực hiện/tiền/ngày thu; giữ khóa gói thiếu liên kết và kỳ lương APPROVED/PAID. Quyền đính chính nguồn đã thực hiện là ngoại lệ rõ ràng đối với UI chỉ xem ở BR-INV-EDIT-SCOPE-001, không thay chính sách các phần khác.

PROPOSED kỹ thuật: dùng các guard correctionOnly/technicianOnly hiện có và transaction applyInvoiceAdjustment; không dựng KTV từ ngày hóa đơn, tiền thu hoặc tên dịch vụ. Theo BR-PAYROLL-AUTO-DRAFT mới hơn, lương DRAFT tự tổng hợp ledger bù/tập ID trong transaction, xóa needsRecalculation khi tính thành công; tổng âm vẫn cần đối soát. Snapshot đã chốt không đổi. Form thiếu editContext không được âm thầm quay về chỉ ngày/tổng/khoản thu: phải tải nguồn đầy đủ hoặc báo lỗi, chưa cho lưu. Cùng form Sửa hóa đơn phục vụ cả nút sửa danh sách và nút đính chính chi tiết. Giữ luồng đính chính buổi gói đã đối soát đầy đủ đang có; không mở gói thiếu nguồn chỉ vì cần hiện KTV.

## [Lịch sử — phạm vi khách đã được mở có điều kiện bởi BR-INV-CORRECT-VOID-002] BR-INV-EDIT-SCOPE-001 — Giữ khách và loại nội dung khi sửa — 08/11/2026

CONFIRMED: sửa hóa đơn giữ nguyên customerId, kể cả hóa đơn chưa có lịch sử. Form không có bộ chọn khách hoặc customerId trong patch. Các phần nội dung/nút thêm chỉ thuộc loại đã có ở hóa đơn lúc mở; không thêm chéo loại. Mixed chỉ hiện các loại thực có, không suy toàn bộ loại từ nhãn chính Invoice.kind. Dịch vụ đã thực hiện và gói đã dùng chỉ xem ngắn gọn trên form, không có sửa/bỏ dòng. Không thay lịch sử, quyền, tiền, ngày thu, tồn kho, quyền lợi hoặc hoa hồng ngoài việc thu hẹp phạm vi sửa này.

PROPOSED kỹ thuật: invoiceContentKinds dùng source canonical sau đối soát legacy, dùng chung UI/backend. Loại được xác định từ dòng gốc, không từ mảng đang sửa: bỏ hết một loại vẫn có thể thêm dòng thay thế trước khi lưu; lần mở sau dùng nội dung đã lưu mới. Backend từ chối customerId khác và yêu cầu thêm mảng loại vắng mặt (409), participantIds mới chỉ cho hóa đơn có gói; giữ customerId cũ trong payload legacy như no-op. Guard dòng đã thực hiện/đã dùng/payroll/phân bổ và transaction/idempotency/audit hiện có không bị nới. UI gom dòng đã khóa thành thông tin chỉ xem, giữ backend kiểm tra lịch sử như trước. Bản ghi lịch sử trước/sau cũ không bị xóa hay viết lại.

## BR-INV-VOID-RECEIPTS-001 — Hủy và đảo thu nhập nhầm — 08/11/2026

CONFIRMED theo yêu cầu mới nhất: chỉ active OWNER cùng spa chọn những Payment thực sự nhập nhầm trong xác nhận VOID. Một lần apply được xác nhận hủy hóa đơn và đảo các khoản đã chọn, hoặc rollback tất cả. Invoice.total/paid/công nợ = 0, status CANCELLED. Không xóa Invoice/Payment/CashEntry; đánh dấu nguồn reversed và thêm CashEntry OUT/REVERSAL originalId liên kết khoản PAYMENT gốc. Không dùng REFUND để đảo sai sót. Khoản không được chọn giữ nguyên; tiền trực tiếp nhận thật nằm ở tiền chờ xử lý theo quy tắc VOID hiện có, không tạo Deposit/tiền chuyển giả.

CONFIRMED: hộp xác nhận hiển thị từng khoản và tổng sẽ đảo, kèm xác nhận chúng không phải tiền nhận thật. Hóa đơn đã hủy vẫn có thể hoàn tất đảo khoản sai tại chi tiết, không mở lại trạng thái. Giữ lịch sử hủy ban đầu; không nhập lại kho, hủy lại gói/quà hoặc bù lặp hoa hồng. Yêu cầu mới ưu tiên hơn giới hạn VOID không xử lý CashEntry hoặc chỉ cho tra cứu CANCELLED ở các mục trước. Không mở reverseCash cũ để vượt guard tài chính.

PROPOSED kỹ thuật: dùng mistakenPaymentIds (ID không trùng) và mistakenReceiptsConfirmed=true khi apply. Backend xác minh Payment thuộc invoice/spa/khách, chưa đảo; receipt đúng PAYMENT/IN, số tiền/phương thức/ngày có nguồn, không dùng chung/đã có originalId đảo. Hóa đơn đã hoàn tiền hoặc thay tư vấn cần đối soát riêng, không cố đảo khi chưa an toàn. Preview hash gồm nguồn, ngày/revision sổ và tổng sẽ đảo; apply kiểm lại nguồn/phiên bản/hash, active OWNER, xác nhận, Control và idempotency trong transaction. Unique CashEntry.originalId giữ chống trùng ở DB. Retry sau mất kết nối giữ yêu cầu đã duyệt và cùng key; nguồn thay đổi yêu cầu xem lại.

PROPOSED kỹ thuật bảo vệ sổ: cả ngày khoản gốc và ngày ghi bút toán đảo hiện tại phải OPEN, tăng revision đúng các ngày liên quan. CLOSED/chưa mở phải chặn toàn thao tác; không tự chuyển khoản thu sang hôm nay, mở sổ hoặc ghi đè snapshot. REVERSAL ghi ngày thao tác theo cơ chế hiện có; báo cáo/overview/sổ/chốt loại cả nguồn reversed và dòng REVERSAL liên kết, nên thực thu ngày gốc giảm đúng một lần, hôm nay không phát sinh chi tiền thật.

PROPOSED tương thích legacy: CANCELLED có total=paid=0, không financialRevision, không refunded/cọc/thẻ hiệu lực và nguồn chưa được phản ánh vào adjustmentCredit có thể đối soát từ các Payment/CashEntry liên kết đã xác minh. Không suy số tiền từ cancelledTotal hoặc ngày hóa đơn. Sau đảo, các nguồn trực tiếp còn lại được thể hiện rõ ở adjustmentCredit để tránh làm mất tiền. Nguồn lệch ngoài trường hợp hẹp này phải chặn. Các quyết định triển khai này chưa chốt thêm quy trình chuyển tiền hoặc đảo nguồn đã hoàn/chốt sổ.

## BR-INV-CONTENT-001 — Sửa nội dung hóa đơn — 08/11/2026

CONFIRMED theo yêu cầu mới nhất: chỉ active OWNER cùng spa sửa nội dung chứng từ đã tạo. Điền sẵn dữ liệu có nguồn, cho sửa trường/dòng chưa ràng buộc và đối chiếu trước/sau; lý do, actor, thời điểm, nguồn gốc và giá trị trước/sau được giữ trong chứng từ/audit. Không đổi gì thì không save hóa đơn, không tạo chứng từ/audit nghiệp vụ/kho/tiền/hoa hồng. Idempotency và Control vẫn là khóa kỹ thuật. Quy tắc này ưu tiên hơn giới hạn các trường nội dung chỉ đọc ở mô tả điều chỉnh cũ.

CONFIRMED: sửa nội dung không tạo Payment/CashEntry, không chuyển ngày thu. Khi tổng mới thấp hơn nguồn thanh toán, dùng adjustmentBalance/hoàn tiền thực tế hiện có: hoàn số dư cọc/thẻ về đúng nguồn, phần trực tiếp chờ xử lý hiển thị rõ; không tự tạo Deposit/tiền giữ hộ hoặc CashEntry hoàn tiền giả. Ngày thu CLOSED và snapshot giữ nguyên. Sửa khoản thu rõ ràng vẫn qua receiptCorrections với guard OPEN đã có.

PROPOSED kỹ thuật bảo thủ: khóa chuyển khách khi có tiền/quyền lợi/lịch/hoa hồng/quà; khóa thay/bỏ dòng dịch vụ hoặc KTV đã thực hiện/có ledger/gắn lịch hẹn; khóa dòng ảnh hưởng payroll APPROVED/PAID (cả ID ledger và staff/tháng legacy). Dòng có phân bổ tiền lịch sử/paid theo dòng hoặc chứng từ đã thay tư vấn cần đối soát trước. Giá dịch vụ có thể sửa khi không thuộc payroll chốt/phân bổ dòng, không đổi hoa hồng cố định của buổi đã thực hiện.

PROPOSED kỹ thuật: chỉ thay/thêm/bỏ gói chưa thu, chưa dùng, chưa có lịch/quà/hoa hồng; gói có lịch sử dùng Sửa gói cho quyền lợi còn lại, Thay người tư vấn cho người hưởng, hoặc Điều chỉnh tổng khi luồng tiền cũ hỗ trợ. Không xóa Treatment: gói bị bỏ chuyển CANCELLED và giữ snapshot. Chặn đổi TIME/SESSIONS của gói đã tồn tại. Gói mới dùng PackageTemplate active + Service active và quy tắc ngày bắt đầu hiện có. Người tư vấn gói chưa thu cập nhật snapshot người hưởng ở các dòng trong cùng transaction. Hóa đơn hỗn hợp có gói và tiền/ledger chưa có cơ chế phân bổ chênh lệch theo dòng an toàn: chặn sửa cấu trúc liên quan, không suy đoán phân bổ.

PROPOSED kỹ thuật: sửa số lượng/thay sản phẩm bù IN/OUT theo chênh lệch ròng của phiếu gốc và các điều chỉnh đã liên kết, không ghi đè/xóa phiếu. Không đủ kho/phiếu không khớp thì chặn. Khi vô hiệu hóa sau sửa, nhập lại phần xuất ròng còn lại, không nhập trùng số lượng gốc. Kiểm preview hash/updatedAt, quyền, nguồn và dependencies lại trong transaction; lỗi kho/quyền lợi/audit rollback toàn bộ. Chỉ field khác thực tế được gán; snapshot dòng không đổi giữ nguồn cũ dù danh mục đổi tên. Các giới hạn này là quyết định triển khai an toàn, chưa phải chính sách spa xác nhận mở rộng.

PROPOSED kỹ thuật liên quan: dịch vụ thêm qua sửa nội dung chưa tự được thực hiện/ghi hoa hồng. completeInvoiceService xử lý tuần tự tất cả dòng, giữ lineId/KTV đã chọn và hoa hồng snapshot (kể cả 0); staffId hiện có chỉ bổ sung cho dòng chưa chọn KTV. Không gom lại thành một dòng làm mất nội dung. Chỉ OWNER/thu ngân theo quyền cũ được xác nhận; transaction/idempotency/ledger từng dòng giữ nguyên. Gói đã bỏ có thể còn Treatment CANCELLED nhưng chỉ không chặn dịch vụ thay thế khi cả quota và TreatmentUse xác nhận chưa từng dùng; gói còn hiệu lực hoặc từng dùng vẫn chặn. Không sửa/xóa gói hay buổi cũ để vượt guard.

## BR-INV-RECEIVED-DAY-001 — Ngày thu khi tạo hóa đơn (08/11/2026)

CONFIRMED theo yêu cầu mới nhất: từng khoản thu có ngày thực nhận riêng, không dùng thời điểm ghi nhận hệ thống thay thế. Form tạo hóa đơn mặc định ngày thực nhận theo ngày hóa đơn; người dùng có thể đổi độc lập. Chưa nhập khoản thu dương thì không tạo Payment/CashEntry. Mỗi ngày nhận tiền phải là ngày lịch thực, không tương lai và có sổ OPEN cùng spa. CLOSED/chưa mở phải chặn rõ, không tự mở sổ hoặc đổi ngày. Khoản thu cũ không đổi khi sửa ngày hóa đơn.

PROPOSED kỹ thuật: receivedOn bổ sung cho payment/splitPayment và phần thu thêm của cashCard. Client tạo mới luôn gửi receivedOn tường minh; API cũ bỏ trường này vẫn ghi hôm nay để giữ tương thích, không suy từ ngày hóa đơn của chứng từ đã có. CashEntry.createdAt/Payment.createdAt vẫn là thời điểm nhập thật, CashEntry.day là ngày tiền thực nhận. touchDay kiểm và tăng revision đúng ngày nhận; receipt mặc định hôm nay cho các nghiệp vụ khác, không tự backdate hoàn tiền/cọc/lương.

Luồng tạo invoice/serviceInvoice/sellPackage/sellProduct/productInvoice/checkout nhận payments? và ghi tuần tự qua payment hiện có trong cùng Control transaction với hóa đơn/audit/idempotency. Dùng quy tắc hiện có tối đa hai phương thức không trùng mỗi lần, khoản dương/xác nhận thực nhận/tổng không vượt nợ. Có thể thu nhiều lần qua payment/splitPayment với ngày riêng. Một khoản lỗi hoặc một ngày chốt rollback toàn lần tạo, không để hóa đơn/kho/buổi/khoản thu dở dang. Checkout gửi payments ở cấp giỏ, áp một lần vào hóa đơn chung sau gộp; giỏ tạo nhiều hóa đơn phải thanh toán riêng, không tự phân bổ tiền giữa chứng từ.

Ngày thực nhận mặc định theo ngày hóa đơn ở UI chỉ khi chưa sửa tay; đã chọn ngày riêng thì giữ lựa chọn đó khi đổi ngày hóa đơn trong form. Thu thêm khi dùng thẻ có receivedOn riêng; phần trừ thẻ không tạo dòng tiền và vẫn giữ các guard sử dụng thẻ hiện có. Hoa hồng và các lịch sử khác không tự đổi theo việc đổi ngày hóa đơn.

## Bổ sung BR-TRT-EDIT-001: chọn Gói dịch vụ — 08/11/2026

CONFIRMED theo yêu cầu mới nhất: tên gói trong Sửa gói lấy từ PackageTemplate được chọn, không nhập tay độc lập. Dropdown dùng danh mục bán gói: PackageTemplate.active và Service liên kết active/cùng spa; không suy ra loại bằng tên. Bỏ đoạn hướng dẫn về chuyển sổ/giữ lịch sử dưới tiêu đề; không bỏ kiểm tra backend. Quy tắc này thay quyền nhập tự do name/serviceId trước đây trong đúng action updateCustomerTreatment; OWNER, phiên bản, số lượt thật, transaction/idempotency/audit giữ nguyên.

PROPOSED kỹ thuật: dùng chung saleablePackageTemplates/saleablePackage cho hai UI bán gói, sửa gói và validation backend. Chọn mẫu nạp tên/serviceId/số buổi hoặc số tháng; ngày đầu/cuối vẫn do người dùng đối chiếu, không tự gia hạn. Giữ SESSIONS/TIME; khi đã dùng không đổi dịch vụ vì định giá/chuyển quyền lợi BR-OPEN-008 chưa chốt. Đổi sang mẫu khác có quota < số đã dùng bị chặn cả khi gửi confirmUsedFloor. Sửa quota của chính mẫu hiện tại vẫn có xác nhận giữ tổng hiệu lực bằng đã dùng, remaining=0 như trước. Backend đối chiếu tên/dịch vụ với mẫu mới nhất và chặn mẫu ngừng bán/ngoài spa, tên bị sửa giả hoặc lựa chọn không phù hợp.

Gói legacy không có templateId hoặc mẫu cũ không còn bán được giữ nguyên name/serviceId khi chỉ sửa quyền lợi, không tự ghép theo tên/dịch vụ. Muốn đổi danh tính phải gửi templateId hợp lệ. Treatment.templateId hiện hành có thể đổi theo lựa chọn tường minh; audit giữ snapshot trước/sau. Không thay invoice/packageItems, tiền, hoa hồng, TreatmentUse, chữ ký hoặc số thứ tự lịch sử.

## BR-INV-RECEIPT-001 — Sửa khoản thu nhập sai (08/11/2026)

CONFIRMED theo yêu cầu mới nhất: chỉ active OWNER được đính chính số tiền/ngày thực nhận của khoản thu trực tiếp trên hóa đơn; cho tăng hoặc giảm, từng khoản riêng. Giữ lịch sử gốc, ID giao dịch, người sửa, thời điểm, lý do và xem trước trước/sau. Không coi chênh lệch là thu tiền mới hôm nay. paid/status/công nợ tính từ các nguồn hợp lệ sau sửa; chỉ sửa total không thay tiền thu. Không ghi đè snapshot CLOSED. Quyền này thay giới hạn CORRECT chỉ sửa tổng/ngày trong BR-INV-ADJ-001; các guard khác giữ nguyên.

PROPOSED kỹ thuật: cập nhật projection Payment.amount và CashEntry.amount/day cùng transaction hiện có, giữ ID/createdAt/phương thức; append InvoiceAdjustment và Audit có snapshot nguồn trước sửa và receiptChanges trước/sau, liên kết previousAdjustmentId. Không tạo Payment/CashEntry mới, không ghi delta qua receipt hôm nay. Preview token chứa nguồn, thay đổi tiền/ngày và phương án hoa hồng; thay nguồn/chốt sổ sau preview phải từ chối. Tăng Day.revision đúng tập ngày nguồn/đích, tuần tự; idempotency cùng nội dung trả kết quả cũ, lỗi audit rollback toàn bộ.

Ngày cũ/mới đều phải có sổ OPEN và ngày mới không ở tương lai. CLOSED/chưa mở trả 409 rõ lý do, không tự mở lại hay sửa snapshot. Chủ spa có thể đối soát và mở lại qua quy trình hiện có; cơ chế bù riêng trên sổ vẫn CLOSED chưa được xác nhận/triển khai (BR-OPEN-005). Thiếu ngày nguồn, nguồn lệch paid/cọc/thẻ, khoản đã đảo/dùng chung/ngoài spa, hóa đơn đã hoàn tiền/thay tư vấn hoặc khoản có phân bổ dòng lịch sử bị chặn để đối soát riêng. Không tái tạo giao dịch đã đảo. Guard reverseCash sau financialRevision giữ nguyên; không dùng hoàn tiền để thay đảo sai sót.

Số nhập paid chỉ là giá trị kiểm tra, không cho ghi paid trực tiếp: phải khớp tổng Payment sau sửa + cọc/thẻ còn hiệu lực. Với sửa khoản thu, số hợp lệ sau sửa phải không vượt total; quy tắc payment hiện có chặn thu vượt công nợ được áp dụng, không tự tạo adjustmentCredit/cọc/tiền giữ hộ. Sửa về 0 giữ giao dịch và snapshot gốc. Chỉ sửa tổng vẫn giữ cơ chế tiền trực tiếp chờ xử lý tại BR-INV-ADJ-001. Hoa hồng gói thuần theo balance sau sửa dùng ledger bù hiện có; không sửa payroll APPROVED/PAID. Hóa đơn hỗn hợp có gói hoặc dòng gói có tư vấn khác nhau bị chặn sửa khoản thu khi chưa có phân bổ bù hoa hồng theo dòng an toàn.

## BR-INV-DATE-001 — Ngày hóa đơn tách biệt ngày thu tiền — 08/11/2026

CONFIRMED theo yêu cầu mới nhất: sửa `issuedOn` không tạo khoản thu mới, không đổi Payment hoặc `CashEntry.day`, và không đổi ngày ghi nhận thực thu. Khoản thu một lần hay nhiều lần giữ nguyên từng ngày giao dịch gốc dù ngày hóa đơn được sửa lặp lại. Không dùng ngày hóa đơn để suy ra ngày thu tiền.

PROPOSED kỹ thuật: overview “Thực thu hôm nay”, báo cáo thu chi theo ngày và closeDay cùng dùng `CashEntry.day` qua `cashFlowMatch`; snapshot Day đã CLOSED không bị viết lại bởi sửa ngày hóa đơn. Báo cáo “Hóa đơn & doanh số” lọc theo `Invoice.createdAt` để phân tích ngày lập chứng từ, không được diễn giải trường “Đã thanh toán” là thực thu theo ngày. `applyInvoiceAdjustment` vẫn nối `InvoiceAdjustment` append-only nhưng chỉ tăng `financialRevision` khi thực sự đổi tài chính/vô hiệu hóa; chỉnh ngày riêng không khóa đảo giao dịch hay thay snapshot thay thế.

Tùy chọn `correctInvoiceDate.adjustPaymentDates` được xác nhận trước đây là thao tác tách biệt để hiệu chỉnh ngày thu tiền khi người dùng chủ động yêu cầu và xác nhận khoản thu thực tế phát sinh vào ngày đó. Không được tự bật, suy ra hoặc gọi kèm khi chỉ sửa ngày hóa đơn; form sửa hóa đơn hiện tại không gửi trường này.

## Bổ sung BR-INV-ADJ-001: ngày và điểm vào thống nhất — 06/11/2026

CONFIRMED theo yêu cầu mới nhất 07/11/2026: Sửa hóa đơn chỉ thay ngày và tổng tiền theo guard hiện có; nội dung gốc hiển thị chỉ đọc, không sửa mô tả hoặc dòng hàng hóa/dịch vụ, số lượng, người thực hiện hay quyền lợi gói. Giữ lý do và đối chiếu trước/sau. Chi tiết bỏ nút Sửa ngày riêng. Hủy chưa thu và vô hiệu hóa nhập nhầm dùng chung Vô hiệu hóa hóa đơn, chưa thu thì bỏ công nợ, đã thu thì ghi chứng từ/nguồn điều chỉnh; không xem là đã hoàn tiền. Đảo giao dịch ở sổ tiền vẫn riêng, theo quyền/guard cũ (nguồn trên hóa đơn đã financialRevision vẫn bị chặn đảo cũ để tránh lệch số dư), không dùng vô hiệu hóa làm thay thế. Đổi tư vấn giữ riêng vì chỉ hỗ trợ V1 một khoản trực tiếp đủ, chưa hoàn/đảo, chưa chốt hoa hồng; chưa gộp an toàn cùng thay giá/ngày.

PROPOSED kỹ thuật đã triển khai: issuedOn chỉ cho CORRECT, ngày lịch thực không tương lai. Khi đổi ngày, ngày cũ/mới không được CLOSED; không đổi ngày thì không cần mở lại sổ cũ chỉ để sửa tổng. Nội dung hóa đơn và mọi dòng nguồn chỉ đọc; strict schema không nhận description hoặc trường dòng/performer/quyền lợi. Lưu createdAt hiện hành/recordedAt nguồn và trước sau trong InvoiceAdjustment/Audit; không đổi CashEntry.day, Payment hoặc performedAt. **Quy tắc cũ tại mục này rằng không đổi earnedAt đã được thay thế bởi BR-INVOICE-BUSINESS-PERIOD-001: khi OWNER đổi ngày nghiệp vụ hóa đơn, chuyển earnedAt của các commission ledger hiện có, đủ điều kiện và chưa thuộc snapshot payroll đã chốt sang ngày nghiệp vụ mới trong cùng transaction; giữ nguyên amount, beneficiary, ledger identity và attribution. Nếu ledger thuộc snapshot APPROVED/PAID và việc chuyển kỳ làm thay đổi lịch sử đã chốt, từ chối để đối soát riêng. Không tự phát hiện hoặc dựng lại ledger lịch sử bị thiếu.** Modal dùng cờ đọc có scope từ backend: kho từ sản phẩm/phiếu xuất, gói từ gói bán trực tiếp, quà từ hóa đơn/thẻ tặng. Gói chỉ tặng kèm thuộc giftHandling, không đòi entitlementHandling lần nữa. Ẩn UI không miễn kiểm tra nguồn/phiên bản/transaction tại backend. Nút Vô hiệu hóa lần đầu chạy preview; xác nhận lần tiếp mới apply, vẫn đủ lý do/đối soát/audit/idempotency. Giữ tất cả quy tắc gói đã dùng và xác nhận mức quyền lợi dưới đã dùng ở BR-TRT-EDIT-001.


## BR-INV-ADJ-001 — Điều chỉnh/vô hiệu hóa đã thanh toán — 06/11/2026 (ưu tiên mới nhất)

CONFIRMED theo yêu cầu người dùng: active OWNER duy nhất được sửa sai/vô hiệu hóa, kể cả hóa đơn đã thanh toán. STAFF/cashier không được gọi API. Giữ chứng từ gốc, khoản thu, lịch sử thực hiện/chữ ký; lưu chứng từ điều chỉnh liên kết với trước/sau, lý do/người/thời điểm. Chênh lệch tách riêng, không âm thầm đổi Payment/CashEntry. Vô hiệu hóa không xóa cứng và không đồng nghĩa hoàn tiền; giữ bảng lương APPROVED/PAID, ghi bù qua ledger. Phần này thay hạn chế cũ về không sửa hóa đơn đã trả đủ/đã dùng gói trong đúng luồng điều chỉnh mới. Không mở lại các action sửa trực tiếp cũ.

PROPOSED kỹ thuật đã triển khai (chưa phải chính sách spa xác nhận):
- Invoice là projection vận hành duy nhất; InvoiceAdjustment append-only giữ bản gốc/trước sau và delta. CORRECT chỉ sửa tổng/ngày hóa đơn, giữ description và toàn bộ dòng gốc; strict input từ chối description, dòng, số lượng, performer và quyền lợi gửi từ client. VOID đưa projection total/paid về 0, status CANCELLED, giữ giá trị gốc trong snapshot. Các báo cáo công nợ dùng projection; báo cáo dòng tiền tiếp tục đếm khoản thu thật, chỉ giảm khi ghi REFUND thật. Không tạo CashEntry REVERSAL để giả giảm tiền thu khi vô hiệu hóa.
- Đối chiếu tổng Payment chưa đảo + cọc/thẻ chưa hoàn nguồn − refunded với paid + adjustmentCredit (trước revision đầu trừ refunded khỏi paid). Nguồn lệch/chuyển sổ thiếu chứng từ bị chặn; không tự suy nguồn tiền. Khi giảm tổng, trả phần dư về cọc trước, rồi thẻ theo thứ tự ID nguồn. Giữ amount và lineAllocations gốc, tăng adjustmentReturned trên ledger nguồn; ghi lại trước/sau ở chứng từ điều chỉnh. Phần dư tiền trực tiếp nằm adjustmentCredit, chưa chi trả/chưa tự chuyển thành cọc. Tăng tổng tái áp dụng số tiền trực tiếp đang giữ trước khi tạo nợ mới. Không cho staff tùy ý sử dụng tiền chờ xử lý.
- VOID bắt lựa chọn: KEEP_OUT hoặc RETURN (chủ spa xác nhận hàng đã nhận lại/chưa xuất thật, mới nhập bù bằng StockMovement.reversalOf); KEEP hoặc CANCEL_REMAINING cho gói; KEEP hoặc REVOKE_UNUSED cho quà/thẻ tặng. Thu hồi chỉ dừng quyền lợi/số dư chưa dùng, không xóa lượt cũ, không tự tạo nợ cho quà đã dùng. Giữ gói sau VOID dùng retainedAfterVoid; buổi tiếp theo vẫn đọc gói hiện hành, không phục hồi buổi đã tiêu. Lịch hẹn cũ không bị xóa/sửa; gói bị dừng không ghi thêm buổi, OWNER xử lý lịch riêng.
- Hoa hồng thực hiện cố định giữ nguyên khi chỉ sửa nội dung/giá; VOID ghi bù số net theo người ở InvoiceLineCommission. Hoa hồng bán gói phiên bản 1/2 theo quỹ 5% tiền áp dụng sau sửa; giữ danh sách tư vấn trên chứng từ hiện hành và thuật toán chia đều/làm tròn tích lũy hiện có theo staffId ổn định, ghi delta trong SharedSaleCommission. Bản gốc/payroll đã chốt không thay; điều chỉnh vào tháng hiện tại hoặc tháng kế tiếp đầu tiên chưa APPROVED/PAID, đánh dấu draft cần tính lại. Không tự chi lương hay tự cho payroll tổng âm; khi khoản bù vượt lương khả dụng cần xử lý theo quy trình lương hiện có.
- Chỉ refundInvoiceAdjustment giảm adjustmentCredit và tạo CashEntry OUT/REFUND sau xác nhận đã thực trả và evidence hiện có; chỉ hoàn trong số tiền trực tiếp đang giữ. Cọc/thẻ trả về số dư nguồn không phải dòng tiền mới. Sau revision, chặn reverseCash/reverseAllocation/refundPackage/updateInvoice/cancelInvoice/correctInvoiceDate/treatment cũ để tránh ghi kép; vẫn thu nợ/áp cọc/thẻ/hoàn thành dịch vụ bằng cơ chế hiện hành khi phù hợp. deleteInvoice cũ không nhận bất kỳ lịch sử Payment/Allocation/CashCardUse; action cũ chỉ còn phạm vi chưa thanh toán theo guard cũ, không phải nút thùng rác mới.
- PROPOSED guard kỹ thuật: GIFT giữ nguyên tổng tiền, không cho CORRECT đổi giá. Trước VOID, kiểm tra nguồn thanh toán từng hóa đơn quà con; chỉ REVOKE_UNUSED khi số đã thu/chờ xử lý sau khoản hoàn thực tế bằng 0. Nếu còn tiền chưa xử lý, chặn thu hồi thay vì đặt paid=0/CANCELLED. Hóa đơn có packageItems/gói trực tiếp/ledger bán gói và đồng thời có dòng dịch vụ, sản phẩm hoặc ledger dịch vụ được xem là hỗn hợp; không cho đổi tổng vì chưa phân bổ chênh lệch theo dòng. Không phân loại hỗn hợp chỉ theo kind=PACKAGE.

BR-TRT-EDIT-001 bổ sung CONFIRMED: OWNER sửa gói ở cả hai nơi dù đã dùng/đã trả đủ; thao tác riêng không tự sửa hóa đơn/tiền. PROPOSED kỹ thuật: nếu tổng yêu cầu < số đã dùng, chỉ cho lưu khi confirmUsedFloor=true sau xem trước. Giữ tổng hiệu lực = đã dùng, remaining=0, lưu cả tổng yêu cầu và rightsImpact trong audit; không xóa lịch sử/hoàn tiền. Nếu không xác nhận thì trả 409, không tự hạ số đã dùng. Quy tắc này thay chặn tuyệt đối dưới số đã dùng trong phần mô tả trước; các guard khác giữ nguyên.

Giới hạn: không sửa nội dung gốc/danh mục/performer/số lượng từng dòng qua CORRECT, không hoàn tự động, không hoàn thẻ/cọc bằng tiền mặt ở luồng này. Hóa đơn hỗn hợp có ledger bán gói chỉ sửa ngày hoặc VOID; thay giá cần phân bổ chênh lệch theo dòng, chưa hỗ trợ. BR-OPEN-008 về định giá đổi quyền lợi vẫn OPEN; không suy chính sách tiền từ sửa gói.


## Giao diện xử lý hóa đơn nhập sai

CONFIRMED theo yêu cầu mới nhất: một form Sửa hóa đơn gồm ngày/nội dung/tổng; một luồng Vô hiệu hóa hóa đơn cho chưa thu/đã thu. Thay tư vấn giữ riêng theo V1. Gói đang dùng sửa bằng updateCustomerTreatment tại hai điểm vào, không sửa/xóa TreatmentUse/chữ ký. Các mô tả trước về nút sửa ngày/hủy riêng và chưa có sửa gói đã dùng được thay bằng BR-INV-ADJ-001/BR-TRT-EDIT-001. Backend vẫn kiểm lại quyền, spa, phiên bản và transaction/audit khi xác nhận.

## BR-INV-REPLACE-001 — Thay tư vấn qua chứng từ thay thế — 02/11/2026

CONFIRMED — nguồn: xác nhận của chủ spa do người dùng cung cấp ngày 02/11/2026, ưu tiên hơn mô tả PROPOSED trước đây:

- Phạm vi V1: hóa đơn đã thu đủ bằng đúng một khoản trực tiếp, chưa hoàn/đảo tiền; chặn cọc, thẻ, nhiều khoản thu và hóa đơn hỗn hợp.
- Mọi giao dịch phát sinh sau thay thế phải gắn với chứng từ hiện hành. Chứng từ cũ được giữ để tra cứu, không tính trùng doanh thu hoặc hoa hồng.
- Mô hình được xác nhận: một hóa đơn vận hành, có lịch sử bản cũ và mã riêng cho chứng từ thay thế. Thay thế không tạo một giao dịch bán hoặc khoản thu thứ hai.

Các tên field, cách liên kết ledger, transaction, version và hạn chế kỹ thuật ngoài phạm vi xác nhận trên vẫn là PROPOSED. Quy tắc gắn phát sinh với chứng từ hiện hành áp dụng cho các nghiệp vụ được phép; không tự mở các action đang bị chặn hoặc mở rộng phạm vi V1.

Sửa P2 theo yêu cầu mới nhất: định danh giao dịch gốc là PAYMENT.sourceId, không phải timestamp trùng mili giây hoặc cùng ngày/tháng. Ledger thay thế/đảo lưu paymentId gốc; nguồn phải khớp đúng khoản thu duy nhất của hóa đơn. Bút toán đảo giữ earnedAt từng ledger; người tư vấn còn lại giữ thời điểm hưởng riêng, người mới nhận thời điểm của người bị thay. Chỉ đánh dấu Payroll DRAFT đúng cặp staffId–tháng chứa các ledger bị đảo/tạo theo quy tắc kỳ hiện có; không chạm nháp tháng khác. Giữ toàn bộ chặn payrollId/snapshot APPROVED/PAID và ngày/kỳ khóa. Các lựa chọn lưu trữ vẫn là PROPOSED kỹ thuật, không chốt thêm tỷ lệ hoa hồng.

CONFIRMED theo yêu cầu mới nhất: OWNER active thay đúng người tư vấn bán gói bằng chứng từ thay thế có lý do, xem trước và xác nhận; ngoại lệ riêng đối với giới hạn sửa hóa đơn đã thu/đã dùng trước đây. Không dùng updateInvoice/hủy/hoàn tiền/hoàn tác buổi. Chỉ thay thành viên saleParticipants được chọn, đồng bộ sellerId/sellerName đại diện và seller snapshot của dòng gói tương ứng. Giữ consultantId/consultantName, createdBy/creatorName, performer và mọi nội dung đã ký.

CONFIRMED: giữ nguyên tiền, bằng chứng thanh toán, khách/giá/ngày bán, quyền lợi, buổi thật/SESSION/chữ ký/snapshot/digest và lịch hẹn. Chỉ chứng từ hiện hành được thay tiếp; bản cũ REPLACED khác CANCELLED, không cộng lần hai vào báo cáo/công nợ/export. Đảo hoa hồng cũ và ghi mới đồng thời theo quy tắc gốc floor((paid-refunded)/20), chia đều/làm tròn theo ID khi nhiều người; saleCommissionAccrued giữ nguyên, không dùng tỷ lệ danh mục hiện tại. Bất kỳ payrollId hoặc ID trong snapshot APPROVED/PAID, kể cả legacy, đều chặn. Lương nháp phải tính lại.

PROPOSED kỹ thuật đang áp dụng để thực hiện mô hình đã CONFIRMED: append snapshot chứng từ trước; Control transaction, expectedUpdatedAt/expectedDocumentId, idempotency, audit bảo vệ toàn bộ thay đổi. Ngoài phạm vi V1 đã CONFIRMED, triển khai còn yêu cầu v1/v2 hoa hồng và ledger khớp, chặn seller khác nhau theo dòng. Ngày bán/ngày hoa hồng/hôm nay CLOSED hoặc kỳ của người mới đã chốt bị chặn. V1 chưa xử lý thay đổi tài chính/nội dung/ngày hay vô hiệu hóa chuỗi sau thay thế; ghi buổi mới và thay tư vấn tiếp vẫn được. Chi tiết: [INVOICE_REPLACEMENT.md](INVOICE_REPLACEMENT.md).

Kiểm toán 29/10/2026 — áp dụng BR-PERFORMER-001 cho sửa hóa đơn: hóa đơn có mã dòng không tự lấy người thực hiện cấp hóa đơn cho dòng chưa chọn, kể cả khi thêm dịch vụ. Giữ guard 409 nếu đã có ledger hoa hồng theo dòng; chưa triển khai luồng điều chỉnh performer riêng. Không chốt chính sách mới.

Cập nhật: 21/10/2026.

- CONFIRMED: có xác nhận nghiệp vụ hoặc yêu cầu rõ từ người dùng; ghi nguồn tại từng rule.
- PROPOSED: thiết kế đề xuất, có thể đã được triển khai nhưng chưa được spa duyệt.
- OPEN: chưa chốt; không tự đưa thành hành vi mới.

## Quy tắc đã xác nhận

### BR-DEP-001 — Không tự hoàn cọc thông thường
Trạng thái: CONFIRMED. Nguồn: DESIGN C02.
Không hoàn cọc thông thường; có thể chuyển dịch vụ khi hợp lý. Tiêu chí hợp lý và ngoại lệ còn mở.
Ví dụ kiểm tra: hủy lịch không tự sinh giao dịch hoàn tiền.

### BR-DEP-003 — Giữ lại cọc dư
Trạng thái: CONFIRMED. Nguồn: câu trả lời bổ sung của spa; DESIGN C03.
Chỉ trừ tiền thực tế phân bổ; dư giữ lần sau. Phân bổ không phải khoản thu mới.
Ví dụ kiểm tra: cọc 500.000đ áp 350.000đ còn 150.000đ; thực thu vẫn 500.000đ.

### BR-DEBT-001 — Theo dõi nợ và trả sau
Trạng thái: CONFIRMED. Nguồn: DESIGN C06.
Khách có thể nợ và trả sau; công nợ bằng tổng hóa đơn trừ số đã thanh toán, gồm cọc đã phân bổ.
Ví dụ kiểm tra: hóa đơn 2.000.000đ, áp cọc 500.000đ, trả thêm 1.000.000đ còn nợ 500.000đ.

### BR-TRT-001 — Ghi xác nhận từng buổi
Trạng thái: CONFIRMED. Nguồn: DESIGN C04/C08 và spa xác nhận bổ sung; spa xác nhận 21/10/2026.
Mỗi buổi có xác nhận: nhân viên cho khách xác nhận buổi liệu trình trên app. Khi không thể xác nhận trên app, phương án thay thế còn mở (BR-OPEN-003); chưa được tự kết luận ảnh chụp gửi nhóm chat là đủ. Khi áp dụng hình thức thay thế được cho phép, phải lưu rõ lý do.
Ví dụ kiểm tra: xác nhận thay thế thiếu lý do bị từ chối; không trừ buổi.

### BR-TRT-002 — Dừng liệu trình không hoàn tiền; có thể đổi dịch vụ
Trạng thái: CONFIRMED. Nguồn: spa xác nhận bổ sung; DESIGN C05; spa xác nhận 21/10/2026.
Khách dừng gói không được hoàn tiền theo chính sách thông thường. Có thể chuyển giá trị phần chưa dùng sang dịch vụ có giá trị tương đương khi spa chấp nhận. Cách tính giá trị phần còn lại, tiêu chí chấp nhận và quyền duyệt đổi dịch vụ còn mở (BR-OPEN-008).
Ví dụ kiểm tra: gói 10 buổi đã dùng 3 không tự sinh hoàn tiền hoặc tự xóa 7 buổi còn lại.

### BR-CASH-001 — Chỉ chủ spa sửa khoản đã ghi
Trạng thái: CONFIRMED. Nguồn: spa xác nhận bổ sung; DESIGN C07; spa xác nhận 21/10/2026.
Chỉ chủ spa có quyền chỉnh sửa khoản thu chi đã ghi. Quy trình mở lại hoặc xử lý khoản ghi nhầm đã chốt sổ còn mở (BR-OPEN-005). Cơ chế đảo sai sót là đề xuất kỹ thuật riêng.
Ví dụ kiểm tra: STAFF có quyền thu ngân vẫn không được gọi reverseCash/reverseAllocation.

### BR-IDENT-001 — Kiểm tra trùng email và số điện thoại
Trạng thái: CONFIRMED. Nguồn: yêu cầu người dùng 20/10/2026.
Thêm/sửa phải kiểm tra trùng tại backend, loại bản ghi đang sửa khỏi phép kiểm tra. Phạm vi chuẩn hóa là thiết kế bên dưới.
Ví dụ kiểm tra: sửa khách nhưng giữ số của chính khách được phép; dùng số của khách khác bị từ chối.

### BR-CATALOG-001 — Có thao tác sửa/xóa danh mục và nhân viên
Trạng thái: CONFIRMED. Nguồn: yêu cầu người dùng 20/10/2026.
Cần quản lý sửa/xóa nhân viên, dịch vụ. Cơ chế ngừng hoạt động thay xóa cứng là đề xuất MVP, không coi là chính sách spa đã xác nhận.
Ví dụ kiểm tra: chủ spa mở được form sửa dịch vụ; lưu thay đổi và tải lại thấy giá mới.

### BR-ACCESS-001 — Phân quyền truy cập giao diện & menu phân cấp
Trạng thái: CONFIRMED. Nguồn: spa xác nhận 21/10/2026.
Giao diện tổ chức theo menu phân cấp gọn gàng, có thể thu gọn/mở rộng; mỗi mục con mở trang riêng:
- **Tổng quan**: Tất cả nhân sự.
- **Vận hành**: Lịch hẹn, Khách hàng (Tất cả nhân sự).
- **Dịch vụ & liệu trình**: Danh mục dịch vụ (OWNER), Gói liệu trình (Tất cả nhân sự), Buổi đã sử dụng (Tất cả nhân sự).
- **Tài chính**: Hóa đơn & công nợ, Tiền cọc, Sổ thu chi (Tất cả nhân sự); Chốt sổ ngày, Thống kê dòng tiền (OWNER / Thu ngân).
- **Quản trị**:
  - Nhân viên:
    - Danh sách nhân viên: OWNER.
    - Lương: Nhân viên chỉ xem thông tin của mình; chủ spa xem toàn bộ; quyền của quản lý xem nhân viên khác còn mở (BR-OPEN-012).
    - Hoa hồng: Nhân viên chỉ xem sản lượng/ca của mình; chủ spa xem toàn bộ; công thức tính hoa hồng còn mở (BR-OPEN-011).
  - Nhật ký thao tác: OWNER.

Chỉ chủ spa sửa giao dịch đã ghi (BR-CASH-001 giữ nguyên). Phạm vi quyền ghi cụ thể bên trong từng tab dành cho STAFF là thiết kế đề xuất chờ triển khai.
Ví dụ kiểm tra: STAFF đăng nhập thấy menu phân cấp; vào Lương/Hoa hồng chỉ thấy dữ liệu cá nhân; không xem được Danh sách nhân viên hay Nhật ký thao tác.

### BR-ACCESS-002 — Nhân viên phục vụ xác nhận tiền và phân bổ cọc
Trạng thái: CONFIRMED về chính sách, nguồn: người dùng 21/10/2026. Đã triển khai payment/allocate.
Nhân viên phục vụ được xác nhận khoản tiền thực nhận và phân bổ cọc cho hóa đơn lịch mình được giao. Tiền mặt phải đếm và xác nhận; chuyển khoản phải lưu ghi chú/tham chiếu ảnh đã gửi nhóm. Chỉ OWNER sửa/đảo khoản đã ghi. Cọc dư giữ lại; phân bổ không tạo dòng tiền mới.
Thiết kế kỹ thuật PROPOSED đang áp dụng: STAFF thông thường chỉ thao tác hóa đơn có appointmentId trỏ tới lịch CONFIRMED/COMPLETED được giao hoặc hóa đơn gói có lịch CONFIRMED/COMPLETED được giao qua treatmentId. OWNER thu/phân bổ toàn spa; thu ngân giữ quyền thu tiền hiện có nhưng không tự có quyền phân bổ ngoài lịch mình. Quyền STAFF lập hóa đơn độc lập vẫn OPEN (BR-OPEN-001).
Ví dụ: người phụ trách thu 100.000đ/áp cọc được; nhân viên khác bị 403. Cọc 800.000đ áp 700.000đ còn 100.000đ, không tạo khoản thu thứ hai.

### BR-PKG-001 — Bán gói một thao tác
Trạng thái: CONFIRMED. Nguồn: người dùng 21/10/2026. Đã triển khai sellPackage.
OWNER/thu ngân chọn khách, dịch vụ đang hoạt động, tên gói, số buổi, giá bán toàn gói và hạn thanh toán đã thống nhất. Một transaction tạo Invoice và Treatment liên kết; không yêu cầu hóa đơn có sẵn, không ghi tiền tự động. Giá gói do người bán nhập, không tự nhân giá lẻ với số buổi. API treatment cũ giữ tương thích dữ liệu cũ; giao diện bán mới dùng sellPackage.
Ví dụ: retry cùng key chỉ có một hóa đơn và một gói; lỗi không để lại hóa đơn đơn lẻ.

### BR-PKG-002 — Dùng gói khi còn nợ
Trạng thái: CONFIRMED. Nguồn: spa và yêu cầu người dùng 21/10/2026.
Khách được dùng gói khi còn nợ trong hạn thanh toán được chọn lúc bán. Invoice.dueDate là nguồn hạn thanh toán; không tự gán 7/14 ngày hay mốc bắt đầu tính. Gói cũ thiếu hạn không tự backfill. Quy định khoảng 1–2 tuần là thông tin đã khảo sát; số ngày/mốc tính chuẩn vẫn BR-OPEN-010.
Quá hạn chỉ cảnh báo và cần đối soát; chưa tự khóa gói, thu phí, đổi trạng thái hay trừ thêm buổi vì chế tài quá hạn chưa chốt. Đặt lịch/ghi buổi vẫn kiểm tra gói còn buổi, cùng spa/khách/dịch vụ và xác nhận; không bắt paid=total.

### BR-PKG-003 — Thời hạn sử dụng gói
Trạng thái: CONFIRMED về phạm vi tham khảo; thời hạn cụ thể từng gói (BR-OPEN-002) và mốc bắt đầu tính (BR-OPEN-009) còn mở. Nguồn: spa xác nhận 21/10/2026.
Gói có thời hạn sử dụng tùy loại dịch vụ: chăm sóc mặt khoảng 1–2 năm, triệt lông khoảng 2–5 năm. Thời hạn cụ thể của từng gói (BR-OPEN-002), mốc bắt đầu tính từ ngày mua hay ngày dùng đầu tiên (BR-OPEN-009), lưu trữ và kiểm tra tự động chưa chốt.
Ví dụ kiểm tra: gói triệt lông hiển thị ngày hết hạn; hệ thống cảnh báo khi gần hết hạn.

### BR-PKG-004 — Bảo lưu gói
Trạng thái: CONFIRMED về quyền bảo lưu; tiêu chí lý do hợp lý và người duyệt còn mở (BR-OPEN-002). Nguồn: spa xác nhận 21/10/2026.
Spa có thể chấp nhận bảo lưu gói khi khách có lý do hợp lý. Tiêu chí lý do hợp lý, thời gian bảo lưu tối đa, người có quyền duyệt (BR-OPEN-002) và quy trình kỹ thuật chưa chốt.
Ví dụ kiểm tra: chủ spa ghi bảo lưu có lý do và ngày tiếp tục; gói không hết hạn trong thời gian bảo lưu.

## Thiết kế MVP chờ duyệt

### BR-TECH-001 — Tiền và số dư hợp lệ
Trạng thái: PROPOSED; đang áp dụng.
Tiền integer VNĐ, mỗi khoản tối đa 1.000 tỷ; số thu/phân bổ dương. Không thu vượt nợ, không phân bổ vượt cọc/nợ; cọc và paid không âm. Dòng tiền khác doanh thu kế toán.
Ví dụ kiểm tra: cọc 150.000đ không phân bổ được 200.000đ; từ chối NaN và tiền lẻ.

### BR-TECH-002 — Quyền, transaction và retry
Trạng thái: PROPOSED; đang áp dụng.
Cách ly spa, nạp lại quyền trong transaction; Control tuần tự hóa ghi theo spa. OWNER duyệt phân bổ; OWNER/thu ngân ghi tiền; STAFF ghi buổi và cập nhật lịch của mình. Ghi dữ liệu, audit, idempotency cùng transaction.
Ví dụ kiểm tra: retry cùng key/payload chỉ ghi một lần; khác payload trả 409; ID spa khác bị từ chối.

### BR-TECH-003 — Xác nhận và số buổi
Trạng thái: PROPOSED; đang áp dụng.
MVP lưu tham chiếu phiếu/bằng chứng, snapshot và digest, không tải ảnh/chữ ký. Ghi use và giảm remaining cùng transaction; không có API sửa/xóa xác nhận. Một invoice tối đa một gói.
Ví dụ kiểm tra: hai yêu cầu đồng thời dùng buổi cuối chỉ một thành công.

### BR-TECH-004 — Sổ tiền và sửa sai
Trạng thái: PROPOSED; đang áp dụng.
Ngày Việt Nam UTC+7; mở sổ hôm nay với tiền đầu ngày nhập tay. Ghi tiền chỉ khi ngày hiện tại mở. Chốt: expected = opening + thu tiền mặt - chi tiền mặt; difference = counted - expected. Chuyển khoản tính riêng. Chủ spa mở lại có lý do. Đảo sai sót ghi bút toán đối ứng hôm nay, không sửa tiền gốc và không thay hoàn tiền.
Ví dụ kiểm tra: expected 2.500.000đ, counted 2.450.000đ cho difference -50.000đ; không tự cân sổ. Đảo lần hai bị từ chối.

### BR-TECH-005 — Lịch và snapshot giá
Trạng thái: PROPOSED; đang áp dụng.
Không đặt quá khứ, chỉ chọn dịch vụ/nhân viên hoạt động. Lịch cùng nhân viên dùng khoảng [startAt,endAt), không giao nhau. Hóa đơn snapshot tên/giá dịch vụ lúc tạo; sửa giá không sửa hóa đơn cũ. Hoàn thành dịch vụ lẻ không tự thu tiền; lịch thuộc gói theo BR-APT-003.
Ví dụ kiểm tra: lịch 09:00–10:00 nối 10:00–11:00 được phép; lịch 09:30 bị từ chối. Sửa giá không đổi total hóa đơn cũ.

### BR-TECH-006 — Chuẩn hóa và phạm vi định danh
Trạng thái: PROPOSED; đang áp dụng.
Email trim/lowercase, unique toàn hệ thống. SĐT khách bỏ khoảng trắng, dấu chấm, ngoặc, gạch nối; +84 chuyển thành 0; nhận 10–11 chữ số bắt đầu 0; kiểm tra trùng trong cùng spa, kể cả dữ liệu cũ được chuẩn hóa khi so sánh. Chưa có unique index SĐT, ghi qua operations được Control bảo vệ.
Ví dụ kiểm tra: +84 900 000 000 và 0900000000 trùng nhau; email viết hoa không tạo tài khoản thứ hai.

### BR-TECH-007 — Ngừng hoạt động giữ lịch sử
Trạng thái: PROPOSED; đang áp dụng.
OWNER sửa khách/dịch vụ/STAFF; ngừng/mở lại dịch vụ và STAFF. Chặn ngừng khi còn lịch CONFIRMED; không khóa OWNER. Danh sách chọn chỉ có bản ghi hoạt động, lịch sử vẫn tra cứu được. Chưa có xóa khách.
Ví dụ kiểm tra: STAFF đã ngừng không thao tác được, dịch vụ ngừng không tạo hóa đơn mới, lịch sử cũ vẫn còn.

## Các câu hỏi chưa chốt

| Mã | Trạng thái | Đã xác nhận một phần | Còn mở (chưa chốt) | Ví dụ kiểm tra sau khi chốt |
|---|---|---|---|---|
| BR-OPEN-001 | OPEN | Chưa có | Chưa rõ nhân viên có được lập hóa đơn dịch vụ không gắn với lịch hẹn không | Nhân viên có được tự tạo hóa đơn dịch vụ lẻ khi khách không đặt lịch hẹn trước hay không? |
| BR-OPEN-002 | PARTIALLY ANSWERED | Thời hạn tùy từng gói (mặt khoảng 1–2 năm, triệt lông khoảng 2–5 năm theo BR-PKG-003); spa có thể bảo lưu nếu khách đưa ra lý do hợp lý (BR-PKG-004) | Thời hạn cụ thể của từng gói, tiêu chí “lý do hợp lý” và người có quyền duyệt bảo lưu | Gói chăm sóc da mặt cụ thể hạn bao nhiêu tháng? Tiêu chí nào được coi là lý do hợp lý và ai có quyền duyệt bảo lưu? |
| BR-OPEN-003 | PARTIALLY ANSWERED | Nhân viên cho khách xác nhận buổi liệu trình trên app (BR-TRT-001) | Phương án thay thế khi không thể xác nhận trên app; chưa được tự kết luận ảnh chụp gửi nhóm chat là đủ | Khách không dùng được app thì dùng phương thức nào thay thế? Ảnh chụp màn hình nhóm chat có đủ điều kiện làm bằng chứng hợp lệ không? |
| BR-OPEN-004 | OPEN | Chưa có (chính sách chung là không hoàn cọc/tiền theo BR-DEP-001, BR-TRT-002) | Chưa chốt ngoại lệ hoàn tiền khi spa hủy dịch vụ hoặc không thể tiếp tục cung cấp | Khi spa chủ động hủy dịch vụ thì ai duyệt hoàn tiền, tỷ lệ hoàn bao nhiêu và quy trình xử lý thế nào? |
| BR-OPEN-005 | PARTIALLY ANSWERED | Chỉ chủ spa được sửa khoản thu chi đã ghi (BR-CASH-001) | Quy trình mở lại hoặc xử lý khoản ghi nhầm đã chốt sổ | Khoản thu chi phát hiện ghi nhầm sau khi đã chốt sổ thì mở lại ngày hay dùng bút toán điều chỉnh ở ngày hiện tại? |
| BR-OPEN-006 | OPEN | Chưa có | Chưa chốt cách ghi nhận doanh thu gói và doanh thu dịch vụ | Tiền bán gói thu trước ghi nhận toàn bộ doanh thu lúc thu tiền hay phân bổ dần theo từng buổi hoàn thành? |
| BR-OPEN-007 | OPEN | Chưa có | Chưa rõ triệt lông tính theo buổi hay theo liệu trình (trọn gói bảo hành hay gói cố định số buổi) | Gói triệt lông trên hóa đơn và hồ sơ liệu trình ghi nhận số buổi cố định hay liệu trình trọn gói? |
| BR-OPEN-008 | PARTIALLY ANSWERED | Khách dừng gói thì không hoàn tiền hoặc đổi sang dịch vụ có giá trị tương đương (BR-TRT-002) | Cách tính giá trị phần gói chưa sử dụng (và người có quyền duyệt đổi) | Gói 10 buổi 5 triệu đã dùng 3 buổi: phần còn lại tính theo tỷ lệ gói (3.5 triệu) hay trừ theo giá lẻ từng buổi đã dùng? |
| BR-OPEN-009 | OPEN | Chưa có | Chưa rõ thời hạn gói bắt đầu từ ngày mua hay ngày sử dụng đầu tiên | Khách mua gói ngày 01/01 nhưng đến 01/03 mới đi buổi đầu tiên thì thời hạn hết hạn tính từ 01/01 hay từ 01/03? |
| BR-OPEN-010 | PARTIALLY ANSWERED | Khách có thể dùng gói trước và thanh toán trong khoảng 1–2 tuần (BR-PKG-002) | Số ngày chính xác và mốc bắt đầu tính thời hạn thanh toán | Thời hạn thanh toán là đúng 7 ngày hay 14 ngày; mốc bắt đầu tính từ ngày tạo hóa đơn/mua gói hay từ ngày dùng buổi đầu? |
| BR-OPEN-011 | OPEN | Ghi nhận sản lượng thực tế (số ca dịch vụ hoàn thành, số buổi liệu trình đã ghi) làm căn cứ đối soát | Công thức tính tiền hoa hồng (% theo dịch vụ, định mức cố định theo ca/buổi hay hoa hồng bán gói) và thời điểm ghi nhận | Hoa hồng tính theo % giá dịch vụ hay số tiền cố định mỗi ca? Tính ngay khi làm xong hay sau khi hóa đơn được thanh toán đủ? |
| BR-OPEN-012 | OPEN | Nhân viên chỉ xem thông tin của chính mình; chủ spa xem toàn bộ | Thẩm quyền của cấp quản lý (hoặc quản lý ca) trong việc xem lương/hoa hồng của nhân viên khác | Quản lý spa có được xem bảng lương và hoa hồng của nhân viên cấp dưới không hay chỉ chủ spa được xem? |
| BR-OPEN-013 | OPEN | Đã có tài khoản nhân sự và phân định vai trò OWNER / STAFF / thu ngân | Cơ cấu tính lương (lương cứng, theo ca, theo giờ, phụ cấp) và chu kỳ chốt/chi trả bảng lương | Mức lương cơ bản là bao nhiêu? Chu kỳ chốt lương theo tháng hay theo tuần? Quy trình phê duyệt bảng lương ra sao? |

### Chi tiết nội dung các mã BR-OPEN

- **BR-OPEN-001 (OPEN)**: Chưa rõ nhân viên (STAFF) có được lập hóa đơn dịch vụ không gắn với lịch hẹn không. Hiện tại completeAppointment gắn liền với lịch; việc tạo hóa đơn độc lập chưa chốt quyền cho STAFF.
- **BR-OPEN-002 (PARTIALLY ANSWERED)**:
  - *Phần đã xác nhận*: Thời hạn tùy từng gói dịch vụ (gói chăm sóc da mặt khoảng 1–2 năm, triệt lông khoảng 2–5 năm theo BR-PKG-003); spa có thể chấp nhận bảo lưu nếu khách đưa ra lý do hợp lý (BR-PKG-004).
  - *Phần còn mở*: Thời hạn cụ thể của từng gói danh mục, tiêu chí cụ thể để xác định “lý do hợp lý”, thời gian bảo lưu tối đa và người có thẩm quyền duyệt bảo lưu.
- **BR-OPEN-003 (PARTIALLY ANSWERED)**:
  - *Phần đã xác nhận*: Nhân viên cho khách xác nhận buổi liệu trình trên app (BR-TRT-001).
  - *Phần còn mở*: Phương án thay thế khi không thể xác nhận trên app (khách không có smartphone, app lỗi, mất mạng); chưa được tự kết luận ảnh chụp gửi nhóm chat là đủ điều kiện làm bằng chứng xác nhận buổi.
- **BR-OPEN-004 (OPEN)**: Chưa chốt ngoại lệ hoàn tiền khi spa hủy dịch vụ hoặc không thể tiếp tục phục vụ (chính sách chung hiện tại là không hoàn tiền theo BR-DEP-001, BR-TRT-002; ngoại lệ do lỗi từ phía spa chưa có quy trình và người duyệt).
- **BR-OPEN-005 (PARTIALLY ANSWERED)**:
  - *Phần đã xác nhận*: Chỉ chủ spa (OWNER) được sửa khoản thu chi đã ghi (BR-CASH-001).
  - *Phần còn mở*: Quy trình mở lại sổ ngày hoặc xử lý khoản ghi nhầm đã chốt sổ (mở lại sổ ngày cũ hay lập bút toán đối ứng/điều chỉnh ở ngày hiện tại).
- **BR-OPEN-006 (OPEN)**: Chưa chốt cách ghi nhận doanh thu gói và doanh thu dịch vụ (dòng tiền thực thu đối chiếu với doanh thu kế toán: ghi nhận một lần lúc bán hay phân bổ theo từng buổi dịch vụ hoàn thành).
- **BR-OPEN-007 (OPEN)**: Chưa rõ dịch vụ triệt lông tính theo buổi hay theo liệu trình (gói cố định số buổi hay trọn gói bảo hành định kỳ).
- **BR-OPEN-008 (PARTIALLY ANSWERED)**:
  - *Phần đã xác nhận*: Khách dừng gói thì không hoàn tiền hoặc đổi sang dịch vụ có giá trị tương đương khi spa chấp thuận (BR-TRT-002).
  - *Phần còn mở*: Cách tính giá trị phần gói chưa sử dụng (tính theo tỷ lệ số buổi còn lại hay lấy tổng tiền gói trừ đi giá đơn lẻ của các buổi đã dùng) và thẩm quyền duyệt đổi.
- **BR-OPEN-009 (OPEN)**: Chưa rõ thời hạn sử dụng gói bắt đầu tính từ ngày mua gói (ngày tạo hóa đơn) hay từ ngày sử dụng buổi đầu tiên.
- **BR-OPEN-010 (PARTIALLY ANSWERED)**:
  - *Phần đã xác nhận*: Khách có thể dùng gói trước và thanh toán trong khoảng 1–2 tuần (BR-PKG-002).
  - *Phần còn mở*: Số ngày chính xác (ví dụ đúng 7 ngày, 10 ngày hay 14 ngày) và mốc bắt đầu tính thời hạn thanh toán (tính từ ngày mua/tạo hóa đơn hay ngày làm buổi đầu tiên).
- **BR-OPEN-011 (OPEN)**: Công thức tính tiền hoa hồng và thời điểm ghi nhận hoa hồng.
  - *Phần đã xác nhận*: Hệ thống ghi nhận sản lượng thực tế (số ca dịch vụ hoàn thành, số buổi liệu trình đã ghi) làm căn cứ đối soát minh bạch; nhân viên xem ca của mình, chủ spa xem toàn bộ.
  - *Phần còn mở*: Công thức tính cụ thể (% giá dịch vụ, định mức cố định theo ca/buổi hay hoa hồng bán gói) và thời điểm ghi nhận (khi hoàn thành ca làm việc hay sau khi hóa đơn được thanh toán đủ). Không tự đặt công thức hoặc số tiền giả định.
- **BR-OPEN-012 (OPEN)**: Quyền của cấp quản lý trong việc xem lương và hoa hồng của nhân viên khác.
  - *Phần đã xác nhận*: Chủ spa (OWNER) có quyền xem toàn bộ; nhân viên (STAFF) chỉ có quyền xem thông tin của chính mình.
  - *Phần còn mở*: Quyền hạn của cấp quản lý trung gian (nếu có tài khoản Quản lý / Manager trong tương lai) có được xem thông tin lương và hoa hồng của nhân viên cấp dưới hay không.
- **BR-OPEN-013 (OPEN)**: Quy chế tiền lương nhân sự và chu kỳ chốt bảng lương.
  - *Phần đã xác nhận*: Có danh sách nhân sự với vai trò và cờ thu ngân; chưa kích hoạt bảng tính tiền lương tự động.
  - *Phần còn mở*: Mức lương cơ bản, tính lương theo ca/giờ làm, các khoản phụ cấp/giảm trừ, chu kỳ chốt bảng lương và quy trình phê duyệt chi trả lương.

## Đối chiếu kiểm thử

`tests/rules.test.mjs`: tiền, cọc, nợ, lịch, ngày, xác nhận. `tests/integration.test.ts`: transaction, idempotency, quyền, phân bổ, lượt dùng, trùng định danh, sửa và trạng thái. Đọc `VALIDATION.md` để biết trạng thái thực chạy; có ca test không có nghĩa đã kiểm chứng trên database.

## Bổ sung lịch hẹn — 20/10/2026

### BR-APT-001 — Hoãn, dời, hủy lịch
Trạng thái: CONFIRMED về nhu cầu. Nguồn: người dùng yêu cầu xử lý khách đến sớm/muộn ngày 20/10/2026.
Cần hỗ trợ dời lịch, hoãn lịch, hủy lịch. Không tự thu phí, hoàn cọc hay trừ buổi khi đổi lịch.
Ví dụ kiểm tra: đổi từ 14h sang 16h không phát sinh giao dịch tiền.

### BR-TECH-008 — Trạng thái và quy trình đổi lịch
Trạng thái: PROPOSED; đang áp dụng trong MVP. Ghi chú xung đột: xem bên dưới.
- Dời lịch: đã có giờ mới, kiểm tra tương lai/nhân viên hoạt động/trùng lịch và chuyển CONFIRMED. Giữ thời lượng đã đặt, không lấy thời lượng danh mục mới.
- Hoãn: chưa chốt giờ mới, chuyển POSTPONED; giữ giờ cũ để tham khảo, không giữ khung giờ, không tính vào lịch hôm nay. Cần lý do.
- Xếp lại lịch hoãn: ⚠️ Yêu cầu xác nhận 21/10/2026 — giữ bản ghi POSTPONED để tra cứu lịch sử và tạo lịch hẹn MỚI cho giờ đã chốt; không cập nhật giờ trên cùng bản ghi cũ. Cách triển khai hiện tại (reschedule cập nhật bản ghi POSTPONED cùng chỗ) là PROPOSED và xung đột với yêu cầu này; cần xét lại khi sửa code.
- Hủy: chuyển CANCELLED, kết thúc cuộc hẹn; không mở lại. POSTPONED cũng có thể hủy.
- Chỉ CONFIRMED được hoàn thành; không hoàn thành trước giờ bắt đầu. Lịch hoãn cần có lịch CONFIRMED mới trước khi hoàn thành.
- OWNER/thu ngân điều chỉnh lịch của spa. STAFF thường chỉ điều chỉnh lịch của mình, không tự chuyển cho người khác.
- Dời/hoãn/hủy lưu audit trước/sau và lý do; idempotency cùng transaction. Hủy qua UI yêu cầu lý do; API giữ tương thích cho client cũ không gửi reason.
Ví dụ kiểm tra: sau hoãn 14h–15h, nhân viên nhận được lịch khác 14h; đặt lịch mới cho lịch hoãn vào 14h bị 409. Hai request cùng dời vào một chỗ trống không được cùng chiếm khung giờ.

Còn mở: thời gian cho phép trễ, phí dời/hủy, giới hạn số lần đổi, ghi giờ khách đến/check-in. Chưa tự áp dụng chế tài hoặc quy trình check-in.

## Liên kết lịch với hóa đơn — 20/10/2026

### BR-APT-002 — Hoàn thành dịch vụ lẻ và hóa đơn
Trạng thái: CONFIRMED về phạm vi. Nguồn: người dùng chọn “liên kết với hóa đơn trước” sau khi thống nhất luồng xác nhận.
- Nhân viên được phân công hoặc OWNER/thu ngân bấm Hoàn thành & lập hóa đơn, kiểm tra thông tin và xác nhận. Hủy form không đổi lịch.
- Khi xác nhận, lịch COMPLETED và hóa đơn mới OPEN, paid=0 được lưu cùng transaction; không tự thu tiền, áp cọc hoặc trừ buổi.
- Lịch đã có hóa đơn thì dùng lại, không tạo thêm khi retry/click lại. Có thể chọn hóa đơn đã lập đúng khách và dịch vụ để liên kết, không tự đoán hóa đơn cũ.
- Lịch đã hoàn thành từ trước nhưng chưa liên kết có thể lập/liên kết hóa đơn sau. Lịch hủy/hoãn hoặc chưa đến giờ không được hoàn thành và lập hóa đơn.
Ví dụ: lịch dịch vụ 350.000đ hoàn thành → một hóa đơn nợ 350.000đ; thu tiền ở thao tác Payment riêng sau khi thực nhận.

### BR-TECH-009 — Phân quyền và liên kết 1–1
Trạng thái: PROPOSED; đang áp dụng.
- Cập nhật theo BR-APT-003: STAFF hoàn thành lịch của mình cũng tự sinh hóa đơn qua hệ thống; không được tự chọn hóa đơn cũ/hạn trả, xem tài chính hoặc thu tiền. OWNER/thu ngân xử lý thanh toán.
- Invoice.appointmentId tùy chọn, unique theo spa khi tồn tại. Hóa đơn độc lập không bắt buộc có lịch. Luồng gắn lịch vào gói bổ sung theo BR-APT-003.
- Khi tạo mới, snapshot tên/giá danh mục tại lúc xác nhận; không sửa paid/total của hóa đơn có sẵn khi liên kết. Hạn trả trong form chỉ áp dụng cho hóa đơn mới.
- Hóa đơn đã gắn lịch khác, sai khách/dịch vụ/spa hoặc hóa đơn đã dùng tạo gói đều bị từ chối. Dữ liệu lỗi không được tự ghép.
- Lịch cũ giữ nguyên, không tự truy ngược để đoán hóa đơn; người có quyền chọn đúng hóa đơn nếu đã tạo trước đó. Bản MVP chỉ hiển thị 500 bản ghi gần nhất; tìm/liên kết dữ liệu ngoài cửa sổ cần mở rộng truy vấn khi có nhu cầu.

## Gói khi đặt lịch và thanh toán — 20/10/2026

### BR-APT-003 — Lịch trong gói và lịch dịch vụ lẻ
Trạng thái: CONFIRMED về luồng. Nguồn: người dùng yêu cầu lịch trong gói trừ buổi khi hoàn thành; không có gói thì tạo hóa đơn và nhận tiền mặt/chuyển khoản, theo dõi trạng thái hóa đơn.
- Lịch đã liên kết gói: hoàn thành kèm xác nhận buổi, giảm đúng 1 remaining và tạo TreatmentUse cùng transaction; không tạo hóa đơn mới. Vẫn giữ BR-TRT-001: xác nhận thay thế phải có lý do.
- Lịch dịch vụ lẻ: hoàn thành tạo/liên kết invoice như BR-APT-002; nhận tiền bằng CASH hoặc BANK_TRANSFER, cho phép nợ/trả một phần.
- Trạng thái hóa đơn: OPEN (chưa trả), PARTIALLY_PAID (0 < paid < total), PAID (paid=total). Đảo thu/phân bổ phải cập nhật lại trạng thái theo paid; không sửa nhãn trạng thái độc lập với tiền.
- Không coi mở/quét QR là đã trả. Chỉ ghi Payment khi người có quyền xác nhận thực nhận tiền; backend yêu cầu receivedConfirmation=true.
Ví dụ: gói còn 7 buổi → hoàn thành còn 6, không sinh invoice; hóa đơn 350k trả 100k → PARTIALLY_PAID, nợ 250k; trả nốt → PAID.

### BR-TECH-010 — Gợi ý gói và QR tài khoản
Trạng thái: PROPOSED; đang áp dụng.
- Khi đặt lịch, lọc gói ACTIVE còn buổi theo khách và dịch vụ. Một gói phù hợp thì gợi ý chọn; nhiều gói thì chọn đúng gói. Người dùng có thể để trống để mua dịch vụ lẻ, backend không tự đoán gói.
- Appointment.treatmentId là liên kết rõ ràng, không tự suy luận vào lúc hoàn thành. Gói cũ xác định dịch vụ qua Invoice.serviceId. Không trừ khi đặt/hoãn/dời/hủy; chưa giữ chỗ số buổi.
- Khi hoàn thành, kiểm tra lại gói còn buổi. Hết buổi thì báo lỗi, giữ trạng thái lịch; không âm, không tự chuyển sang dịch vụ lẻ. Retry cùng hoặc khác key không giảm hai lần cho một lịch nhờ unique TreatmentUse.appointmentId.
- STAFF chỉ hoàn thành lịch gói mình phụ trách; OWNER/thu ngân theo quyền hiện có. appointmentStatus COMPLETED không cho bỏ qua xác nhận của lịch gói; completeAppointment không cho tạo invoice dịch vụ lẻ cho lịch gói.
- Ngân hàng, STK, tên chủ tài khoản cấu hình qua biến môi trường của instance. Chỉ hiển thị cho người có quyền tài chính. Có thể dùng ảnh QR tài khoản tại đường dẫn cùng website; chưa tự sinh QR động theo số tiền, chưa có webhook/kiểm tra sao kê tự động.
- Nếu chưa cấu hình ngân hàng/QR, hiển thị rõ chưa cấu hình; không tạo mã giả hoặc tự điền tài khoản.

Cập nhật này thay thế các mô tả cũ rằng hoàn thành mọi lịch đều không trừ buổi và chưa có liên kết lịch–gói. Hoàn thành lịch dịch vụ lẻ vẫn không trừ buổi.

Cập nhật quyền theo yêu cầu tự tạo hóa đơn: completeAppointment cho OWNER/thu ngân hoặc STAFF trên lịch của mình. Với STAFF, hệ thống tạo invoice tự động, không cho chọn existingInvoiceId/dueDate và không mở trang tài chính. appointmentStatus COMPLETED cho dịch vụ lẻ cũng tạo invoice để client cũ không bỏ sót hóa đơn; lịch gói bắt buộc completeTreatmentAppointment. Quyền tạo invoice độc lập, thu tiền và xem hóa đơn vẫn chỉ OWNER/thu ngân.


## Cập nhật ưu tiên theo yêu cầu mới nhất — 21/10/2026

Menu phân cấp có thể thu gọn/mở rộng, dùng chung cấu hình cây trên desktop và mobile. Tổng quan tại `/`; mỗi mục hoạt động mở trang riêng `/workspace/{section}`, hỗ trợ tải lại và Back/Forward. Server kiểm tra phiên và quyền: services/staff/audit chỉ OWNER, days/reports OWNER hoặc thu ngân. Không thay đổi quyền ghi tài chính hay phạm vi dữ liệu API workspace.

Yêu cầu này thay thế mô tả trước về trang Lương/Hoa hồng hiển thị sản lượng: chỉ tạo trang hoạt động khi nghiệp vụ được xác định. Hiện hai mục chỉ ghi “Chưa triển khai”, không liên kết, không có trang hoạt động, schema hoặc API lương/hoa hồng. Không tạo kỳ lương giả hay suy ra hoa hồng từ người ghi buổi. Khi triển khai: backend lấy spaId/actorId từ phiên, STAFF chỉ xem của mình, OWNER xem toàn spa. BR-OPEN-011 (công thức/thời điểm hoa hồng), BR-OPEN-012 (quyền quản lý xem nhân viên khác), BR-OPEN-013 (quy chế và kỳ lương) giữ OPEN. Cấu hình route là thiết kế kỹ thuật; không chốt thêm chính sách tài chính.


## Quy tắc ưu tiên mới: ký buổi và bảo lưu — 21/10/2026
Nguồn: người dùng xác nhận trong hội thoại và yêu cầu sửa code. Ghi đè mô tả cũ của BR-TRT-001, BR-TECH-003 và phần bảo lưu BR-PKG-004/BR-OPEN-002.
### BR-TRT-001 cập nhật — CONFIRMED
Mọi buổi mới cần khách ký trực tiếp trên màn hình. Có lịch: hoàn thành ca kèm chữ ký, trừ 1 buổi và hoàn thành lịch atomically. Không có lịch: ghi buổi trực tiếp trên gói kèm chữ ký. Không bắt chọn hình thức hoặc nhập mã phiếu; API mới từ chối payload chỉ có SIGNATURE_REFERENCE/ALTERNATIVE. Chưa ký/hủy không ghi buổi. Gói bảo lưu/hết buổi không dùng được. Không thu tiền hoặc tạo hóa đơn khi dùng buổi gói. Phiếu cũ giữ nguyên; xác nhận ngoại tuyến vẫn BR-OPEN-003.
### BR-PKG-004 cập nhật — CONFIRMED
Chỉ OWNER duyệt bảo lưu, gia hạn bảo lưu và mở lại. Xét lý do từng trường hợp; nhập ngày kết thúc cho từng gói, không có thời hạn chung. PAUSED giữ remaining; không tự ACTIVE dù holdUntil đã qua. Mở lại thủ công mới sử dụng tiếp. OWNER có thể nhập hạn sử dụng mới khi mở lại nếu duyệt riêng, bỏ trống giữ hạn cũ; không tự cộng thời gian bảo lưu. Không chốt danh sách lý do hợp lý hay công thức đổi gói. Phần người duyệt/quy trình bảo lưu của BR-OPEN-002 đã được trả lời; hạn gốc theo loại gói/mốc tính vẫn mở.
### BR-TECH-011 — PROPOSED kỹ thuật đang áp dụng
Nét ký là vector có giới hạn, lưu cùng snapshot ngữ cảnh, SHA-256, actor và staff thực hiện. Chữ ký không nằm trong danh sách workspace/audit, chỉ endpoint đọc có phiên/cùng spa và OWNER hoặc người ghi/thực hiện buổi. Buổi không lịch giữ quyền STAFF hiện hành, staffId=actor; buổi theo lịch giữ phân công và quyền hoàn thành cũ. remainingBefore ràng buộc số buổi đã hiển thị lúc ký; dữ liệu đổi trả409 yêu cầu ký lại. Retry cùng key trả bản ghi cũ; khác key với ảnh chụp số buổi cũ không được trừ thêm. Chữ ký vector không phải xác thực danh tính bằng chứng thư số.
Không tự khóa/hủy gói theo expiresOn hoặc tự đặt hạn ban đầu khi chưa có chính sách đầy đủ; ngày chủ spa duyệt được lưu để tra cứu.


## Khách hàng vượt 500 bản ghi - 22/10/2026

Nguồn: người dùng yêu cầu khắc phục giới hạn danh sách khi số khách lớn. CONFIRMED về nhu cầu tra cứu/chọn toàn bộ khách trong spa, không áp trần 500 khách. PROPOSED kỹ thuật: GET /api/customers phân trang, tìm theo tên/điện thoại/ghi chú hoặc ID; giới hạn tối đa 100 mỗi request là giới hạn tải, không phải giới hạn số khách được lưu. OWNER/STAFF đã xác thực xem khách cùng spa; quyền sửa vẫn chỉ OWNER. Không thay quyền ghi tài chính. Các danh sách giao dịch/báo cáo cũ vẫn còn giới hạn riêng, không coi đã xử lý toàn bộ.


## Tra cứu lịch sử không giới hạn 500 - 22/10/2026

CONFIRMED về yêu cầu: bỏ trần 500 ở toàn bộ danh sách và thông báo trên giao diện. PROPOSED kỹ thuật: tải 1..100 dòng mỗi request, count trên toàn bộ dữ liệu được quyền xem, thứ tự ổn định theo thời điểm và _id, tìm/lọc trước khi phân trang. Quyền đọc và ghi tài chính giữ nguyên: STAFF xem lịch được giao, hóa đơn trực tiếp/gói được giao, cọc và phân bổ trong phạm vi hóa đơn được phép, sổ thu chi của mình; OWNER/thu ngân giữ phạm vi tài chính hiện có. Backend kiểm tra quyền section theo menu. OWNER mới xem audit, danh sách nhân viên, danh mục dịch vụ; ngày/báo cáo chỉ OWNER/thu ngân. Không đổi transaction, idempotency hoặc audit của thao tác ghi. Tổng ngày, số gói/buổi và báo cáo dùng truy vấn tổng hợp toàn bộ dữ liệu đúng scope.


## Xác nhận mới — 22/10/2026: danh mục gói, khuyến mãi, tư vấn và hóa đơn
Nguồn: yêu cầu người dùng và lựa chọn trong phiên. Các rule sau là CONFIRMED, ưu tiên hơn mô tả cũ mâu thuẫn.
- BR-PKG-005: tạo sẵn danh mục gói; lúc bán chỉ chọn/gán khách. Snapshot dịch vụ/tên/số buổi/giá, không đổi gói đã bán khi sửa danh mục. Quản lý danh mục OWNER, bán gói giữ quyền OWNER/thu ngân hiện hành (quyền kỹ thuật PROPOSED).
- BR-GIFT-001: một lần bán có thể tặng nhiều gói; nhập tên đợt khuyến mãi cho lần bán có quà. Giá quà luôn 0, mỗi gói có số buổi riêng. Backend bỏ quyền nhập giá quà. Tất cả hóa đơn/gói tặng cùng giao dịch bán; lỗi một quà phải rollback toàn bộ, retry không nhân đôi quà.
- BR-INV-002: tạo hóa đơn chọn dịch vụ rồi sửa nội dung/giá. Giá mua lẻ nguyên VNĐ dương. Ghi nhận một buổi gói đúng khách/dịch vụ, ACTIVE/còn buổi và có chữ ký hợp lệ tạo một hóa đơn SESSION tổng=paid=0, trạng thái PAID cùng transaction ghi Use/trừ buổi/hoàn thành lịch nếu có. Không Payment/CashEntry cho 0đ. Nợ hóa đơn mua gói không thay đổi. Retry hoàn thành cùng lịch/key không nhân đôi hóa đơn hay trừ thêm buổi.
- BR-CONSULT-001: khách có tư vấn mặc định; bán gói/hóa đơn cho chọn tư vấn riêng, để trống dùng mặc định. Tư vấn cùng spa và active; tên tư vấn và người tạo snapshot vào hóa đơn, người tạo lấy phiên. Xóa tư vấn mặc định không xóa lịch sử hóa đơn.
- BR-COMMISSION-001: cấu hình mức tiền cố định riêng từng dịch vụ (nguyên VNĐ không âm). Mức được snapshot cho hóa đơn mới, không tự tính trả/ghi thu chi. BR-OPEN-011 chỉ đóng phần hình thức mức cố định; thời điểm/đối tượng hưởng, cách chia và trường hợp quà tặng vẫn OPEN. Lương/kỳ chốt lương không thay đổi.
- BR-HISTORY-001: bỏ mục nhật ký riêng trên menu, tích hợp tra cứu vào hóa đơn/lịch sử khách; không xóa audit. Chữ ký chỉ OWNER hoặc actor/staff của buổi theo quyền đã có; thu ngân không tự được thêm quyền xem chữ ký. Lịch sử khách chỉ chứa hóa đơn trong phạm vi tài chính người xem.
Ví dụ: bán gói A 10 buổi 2tr, tặng B 3 buổi tạo hóa đơn mua 2tr và hóa đơn quà 0đ. Khách ký dùng B một buổi: B còn2, có hóa đơn buổi 0đ và chữ ký; nợ A giữ nguyên, không phát sinh khoản thu.


## Giao diện Thu ngân — 22/10/2026
CONFIRMED về nhu cầu: người dùng yêu cầu tham khảo luồng EasySalon để làm SpaCare. PROPOSED kỹ thuật: route cashier chỉ OWNER/thu ngân, khớp quyền lập invoice/sellPackage hiện hành; STAFF thường giữ quyền xem/thu các hóa đơn được giao qua mục Hóa đơn. Nháp trước khi bấm Lưu chỉ ở state trình duyệt, tìm/chọn/chỉnh không tạo dữ liệu DB. Lưu dùng invoice/sellPackage hiện có cùng Idempotency-Key/transaction; nhận tiền vẫn riêng bằng payment có xác nhận thực nhận. Không tự mở sổ, ghi thu hay áp cọc khi lưu hóa đơn. Không đổi chính sách hoa hồng, lương, giảm giá hoặc quyền tài chính vì tham khảo ứng dụng khác.


## Tham khảo phân hệ và đọc dữ liệu — 22/10/2026
CONFIRMED về yêu cầu tham khảo EasySalon cho các màn liên quan; các lựa chọn đọc/giao diện dưới đây là PROPOSED kỹ thuật, không chốt thêm quy chế tài chính:
- Bộ lọc kết hợp tenant/quyền bằng AND, thực hiện trước count/skip/limit. Chọn nhân viên khác không làm vượt phạm vi lịch hoặc sổ tiền của STAFF. Ngày lọc lịch là startAt UTC+7; sổ tiền dùng day đã ghi, không suy lại ngày từ createdAt.
- Hóa đơn lọc thanh toán theo total/paid (gồm dữ liệu status cũ), quá hạn chỉ là dueDate trước hôm nay và còn nợ; không khóa gói hay tự áp phí. Hóa đơn0 thuộc nhóm đã thanh toán, không tạo dòng tiền.
- Hồ sơ khách hiển thị nợ/cọc/hóa đơn trong quyền đọc. STAFF không có hóa đơn thuộc phạm vi ở khách đó không được xem số dư cọc. Lịch/đến gần nhất chỉ trong lịch nhân viên được phép xem; số liệu hồ sơ không được gọi là tổng toàn spa nếu đang giới hạn quyền.
- Nhóm dịch vụ là nhãn quản lý tùy chọn, không đổi giá/lịch sử/số buổi. Chỉ OWNER tạo/sửa như quyền danh mục đang có. Gói mẫu lấy nhóm từ dịch vụ liên kết.
- Hồ sơ nhân viên chỉ OWNER, đếm lịch được giao/hoàn thành, buổi thực hiện và khách tư vấn. Sản lượng không phải tiền lương hay hoa hồng đã hưởng; không suy công thức trả tiền.


## BR-PAY-001 — Lương tháng cộng hoa hồng
CONFIRMED. Nguồn: người dùng chọn trong phiên22/10/2026. Lương cơ bản riêng từng người, cộng hoa hồng cố định cho người trực tiếp thực hiện khi hoàn thành dịch vụ; khách còn nợ không chặn ghi nhận. Buổi gói tặng0đ vẫn hưởng. Không ghi hoa hồng thực hiện chỉ vì bán gói/tạo hóa đơn.
BR-OPEN-011 đóng phần hình thức/mốc/người hưởng/quà tặng trong phạm vi trên. Không có hoa hồng tư vấn/bán hàng mới. BR-OPEN-013 đóng phần lương cơ bản tháng cộng hoa hồng; công, thuế, BHXH, quy chế điều chỉnh và lịch chi cụ thể chưa được xác nhận. BR-OPEN-012 vẫn không bổ sung MANAGER.
PROPOSED kỹ thuật đang triển khai:
- Snapshot mức hoa hồng từ invoice khi có (đã snapshot lúc tạo), nếu chưa có dùng Service hiện tại tại lần ghi nhận. Use mới lấy mức Service tại lúc ghi buổi. Không thay mức đã ghi, không backfill công việc hoàn thành cũ.
- Mỗi source ca/buổi và mỗi invoice thực hiện tối đa một Commission. Hoàn thành lịch gói chỉ ghi theo Use, không ghi thêm theo Appointment; retry không nhân đôi. Hóa đơn dịch vụ lẻ không lịch: OWNER/thu ngân xác nhận hoàn thành và chọn người làm; STAFF không tự nhận hóa đơn độc lập cho mình. Không gắn hóa đơn đã thực hiện vào lịch mới để tránh ghi trùng.
- Buổi không lịch mặc định nhân viên phiên; OWNER/thu ngân có thể chỉ định người trực tiếp làm. STAFF không chọn người khác. Đổi người trước ký phải xóa chữ ký cũ; snapshot ký/Commission dùng cùng người thực hiện.
- OWNER nhập thưởng/phụ cấp và khấu trừ với lý do, không tự suy từ chấm công. Tiền nguyên VNĐ, thực nhận không âm; một bảng/người/tháng. Tháng tương lai chưa lập bảng.
- Nháp lưu snapshot; cập nhật nháp phải đúng id, không vô tình ghi đè bảng đã có. Duyệt kiểm tra expectedTotal và tập hoa hồng chưa chốt, thay đổi trả409 yêu cầu cập nhật nháp. Duyệt gắn các khoản vào đúng bảng trong transaction.
- CONFIRMED theo yêu cầu mới nhất, thay thế đề xuất gom tồn trước tháng: bảng lương chỉ lấy hoa hồng có earnedAt trong đúng tháng của bảng. Hoa hồng tháng trước chưa chốt vẫn thuộc kỳ tháng trước, không tự chuyển sang tháng sau. Xem trước, lưu nháp và duyệt dùng cùng khoảng tháng theo giờ Việt Nam; khoản đến muộn vẫn ở tháng earnedAt của nó. Lương cơ bản không tự chia theo công hoặc ngày vào/nghỉ.
- Chỉ OWNER chi bảng APPROVED, phải xác nhận thực chi. Tiền dương cần sổ hôm nay OPEN, BANK_TRANSFER cần ghi chú/tham chiếu. Tiền0 chuyển PAID không tạo CashEntry0. Một bảng chỉ có một CashEntry PAYROLL; retry không chi hai lần.
- Không sửa bảng APPROVED/PAID, không hard delete khoản hoa hồng/bảng lương. Chưa có mở lại hoặc đảo chi lương; reverseCash thông thường từ chối PAYROLL để tránh lệch bảng và sổ. Quy trình xử lý trả lương nhầm cần thiết kế riêng.


## Cài hoa hồng theo dịch vụ — 22/10/2026
CONFIRMED: mỗi dịch vụ có một mức hoa hồng cố định dùng chung cho người trực tiếp thực hiện. OWNER tạo/cập nhật mức qua nút Tạo hoa hồng hoặc Sửa hoa hồng. Không thay đổi ledger đã ghi, bảng lương đã duyệt hay snapshot hóa đơn đã tạo. Quyền OWNER và snapshot vẫn theo triển khai hiện hành.

## BR-PRODUCT-001 - Dung tích sản phẩm tính bằng ml
CONFIRMED. Nguồn: yêu cầu người dùng ngày 22/10/2026. Khi thêm hoặc sửa danh mục sản phẩm, nhập dung tích theo số ml thay cho trường đơn vị dạng chai/lọ. Dung tích là số nguyên dương; tồn kho vẫn đếm số sản phẩm. Dữ liệu cũ chưa có dung tích giữ nguyên và không tự suy đoán.

## BR-PUBLIC-001 - Trang chủ và dịch vụ công khai
Trạng thái: CONFIRMED. Nguồn: yêu cầu người dùng ngày 22/10/2026.
- Đường dẫn `/` là trang chủ công khai của SpaCare, luôn hiển thị mà không tự động chuyển hướng đến `/login`.
- Khách chưa đăng nhập được xem toàn bộ trang chủ, danh sách dịch vụ `/services`, chi tiết dịch vụ `/services/[id]` và thực hiện đặt lịch `/booking`.
- Tuyệt đối không để lộ dữ liệu nội bộ như hoa hồng nhân viên, giá vốn hoặc cấu hình quản trị ra ngoài trang công khai.
- Khi người dùng đã đăng nhập truy cập `/`, vẫn hiển thị trang chủ công khai cùng thông tin tài khoản và nút điều hướng tương ứng với vai trò.

## BR-CUSTOMER-001 - Phân quyền và cổng khách hàng
Trạng thái: CONFIRMED. Nguồn: yêu cầu người dùng ngày 22/10/2026.
- Tài khoản vai trò CUSTOMER được truy cập dashboard khách hàng `/customer` để theo dõi lịch hẹn, số buổi liệu trình còn lại và hóa đơn thanh toán của chính mình.
- CUSTOMER bị chặn tuyệt đối (HTTP 403) khi truy cập không gian quản lý `/workspace` hoặc bất kỳ API quản trị nội bộ nào (`/api/workspace`, `/api/operations`, `/api/customers`, `/api/payroll`, `/api/products`, `/api/staff`, v.v.).
- Không cho phép bất kỳ khách hàng nào xem hoặc truy cập dữ liệu của khách hàng khác.
- Đăng nhập: OWNER và STAFF được điều hướng đến `/workspace`; CUSTOMER được điều hướng đến `/customer`.

## BR-APT-002 - Giờ hoạt động và giờ hẹn
Trạng thái: CONFIRMED. Nguồn: yêu cầu người dùng ngày 23/10/2026.
- Spa nhận lịch trong khung 09:00–22:00 theo giờ Việt Nam (Asia/Ho_Chi_Minh).
- Toàn bộ thời lượng dịch vụ phải kết thúc muộn nhất lúc 22:00 và nằm trong cùng ngày hoạt động. Lịch đặt mới và lịch dời đều được backend kiểm tra.
- Giao diện đặt lịch hiển thị các giờ bắt đầu cách nhau 30 phút; chỉ hiển thị giờ đủ thời lượng để kết thúc trước giờ đóng cửa.
- Mục Lịch theo ngày hiển thị dạng trục thời gian ngang từ 09:00 đến 22:00, chia theo nhân viên. Lịch cũ ngoài khung vẫn được hiển thị và đánh dấu để không làm mất dữ liệu.
Ví dụ kiểm tra: dịch vụ 60 phút nhận 21:00, từ chối 21:30; mọi dịch vụ từ chối giờ bắt đầu trước 09:00.

## BR-APT-003 - Báo kín lịch khi đặt trên web
CONFIRMED theo yêu cầu người dùng 23/10/2026: nếu không còn nhân viên rảnh trong toàn bộ thời lượng dịch vụ, trả 409 và báo “Khung giờ này đã có lịch, vui lòng chọn giờ khác”. Giữ quy tắc trùng theo nhân viên; còn nhân viên khác rảnh vẫn được đặt. Lịch CONFIRMED giữ chỗ; POSTPONED/CANCELLED không giữ chỗ. Hai lịch tiếp nối được phép.
PROPOSED kỹ thuật: dùng Control guard chung với thao tác nội bộ, transaction snapshot/majority và retry của MongoDB; yêu cầu UUID Idempotency-Key để gửi lại không sinh lịch thứ hai; ghi audit cùng transaction. Không tạo hồ sơ khách khi đặt thất bại.

## Đơn giản phiếu kho - 23/10/2026
CONFIRMED, yêu cầu người dùng 23/10/2026: phiếu nhập/xuất kho thủ công không bắt buộc lý do, form không hiển thị ô lý do. Thay yêu cầu nhập lý do trước đây. Khi thao tác từ sản phẩm cụ thể, giữ sản phẩm đó và không chọn lại. Backend vẫn kiểm tra OWNER, cùng spa, số lượng, tồn kho và giữ transaction/idempotency/audit.

## Ảnh và danh mục sản phẩm công khai - 23/10/2026
BR-PRODUCT-IMAGE-001 CONFIRMED: OWNER tải ảnh qua thư viện/camera; khách được xem danh mục sản phẩm đang bán. Backend kiểm tra phiên active, quyền và spa khi gắn ảnh. PROPOSED kỹ thuật: nhận JPG/PNG/WebP tối đa 5 MB, kiểm tra chữ ký định dạng, lưu GridFS; ảnh sản phẩm là ảnh công khai. Chưa hỗ trợ HEIC. Danh mục công khai chỉ có thông tin sản phẩm, không có SKU/tồn chính xác/cảnh báo kho/lịch sử. Instance MVP dùng spa đầu tiên theo _id cho danh mục công khai, không suy ra tenant từ đầu vào khách.


## Báo cáo và nhân viên — 23/10/2026
PROPOSED kỹ thuật theo yêu cầu tiếp tục: báo cáo tách giá trị hóa đơn (ngày tạo, thanh toán hiện tại), thu chi (ngày ghi sổ), kết quả nhân viên (ngày phát sinh). Không chốt doanh thu kế toán BR-OPEN-006. OWNER xem nhân viên; OWNER/thu ngân xem báo cáo tài chính. Tổng hợp toàn bộ bộ lọc cùng spa trước phân trang; CSV chỉ xuất tổng hợp.
GET /api/payroll view=salary thêm salarySummary: [{_id: DRAFT|APPROVED|PAID, count, total}] theo tháng/nhân viên trên toàn bộ dữ liệu. STAFF chỉ xem mình; danh sách nhân sự không gồm CUSTOMER. Không thay schema hoặc action chi lương. Buổi thiếu staffId không suy người thực hiện từ actorId. UI chung thẻ tổng hợp và liên kết Nhân viên/Bảng lương/Hoa hồng, thẻ mobile hai cột. Hai URL EasySalon chưa truy cập được trong phiên này.


## BR-LEAVE-001 — Thống kê nghỉ — 23/10/2026
CONFIRMED: nghỉ có phép/không phép chỉ để thống kê, chủ spa quyết định khi chốt lương; không tự động khấu trừ, thay lương hoặc hủy lịch. PROPOSED kỹ thuật: OWNER ghi/sửa ngày nghỉ; STAFF xem chính mình. Một ngày nguyên/người, chưa suy chính sách nửa ngày hay quy trình xin phép.
StaffLeave: spaId, staffId, staffName snapshot, day YYYY-MM-DD, type PERMITTED|UNPERMITTED, note, actorId, timestamps. Unique (spaId,staffId,day), index (spaId,day desc). Không xóa lịch sử audit.
POST /api/operations action recordStaffLeave {staffId,day,type,note?}: OWNER, cùng spa, nhân sự OWNER/STAFF; upsert theo người/ngày trong transaction guard có idempotency và audit before/after. Không ghi tài chính. GET /api/payroll view=salary thêm leaves (10/trang), leavePage, leaveTotal, leaveSummary [{_id:{staffId,type},count}], lọc tháng/nhân viên và phạm vi phiên trước tổng hợp/phân trang. UI trong Lương thống kê toàn tháng, danh sách ngày và nút ghi/sửa dành OWNER.


## Cập nhật ưu tiên mới nhất — 23/10/2026: nhập liệu, nghỉ và hoa hồng bán gói
Nguồn CONFIRMED: PROMPT CẬP NHẬT SPACARE trong phiên hiện tại. Thay thế BR-LEAVE-001 trước đó về chỉ thống kê: nay có duyệt, nửa ngày và cấu hình tính lương. Thay thế phạm vi cũ không có hoa hồng bán hàng bằng hoa hồng bán gói 5% trên thực thu đủ điều kiện; giữ nguyên hoa hồng thực hiện dịch vụ cố định.
CONFIRMED: OWNER duyệt và sửa bản nghỉ đã duyệt; có phép không đồng nghĩa hưởng lương; không suy ngày công từ lịch hẹn. OWNER cấu hình và chốt lương. Tiền lưu nguyên VNĐ, giao diện vi-VN. Không bắt mã sản phẩm, lý do/nội dung nhập kho; giữ dữ liệu lịch sử.
PROPOSED kỹ thuật đang áp dụng (không phải quy chế spa đã xác nhận):
- Bản nghỉ có startDay/endDay (gồm ngày cuối), period FULL/AM/PM cho mỗi ngày trong khoảng, type PERMITTED/UNPERMITTED, status PENDING/APPROVED/REJECTED, paid độc lập; reviewedBy/reviewedAt lưu lúc OWNER duyệt. STAFF gửi/sửa PENDING của mình; OWNER ghi/sửa mọi bản. Legacy thiếu status tiếp tục được xem là ngày đã ghi, paid=false, không bịa người duyệt. Không tính bản từ chối/chờ duyệt vào lương.
- Kiểm tra overlap theo ngày + sáng/chiều trong transaction Control chung. Nghỉ trùng công đã ghi bị từ chối; công không trùng nghỉ đang giữ chỗ; hai nửa khác buổi có thể cùng ngày. Công thực tế nhập bởi OWNER, không nhận ngày tương lai.
- Chính sách riêng từng người: standardDays, paidLeaveDays theo THÁNG, mode NONE hoặc DAILY. NONE/không cấu hình giữ lương tháng. DAILY yêu cầu OWNER xác nhận đủ dữ liệu công; earnedBase=round(baseSalary*min(standardDays,workdays+min(paidLeaveDays,nghỉ đã duyệt paid))/standardDays). Không tự coi thiếu lịch là nghỉ. Không tự tính OT, thuế, BHXH, phép tích lũy/năm. Giá trị 26 trong form chỉ gợi ý chưa lưu, không phải chính sách mặc định.
- Một Payroll hiện có: tổng = earnedBase + serviceCommissionTotal + saleCommissionTotal + bonus - deductions - advance; leaveDeduction chỉ là phần đã giảm trong earnedBase, không trừ lần hai. advance là khoản đã nhận do OWNER nhập, không ghi thêm dòng tiền; chưa có sổ tạm ứng riêng. Thiếu công khi DAILY trả lỗi. Lương âm bị từ chối, cần quy trình bù trừ riêng. Chốt kiểm tra fingerprint ngày nghỉ/công/chính sách và tập hoa hồng trước khi khóa. Sửa nguồn sau khi chốt không sửa bảng đã duyệt.
- Hóa đơn PACKAGE mới snapshot sellerId/sellerName tách consultant và performer. Không backfill người bán cho hóa đơn cũ. Giá đủ điều kiện là tổng giá bán sau giảm, phần đã thanh toán; cọc thực nhận sau khi phân bổ vào gói được tính một lần, không tính khi mới nhận cọc. Công thức cộng dồn floor((paid-refunded)/20), phát sinh delta nên chia đợt không sai làm tròn. Quà 0 và công nợ chưa thu không tạo hoa hồng bán.
- SaleCommission là ledger bổ sung để giữ nguyên unique index Commission dịch vụ cũ, không phải bảng lương thứ hai. Unique (spaId,sourceType,sourceId). Cùng payment/allocation/refund/reversal và idempotency/audit trong transaction. Điều chỉnh âm vào kỳ chưa chốt kế tiếp, không sửa khoản/bảng đã chi.
- refundPackage chỉ ghi hoàn ĐÃ THỰC HIỆN, OWNER xác nhận ngoại lệ và lý do. Không tự cho quyền hoàn khi khách dừng gói (BR-TRT-002 giữ), không dùng reverseCash làm hoàn tiền, không tự chuyển tiền. Cộng refunded riêng; paid giữ tổng đã thanh toán, không tái tạo công nợ từ tiền hoàn. Không tự đổi buổi/quyền lợi khi hoàn; điều kiện được hoàn và cách xử lý quyền lợi còn OPEN. REFUND không cho đảo bằng reverseCash thông thường.
- SKU cũ giữ nguyên khi sửa nếu không gửi; tạo mới sinh nội bộ SP-ObjectId, không phải trường nhân viên nhập. Phiếu kho vẫn chỉ số lượng như module đang có, chi mua hàng vẫn ghi riêng trong sổ thu chi; không thêm hoặc đổi chính sách giá nhập.
Cần xác nhận trước dùng tính lương thực tế: công chuẩn, hạn mức phép theo tháng hay năm/cộng dồn, cách làm tròn, OT/ngày lễ, quản lý sổ tạm ứng và bù trừ hoa hồng âm vượt lương; điều kiện ngoại lệ hoàn tiền/quyền lợi sau hoàn.


## Sửa lỗi đọc hóa đơn 0đ - 23/10/2026
Hóa đơn quà tặng/buổi liệu trình 0đ theo nghiệp vụ đã xác nhận: total=paid=0 có trạng thái PAID. Vẫn từ chối số âm, không nguyên và thanh toán vượt tổng. Không thay đổi dữ liệu hay tạo giao dịch thu tiền. Lỗi tải workspace phải hiển thị màn hình thử lại; chỉ phản hồi 401 mới hiển thị đăng nhập.


## BR-NOTIFY-001 — Quy tắc thông báo — 23/10/2026
CONFIRMED: chủ spa nhận thông báo web/push khi khách đặt lịch online. PROPOSED: mỗi OWNER active cùng spa nhận một bản ghi/lịch trong transaction; retry cùng idempotency không ghi trùng. Backend xác thực active/role và scope người nhận/spa; chỉ đăng ký thiết bị khi người dùng chủ động cấp quyền. Push ngoài màn hình không chứa thông tin khách. Không suy thêm SMS/email/nhắc lịch. Chi tiết và giới hạn giao nhận: PUSH_NOTIFICATIONS.md.


## BR-STAFF-PHONE-001 — Số điện thoại nhân viên — 23/10/2026
CONFIRMED: OWNER tạo nhân viên bằng họ tên, số điện thoại và mật khẩu; không yêu cầu email. Nhân viên dùng số điện thoại để đăng nhập. Quy tắc này thay yêu cầu email bắt buộc khi tạo nhân viên trước đây. Giữ kiểm tra OWNER/active/cùng spa, transaction/idempotency/audit và không ghi mật khẩu vào audit.
PROPOSED kỹ thuật: chuẩn hóa +84 về 0, bỏ khoảng trắng/dấu chấm/gạch/ngoặc; nhận 10–11 chữ số bắt đầu bằng 0. Phone unique toàn hệ thống tài khoản để đăng nhập không mơ hồ; không so với điện thoại hồ sơ Customer. Mật khẩu nhân viên giữ giới hạn hiện có 12–128 ký tự. Email tài khoản cũ vẫn đăng nhập được, không tự suy số điện thoại từ hồ sơ khách. Người dùng cũ chưa có số phải được OWNER nhập khi sửa.


## Bỏ ô tham chiếu ảnh chuyển khoản — 23/10/2026
CONFIRMED theo yêu cầu mới nhất: bỏ trường nhập tham chiếu ảnh chuyển khoản trong form thu tiền hóa đơn; không bắt ghi chú thay thế. Quy tắc này thay yêu cầu ghi tham chiếu/ghi chú ảnh khi thu chuyển khoản trước đây. Vẫn bắt xác nhận đã kiểm tra tài khoản và thực nhận tiền, giữ quyền, trạng thái ngày, transaction, idempotency và audit. PROPOSED kỹ thuật: paymentEvidence dùng chung chỉ kiểm tra receivedConfirmation; transferReference vẫn là trường tùy chọn trong API/schema và giữ toàn bộ dữ liệu lịch sử. Không thay quy trình xác nhận buổi liệu trình/chữ ký; tham chiếu chi lương riêng không thuộc thay đổi này.


## Trạng thái sổ hôm nay và mở sổ lặp — 23/10/2026
PROPOSED kỹ thuật theo yêu cầu sửa lỗi danh sách trống nhưng mở sổ báo đã tồn tại: GET workspace thêm todayDay cho OWNER/thu ngân, query trực tiếp cùng spa/ngày Việt Nam và độc lập bộ lọc/phân trang. Trang days không áp dụng từ khóa search vì không có ô tìm kiếm; vẫn giữ lọc trạng thái/khoảng ngày. UI hiển thị rõ hôm nay chưa mở/đang mở/đã chốt; đã mở không hiện nút tạo thêm, đã chốt chỉ OWNER có Mở lại với lý do. openDay trên sổ OPEN trả sổ hiện có, không đổi tiền đầu ngày, không tạo sổ thứ hai; sổ CLOSED trả 409 và không tự mở lại. Giữ transaction, idempotency và audit snapshot thực tế. Không thay chính sách ai được mở/chốt/mở lại hoặc ghi đè dữ liệu lịch sử.


## Xuất PDF hóa đơn và hoa hồng - 23/10/2026
CONFIRMED: PDF để tải, in hoặc chia sẻ hóa đơn khách hàng và bảng kê hoa hồng theo nhân viên/tháng trên máy tính và điện thoại.
PROPOSED kỹ thuật: API chỉ đọc từ phiên active và cùng spa. OWNER xem phạm vi spa; STAFF giữ quyền đọc hóa đơn hiện có, chỉ xuất hoa hồng của mình. Không ghi tài chính hoặc xác nhận thu tiền/chi lương. Bảng kê lấy toàn bộ tháng theo giờ Việt Nam, tách dịch vụ/bán gói, giữ điều chỉnh âm.
## Sửa kiểm tra hoa hồng 0đ - 23/10/2026
PROPOSED kỹ thuật, giữ cấu hình dịch vụ hiện có: hoàn thành lịch chấp nhận hoa hồng nguyên VNĐ bằng 0; vẫn từ chối số âm/sai kiểu/vượt giới hạn. Giữ transaction, idempotency, audit và unique nguồn phát sinh; không đổi schema hoặc quyền API. Integration kiểm tra hoàn thành lặp chỉ có một hoa hồng 0đ, không sửa dữ liệu lịch sử.



## Liệu trình theo số buổi hoặc thời gian — 23/10/2026
CONFIRMED theo yêu cầu mới nhất: danh mục có hai loại lựa chọn: SESSIONS nhập số buổi, TIME nhập thời hạn và không giới hạn số lần làm (ví dụ triệt 24/36 tháng). Thay thế phần chỉ hỗ trợ số buổi trước đây và chốt BR-OPEN-007 trong phạm vi này. Cả hai loại vẫn ký, ghi lịch sử từng lần, hóa đơn buổi 0đ và hoa hồng thực hiện theo quy tắc hiện có; tài chính mua gói vẫn riêng.
PROPOSED kỹ thuật: PackageTemplate/Treatment bổ sung packageType, durationMonths (1–120); TIME không lưu totalSessions/remaining, Treatment snapshot startsOn/expiresOn YYYY-MM-DD và usedSessions. Mặc định dữ liệu cũ thiếu packageType là SESSIONS, không backfill hay thay quyền lợi gói đã bán. Mốc từ ngày mua hay lần đầu vẫn OPEN: khi bán TIME (kể cả quà) phải chọn startsOn theo thỏa thuận, không tự mặc định. Hạn tính cộng tháng lịch, chặn ngày không tồn tại, kẹp cuối tháng; bao gồm ngày đầu/cuối theo giờ Việt Nam.
API packageTemplate/updatePackageTemplate nhận packageType + totalSessions hoặc durationMonths, không cả hai; sellPackage thêm startsOn bắt buộc nếu gói chính/quà thuộc TIME. Tạo/gửi lại vẫn transaction + idempotency + audit và cùng spa. use/invoice/completeTreatmentAppointment giữ remainingBefore: số buổi còn với SESSIONS, bộ đếm usedSessions với TIME để bắt xung đột chữ ký (0 ở lần đầu). Ghi TIME tăng usedSessions, không giảm quota hoặc tự COMPLETED. Backend chặn chưa bắt đầu/hết hạn/bảo lưu khi ghi lần làm và kiểm tra ngày dự định khi tạo/dời lịch. Bảo lưu không tự cộng hạn; OWNER gia hạn riêng như hiện có.
Giao diện danh mục chọn loại rồi hiện đúng ô; bán gói chọn ngày bắt đầu và xem hạn. Danh sách/thu ngân/lịch sử/khách hàng hiển thị hạn và không giới hạn thay số buổi. Không đổi indexes, không chạy migration dữ liệu vận hành.


## Hoa hồng chủ spa và thông tin khách — 23/10/2026
CONFIRMED: chủ spa trực tiếp bán gói cũng được ghi nhận và hiển thị hoa hồng bán gói 5% như nhân viên theo tiền thực thu đủ điều kiện. Giữ quy tắc cũ về thời điểm hưởng, hoàn/đảo và chống trùng; không tự backfill người bán hoặc hoa hồng lịch sử. Trang Hoa hồng thêm bộ lọc nhanh Của tôi cho OWNER; danh sách người hưởng gồm OWNER/STAFF.
GET /api/payroll view=commission và PDF hoa hồng bổ sung customerName/customerPhone từ Customer cùng spa, chỉ truy vấn customerId có trong các khoản hoa hồng đã lọc theo quyền, tháng và trang (PDF toàn bộ phạm vi xuất). STAFF chỉ xem khoản của mình, không nhận danh sách khách toàn spa hay ghi chú khách. Dữ liệu thiếu khách hiển thị Chưa ghi nhận. Không thay schema/index, số tiền hoặc trạng thái bảng lương.


## Chủ spa không tham gia lương/chấm công — 23/10/2026
CONFIRMED theo yêu cầu mới nhất: Lương, chính sách lương, ngày công và nghỉ phép chỉ áp dụng cho STAFF; loại OWNER khỏi lựa chọn, danh sách, tổng hợp và phân trang. Chủ spa vẫn quản lý/duyệt/ghi chi lương nhân viên. Hoa hồng giữ OWNER/STAFF, chủ spa bán gói vẫn hưởng và xem hoa hồng theo quy tắc thực thu hiện hành. Nội dung này thay phần trước cho phép OWNER là người nhận lương/chấm công.
PROPOSED kỹ thuật: GET /api/payroll view=salary giao scope được phép với IDs STAFF cùng spa trước mọi count/aggregate/page; view=commission giữ phạm vi cũ. Backend từ chối cấu hình/lập/duyệt/chi bảng lương, ghi công/nghỉ và duyệt nghỉ của OWNER; không chỉ ẩn trên UI. Không xóa hay sửa bảng lương/chấm công/hoa hồng lịch sử; bản OWNER cũ được giữ trong database nhưng không đưa vào danh sách/tổng lương hiện hành. Không thay schema/index hoặc tự chuyển khoản hoa hồng chủ spa thành chi lương.


## Chia hoa hồng bán gói cho nhiều người tư vấn — 23/10/2026
CONFIRMED: bán liệu trình có nút + Người cùng tư vấn; tổng quỹ hoa hồng vẫn 5% tiền thực thu đủ điều kiện, chia đều cho những người được chọn, không phải mỗi người 5%. OWNER vẫn được tham gia và hiện hoa hồng nhưng không thuộc lương/chấm công. Chỉ chia hoa hồng bán gói, không thay hoa hồng thực hiện dịch vụ.
PROPOSED kỹ thuật: sellPackage nhận participantIds? (1–20 IDs không trùng, gồm OWNER/STAFF active cùng spa); nếu thiếu giữ tương thích sellerId hoặc user phiên. sellerId truyền kèm phải khớp phần tử đầu. Snapshot Invoice.saleParticipants=[{staffId,staffName}], giữ sellerId/sellerName đầu danh sách cho tương thích; không có action sửa nhóm sau bán, không backfill nhóm hóa đơn cũ.
Gói một người giữ saleCommissionVersion=1/SaleCommission. Nhiều người dùng version=2 và SharedSaleCommission bổ sung: spaId,staffId,staffName,invoiceId,serviceId,serviceName,customerId,category=PACKAGE_SALE,sharedSale=true,sourceType/sourceId,shareCount,amount,earnedAt,payrollId. Unique (spaId,sourceType,sourceId,staffId), index (spaId,staffId,earnedAt desc). Không đổi/xóa unique index ledger cũ. Khởi tạo bổ sung bằng npm run db:commission-shares (hoặc db:setup với cấu hình seed cũ); không chạy vào DB vận hành trong phiên sửa code.
Quỹ cộng dồn = floor((paid-refunded)/20). Phân số nguyên đồng: chia thương và dư theo staffId chuẩn hóa tăng dần (không phụ thuộc thứ tự chọn); mỗi người ghi chênh lệch quyền hưởng cộng dồn trước/sau sự kiện. Vì vậy thu nhiều đợt/đảo/hoàn có tổng và phần từng người đúng như thu một lần, lệch tối đa 1đ ở quyền hưởng cộng dồn. Không đổi người hưởng khi họ đổi tên/ngừng hoạt động sau bán.
Payment/Allocation/refund/reversal giữ transaction tuần tự, Control guard, idempotency, audit; ledger share ghi cùng transaction và snapshot invoice tổng accrued. Không tăng 5% theo số người, quà 0đ/công nợ chưa thu không phát sinh. Khoản điều chỉnh âm vào phần chưa chốt, không sửa bảng đã duyệt/chi.
Đọc hoa hồng/PDF/báo cáo union cả hai ledger với cùng scope người dùng/spa/tháng; STAFF chỉ xem phần của mình. Payroll thêm sharedSaleCommissionIds; tổng bán gói gồm cũ và chia, duyệt khóa IDs cả hai ledger, không đưa khoản của OWNER vào lương STAFF. Giao diện hiển thị số người chia và phần tiền của từng người, giữ thông tin khách. Preview lúc bán chỉ là dự kiến khi thu đủ.


## Sửa rollback nhóm tư vấn — 23/10/2026
PROPOSED kỹ thuật: saleParticipants dùng child Schema tường minh với _id=false, versionKey=false, strict=throw như schema cha. Tránh Mongoose track __v mặc định trên subdocument khi khôi phục transaction, làm StrictModeError che lỗi gốc. Giữ nguyên test lỗi giả lập Treatment.create và kiểm tra rollback Invoice/Audit/Idempotency; không nới strict hay thay dữ liệu nghiệp vụ. Không đổi field/index hoặc cần migration dữ liệu.


## Một bảng tổng hợp lương và công/nghỉ — 23/10/2026
Theo yêu cầu mới nhất: trang Lương chỉ có một bảng chung theo nhân viên/tháng, đủ lương cơ bản, công/nghỉ, lương tính, hai loại hoa hồng, thưởng/phụ cấp, phạt/khấu trừ, tạm ứng, tổng thực nhận, trạng thái và thao tác. Bỏ các khối cài lương/công/nghỉ độc lập trên trang chính; Công/nghỉ mở hộp quản lý riêng cho người được chọn, Cài đặt và Tính lương nằm trên dòng. Phạt vẫn là khoản deductions nhập tay có lý do, không tự đặt mức phạt.
PROPOSED kỹ thuật: GET payroll view=salary phân trang theo STAFF trong phạm vi, trả một dòng mỗi nhân viên (kể cả chưa có Payroll); chưa lập dùng status=NOT_CREATED, _id uncreated-ID chỉ phục vụ hiển thị, không ghi Payroll giả. Tổng thực nhận/lương theo công/thưởng/phạt chưa tính hiển thị Chưa tính hoặc dấu gạch, không giả thành 0. Preview hoa hồng lấy toàn bộ khoản chưa chốt đến hết tháng giống savePayroll, gồm tồn kỳ trước. Các tổng salarySummary vẫn chỉ cộng bảng lương đã lưu. Mọi tham chiếu cùng spa/quyền như trước.
Rows thêm currentWorkdays/currentLeaveStats cho công/nghỉ thực tế, tách khỏi snapshot đã tính lương; không thay đổi snapshot APPROVED/PAID khi nguồn công/nghỉ/hoa hồng thay đổi. Bấm Tính lương vẫn dùng transaction/idempotency/audit savePayroll và kiểm tra dữ liệu công theo chính sách. Không tự duyệt/ghi chi. Không đổi schema/index.


## Hiển thị thưởng và phạt trong bảng lương - 23/10/2026
CONFIRMED theo yêu cầu mới nhất: bỏ ba ô Lương nháp/Chờ chi/Đã chi trên trang Lương. Cột Thưởng tự hiển thị tổng hoa hồng dịch vụ + hoa hồng bán gói + thưởng/phụ cấp thêm; hai cột hoa hồng chỉ giải thích thành phần đã nằm trong thưởng, không cộng hai lần vào thực nhận. Chưa lập lương vẫn hiện hoa hồng tạm tính. Phạt/khấu trừ tự hiển thị deductions đã lưu trong bảng lương; chủ spa nhập khoản và lý do khi tính/cập nhật nháp. Không tự suy mức phạt từ nghỉ hoặc đi muộn, không thay snapshot đã duyệt/chi, schema, API hay công thức tài chính.


## Sửa hóa đơn chưa giao dịch - 23/10/2026
CONFIRMED: chỉ OWNER sửa hóa đơn SERVICE/PACKAGE chưa thu tiền, chưa áp cọc, chưa dùng gói hoặc phát sinh hoa hồng. updateInvoice kiểm tra quyền active từ DB, cùng spa, mọi lịch sử thanh toán/phân bổ kể cả đã đảo; kiểm tra cả gói quà, lịch hẹn liên kết và ngày lập chưa chốt. Không hỗ trợ sửa PRODUCT/SESSION/GIFT hay hóa đơn đã thực hiện.
API POST operations action updateInvoice: id, expectedUpdatedAt (ISO), description, total (>0), dueDate?, reason bắt buộc; PACKAGE thêm packageName, packageType và totalSessions hoặc durationMonths+startsOn. Giao diện sửa thông số theo loại gói hiện tại. Giữ khách/dịch vụ/người hưởng và quà tặng; thay tên/quyền lợi gói chính cập nhật Treatment cùng transaction, bỏ templateId vì quyền lợi đã tùy chỉnh. Không thay danh mục. Không thay schema/index. Control guard, idempotency, audit trước/sau hóa đơn và liệu trình; dữ liệu cũ trả 409. Không ghi thu chi.


## Khởi tạo chủ spa bằng số điện thoại — 23/10/2026
CONFIRMED theo yêu cầu người dùng: tài khoản chủ spa mới đăng nhập bằng số điện thoại và mật khẩu; cấu hình bằng SEED_OWNER_PHONE và SEED_OWNER_PASSWORD trong .env.local rồi chạy npm run db:setup.
PROPOSED kỹ thuật: dùng chuẩn hóa/validation số điện thoại hiện có, mật khẩu 12–128 ký tự và scrypt có salt. SEED_OWNER_EMAIL tùy chọn, giữ tương thích seed email cũ. Setup không cập nhật tài khoản có sẵn, không reset mật khẩu, không gắn thêm danh tính. Danh tính phải cùng khớp một OWNER active; trùng nhiều tài khoản/sai vai trò/ngừng hoạt động thì dừng. Không khớp danh tính nhưng database đã có User cũng dừng, tránh tạo thêm spa ngoài ý muốn. Tạo Spa/Control/User mới trong transaction tuần tự; chạy lại giữ nguyên tài khoản. Không thay schema/index, quyền API, session hoặc dữ liệu production. POST /api/auth/login đã nhận số điện thoại/email, không thay payload.


## Nhập danh mục thật và lịch chỉ ghi giờ đến — 24/10/2026
CONFIRMED: người dùng yêu cầu nhập danh mục Excel và chọn “Chỉ ghi giờ đến”. Không bắt thời lượng dịch vụ; lịch mới/dời lịch chỉ có startAt trong 09:00–22:00 giờ Việt Nam, không suy giờ kết thúc hay chặn nhân viên theo khoảng thời gian. Spa tự cân đối ca; cho phép nhiều lượt đến cùng giờ. Thay yêu cầu trước về chống chồng lịch/kín lịch bằng thời lượng. Giữ idempotency, quyền cùng spa, transaction, audit và lịch hoãn tạo bản mới. duration/endAt cũ giữ để tra lịch sử; dời lịch CONFIRMED bỏ endAt sau khi audit before, lịch POSTPONED cũ không đổi.
CONFIRMED: dịch vụ có hoa hồng cố định mỗi lần; triệt lông trong bảng có cả giá lẻ và gói TIME 36 tháng không giới hạn lượt, bắt đầu ngày mua (kể cả gói tặng cùng loại). Backend sellPackage dùng ngày Việt Nam tại giao dịch khi service.category=TRIỆT LÔNG và template TIME/36; không lấy startsOn do client gửi cho nhóm này. Gói khác giữ ngày thỏa thuận. Không backfill gói cũ.
PROPOSED kỹ thuật: đặt online tạm giao OWNER active đầu tiên, fallback nhân viên đầu tiên theo _id để spa sắp xếp lại; không coi đó là nhân viên đang rảnh. Timeline ô một mốc cho lịch mới, không biểu thị thời lượng; phản hồi đặt online không trả duration. Service create/update không bắt duration; trường legacy nếu gửi vẫn kiểm tra 5–480. Không đổi schema/index.
PROPOSED kỹ thuật: npm run db:import-catalog đọc XLSX trên Windows, tối đa 10 MB/1000 dòng, sheet đầu, không công thức; mặc định chỉ xem trước, không kết nối DB. --write yêu cầu --database khớp URI, chủ active xác thực lại bằng mật khẩu từ env (công cụ vận hành cục bộ, không phải endpoint công khai; không nhận spaId từ file). Không tạo session web mới; scope lấy từ User trong transaction. Một transaction cho toàn file, Control guard tuần tự, audit từng dòng và Idempotency catalog-v1 theo tên/nhóm chuẩn hóa. Chạy lại cùng nội dung bỏ qua; khác nội dung/trùng danh mục đang có thì dừng, không ghi đè. Không tạo hóa đơn/thu chi/công nợ hay khoản hoa hồng phát sinh.
Giá theo khoảng: thêm cột Giá mặc định (VNĐ), hoặc người chạy chủ động chọn --use-min-price. Đây là giá mặc định kỹ thuật, không chốt giá khách; khoảng gốc/ghi chú lưu trong Audit.details.source, chưa có field khoảng giá trong Service/UI. Triệt lông tạo Service giá lẻ từ cột Giá lẻ (VNĐ) hoặc ghi chú “Giá lẻ: ... đ/lần”, và PackageTemplate TIME/36 giá gói từ cột Giá từ/Giá đến. Hoa hồng 0 được giữ. Không nhập thời lượng giả. CLI không xóa/reset dữ liệu. Hướng dẫn: IMPORT_CATALOG.md.


## Chặn liên kết khách chưa xác minh — 24/10/2026
CONFIRMED: yêu cầu sửa lỗ hổng không cho nhận hồ sơ khách khác bằng tên/số điện thoại tự khai. PROPOSED kỹ thuật đang áp dụng: tạm đóng tự đăng ký (POST /api/auth/register trả 403 trước khi đọc body/kết nối DB/tạo session); /register hiển thị thông báo thay form. /customer chỉ hiển thị thông báo cho CUSTOMER, không truy vấn hoặc trả lịch sử kể cả có customerId cũ; OWNER/STAFF chuyển /workspace, chưa đăng nhập chuyển /login. Đây là biện pháp containment thay thế tạm thời dashboard CUSTOMER trong BR-CUSTOMER-001, không phải triển khai OTP. Không tự liên kết bằng tên/điện thoại, không tin các liên kết cũ là đã xác minh. Không xóa/sửa User, Customer, Session hoặc dữ liệu tài chính hiện tại; không đổi schema/index. Chủ spa vẫn nhập khách qua workspace. Muốn mở lại phải triển khai và kiểm thử quy trình xác minh/liên kết được duyệt, rà soát tài khoản cũ và các đường truy cập. Không rollback về bản có lỗ hổng; nếu rollback ứng dụng khác phải giữ bản vá này. Bản vá chỉ có hiệu lực trên web production sau khi được deploy.

Bản vá cũng từ chối đặt lịch bằng phiên CUSTOMER (403 trước khi mở transaction), tránh tiếp tục dùng customerId cũ chưa xác minh. Đặt lịch khách vãng lai và quản lý nội bộ giữ luồng hiện tại; không coi số điện thoại khách vãng lai là bằng chứng sở hữu hồ sơ.


## BR-CARD-001 — Thẻ tiền mặt khách hàng — 24/10/2026
CONFIRMED theo yêu cầu người dùng: khách mua riêng thẻ (ví dụ 800.000đ), phải thực trả đủ mới phát hành/dùng; dùng cho dịch vụ lẻ (ví dụ 400.000đ còn 400.000đ), không dùng mua gói hoặc sản phẩm. Thiếu số dư được thu thêm tiền mặt/chuyển khoản. Cả thẻ mua và thẻ tặng không hết hạn, không hoàn hoặc đổi tiền mặt. Khi bán gói có thể tặng thẻ với mệnh giá nhập riêng (ví dụ gói 3.000.000đ tặng thẻ 800.000đ); thẻ tặng không làm tăng tiền thực thu. Không đồng nhất thẻ với tiền cọc.
PROPOSED kỹ thuật: OWNER/STAFF có cashier được bán thẻ và phát hành quà cùng sellPackage; nhập đợt khuyến mãi khi tặng. Quà phát hành ngay trong transaction bán gói; chưa chốt quy chế riêng cho gói chưa thu đủ hoặc ngừng/hoàn gói có quà thẻ, nên không tự suy cách thu hồi/đổi giá trị. Bản đầu chặn refundPackage và updateInvoice khi đã phát hành thẻ tặng, để tránh mất đối chiếu; cần spa quyết định workflow xử lý ngoại lệ trước khi hỗ trợ. Bán thẻ chưa sinh hoa hồng bán gói 5%; hoa hồng dịch vụ giữ quy tắc thực hiện hiện hành. Không tự chốt doanh thu kế toán BR-OPEN-006.
PROPOSED kỹ thuật: dùng thẻ theo quyền thu tiền hóa đơn hiện có (OWNER/thu ngân hoặc STAFF phụ trách lịch); cùng spa và cùng khách, chỉ SERVICE hoặc hóa đơn legacy có serviceId và không có liên kết liệu trình. Nhân viên chọn thẻ, số tiền trừ và phần thu thêm, xác nhận trước lưu; không tự trừ chỉ vì mở hóa đơn. Mỗi lần dùng yêu cầu sổ hôm nay đang mở, transaction snapshot/majority với Control guard + Idempotency + Audit. Không âm số dư, không trả vượt công nợ, không dùng thẻ người khác, không ghi CashEntry cho phần trừ thẻ. Quy trình chuyển thẻ, nạp thêm, đảo sử dụng và sửa sai tiền mua thẻ còn OPEN; không triển khai hoàn bằng reverseCash.


## Trang thẻ tiền mặt tham khảo EasySalon — 24/10/2026
CONFIRMED: người dùng yêu cầu tham khảo https://my.easysalon.vn/cashcard để tổ chức giao diện thẻ. Đã quan sát trang danh sách rỗng, tìm theo tên/SĐT, cột mã/trạng thái/khách/số dư/hạn/thời gian và hộp Tạo mới. Chỉ mở/xem rồi hủy form, không tạo thẻ hay sửa dữ liệu ở hệ thống tham khảo. Yêu cầu mới thay thiết kế trước chỉ đặt thẻ trong hồ sơ khách bằng mục riêng Tài chính → Thẻ tiền mặt (/workspace/cash_cards). Giữ cả lối vào hồ sơ khách và thanh toán từ hóa đơn dịch vụ lẻ.
PROPOSED kỹ thuật: OWNER/thu ngân được mở danh sách toàn spa và tạo thẻ trả đủ qua action sellCashCard hiện có. STAFF thường không xem danh sách toàn spa, giữ quyền dùng thẻ theo hóa đơn được giao. Bảng gồm mã tự sinh từ ID (TM-ID), trạng thái theo số dư, tên/SĐT khách, mệnh giá, số tiền hiện tại, nguồn mua/tặng, Không thời hạn và ngày tạo theo giờ Việt Nam; tìm theo mã hoặc tên/SĐT, lọc nguồn/số dư, phân trang 10 dòng ở backend, chi tiết thẻ chỉ hiện lịch sử đúng cardId. Bộ lọc/trang lưu trên URL cardSearch/cardStatus/cardOrigin/cardPage. Mobile cuộn trong bảng, không tràn toàn trang.
Không suy chính sách mới từ EasySalon: không tự thêm hết hạn, bảo lưu, đồng sở hữu, nạp thêm, hoàn/đổi tiền; không tạo thẻ 0đ ngoài luồng quà bán gói. API GET /api/cash-cards thêm view=list&search=&status=AVAILABLE|EXHAUSTED&origin=PURCHASE|GIFT&page=1; bắt OWNER/STAFF cashier ở backend, spaId lấy từ phiên, lookup khách cùng spa chỉ trong trang kết quả, regex tìm kiếm được escape. GET hiện tại thêm cardId? để giới hạn thẻ và ledger cùng khách/spa; không thay quyền STAFF. Không thay schema/index/transaction hay dữ liệu đang dùng. Rollback UI/API list không xóa thẻ hoặc số dư và phải giữ các guard tài chính hiện có.


## Nhóm dịch vụ và chọn dịch vụ cho gói — 24/10/2026
CONFIRMED theo yêu cầu người dùng: form thêm/sửa dịch vụ chọn nhóm có sẵn, có tạo nhóm riêng; form tạo gói mẫu phải chọn dịch vụ đã khai báo. Form hóa đơn/bán gói có lọc nhóm, gói hiển thị tên dịch vụ đi kèm. PROPOSED kỹ thuật: ServiceGroup {spaId,name,nameKey,actorId,timestamps}, unique (spaId,nameKey); nameKey chuẩn hóa NFC/khoảng trắng/chữ thường, giữ dấu tiếng Việt. OWNER tạo nhóm qua operations action serviceGroup {name}, xác thực lại active/role DB, scope từ phiên, Control guard/transaction/idempotency/audit; kiểm tra trùng cả registry và category legacy. Không tự thêm quyền cho MANAGER/STAFF. Chưa có sửa/xóa nhóm.
Service.category vẫn là chuỗi, không đổi schema dịch vụ hoặc chuyển dữ liệu cũ. Danh sách chọn nhóm hợp nhất ServiceGroup.name và Service.category cũ cùng spa; nhóm chưa có dịch vụ vẫn được lưu. Nhập nhóm mới trong form dịch vụ lưu category khi lưu dịch vụ; lần sau có thể chọn lại từ category này. Không tự sao chép danh mục spacare_live sang spacare_dev. Form Thêm gói mẫu dùng select nhóm option theo dịch vụ active; nếu danh mục dev trống hiển thị hướng dẫn thêm dịch vụ trước và chặn lưu form rỗng. Sửa gói cũ vẫn hiển thị dịch vụ ngừng đã gắn, backend giữ kiểm tra active hiện có.
GET workspace thêm serviceGroups [{_id,name}] cho OWNER tại services/package_catalog; truy vấn cùng spa. Bổ sung script db:service-groups chỉ tạo collection/index mới trong spacare_dev/spacare_test, từ chối production/Vercel production; không chạy trong phiên sửa code. Production cần duyệt bước tạo index riêng, không chạy db:setup để cập nhật tính năng. Rollback không xóa category/nhóm/dịch vụ; không cần backfill.


## Áp thẻ ngay khi tạo hóa đơn — 24/10/2026
CONFIRMED theo yêu cầu người dùng: khi tạo hóa đơn dịch vụ lẻ có thể chọn thẻ tiền mặt hiện có của đúng khách và áp dụng ngay. Giữ giới hạn chỉ dịch vụ lẻ, không áp cho mua gói/sản phẩm/buổi liệu trình. Chọn thẻ là tùy chọn, không tự trừ chỉ vì khách có thẻ.
PROPOSED kỹ thuật: invoice nhận cashCard? {cardId,amount,additionalAmount?,method?,receivedConfirmation?}; tạo Invoice và gọi cùng logic redeemCashCard tuần tự trong một transaction với Control guard, idempotency và audit hiện có. Số dư/khách/spa/công nợ/quyền/sổ ngày được kiểm tra lại ở backend; lỗi bất kỳ rollback cả hóa đơn, số dư, ledger và phần thu thêm. Phần thẻ chỉ tăng paid/cardPaid, không tạo dòng tiền; chỉ phần thu thêm tạo Payment/CashEntry và phải xác nhận thực nhận. UI Thu ngân và form Tạo hóa đơn dùng danh sách thẻ phân trang của khách, không mặc định chọn, hiện số dư/công nợ sau thanh toán. Đổi khách/dịch vụ/giá hoặc dùng liệu trình bỏ lựa chọn cũ. Không đổi schema/index, không migration hay sửa dữ liệu cũ/production. Rollback giao diện không xóa ledger, phải giữ backend hiểu paid/cardPaid và guard CARD_SALE.


## Nhập số dư lịch sử — 24/10/2026
CONFIRMED: người dùng cung cấp bảng khách, xác nhận thêm 0 đầu SĐT, tiền ghi thiếu 000 được hiểu theo nghìn đồng, các dòng trống thuộc khách ngay phía trên; Gđ là Gội đầu, Cơ bản là Mặt cơ bản, dương sinh là dưỡng sinh. Số buổi là còn lại; các liệu trình đã trả đủ. 23 khách, 29 liệu trình/107 buổi, 4 thẻ còn 12.950.000đ, riêng nợ mỹ phẩm 7.000.000đ. Dữ liệu cá nhân nguồn chỉ lưu imports/ bị Git bỏ qua. Người dùng yêu cầu hoàn thiện công cụ rồi nhập live; chưa ghi production trong phiên.
PROPOSED kỹ thuật: CLI import-opening-balances mặc định preview ngoại tuyến. --check chỉ đọc DB với OWNER active xác thực lại; so sánh cùng spa, khớp tên dịch vụ NFC/khoảng trắng/chữ thường còn dấu hoặc mapping ID được duyệt. Không tự tạo dịch vụ thiếu, không gộp hồ sơ khác tên cùng SĐT, không cộng đè quyền lợi/thẻ/công nợ có sẵn. --write cần database khớp URI và dữ liệu nguồn, mã đợt ổn định, --approve hash báo cáo đối chiếu và --app-ready xác nhận code tương thích đã deploy; Control guard/transaction snapshot+majority tuần tự, batch Idempotency unique, audit ID các bản mới. Kiểm tra collection/index trước nhập, không tự setup/index vào production. Chỉ cho spacare_live/dev/test, không đổi URI.
Schema bổ sung không backfill/index mới: Invoice.openingBalance/openingDate; Treatment.openingBalance/openingRemaining; CashCard.origin thêm OPENING, openingDate/sourceLabel. Gói nguồn tạo chứng từ liên kết PACKAGE tổng=paid=0/status PAID với nhãn đã trả đủ trước chuyển đổi, không coi 0 là giá mua gốc hay quà tặng. Treatment chỉ remaining/openingRemaining, không bịa totalSessions, startsOn giữ ngày nguồn, chưa có expiresOn; báo cáo duyệt cảnh báo gói được dùng theo số buổi, chưa xác định hạn gốc. Số buổi mới đánh từ 1 kể từ chuyển đổi bằng usedSessions; không tái tạo buổi/chữ ký/hoa hồng cũ. Thẻ OPENING amount=balance=số dư chuyển, không phải mệnh giá gốc hoặc khoản thu mới; không tự tách phần mua/quà. Nợ cũ chứng từ PRODUCT không productId, không xuất kho, total=số còn nợ/paid=0; thu sau bằng payment hiện hành và không có hoa hồng bán gói. Không tạo CashEntry/Payment/Commission/SaleCommission lúc chuyển số dư; buổi thực hiện sau chuyển đổi vẫn hưởng theo quy tắc hiện hành.
UI/PDF ghi rõ chứng từ chuyển số dư, tổng gốc chưa có, 0 chỉ nghĩa không thu thêm; không hiển thị tiến độ dựa trên tổng buổi chưa biết. updateInvoice/refundPackage chặn chứng từ chuyển số dư. API operations không mở action import công khai; CLI xác thực OWNER từ DB. Rollback trước commit tự động toàn đợt; sau commit dùng báo cáo IDs/audit đối soát và kế hoạch sửa được chủ duyệt, không xóa/reset/restore tự động. Không quay về code không hiểu openingBalance/OPENING sau có dữ liệu; giữ patch tương thích hoặc khóa ghi. Backup và kiểm tra deploy trước ghi thật.


## Tên viết tắt khi chuyển sổ liệu trình gội — 24/10/2026
CONFIRMED theo yêu cầu mới nhất: GD/Gđ là Gội đầu cấp collagen (thay cách hiểu Gội đầu chung trước đó); GDDS là Gội đầu dưỡng sinh 1; CVG là Cổ vai gáy; MASK là thêm mặt nạ. Không tự suy giá, hoa hồng hoặc coi mặt nạ thêm kèm là một liệu trình độc lập. Ánh xạ dữ liệu nhập phải đối chiếu đúng ID dịch vụ trước ghi; không đổi tên danh mục hay quyền lợi cũ trên live.

Xác nhận mới nhất 24/10/2026: CSD và ghi chú +1 buổi CSD đều chỉ dịch vụ Chăm sóc da cơ bản (thay tên Chăm sóc da chung trước đó). Không tự cộng buổi khi chưa đọc đủ từng dòng nguồn; không tính buổi thêm này thành GD/GDDS.


## Gộp bảng mặt và gội — xác nhận 24/10/2026
CONFIRMED: Yến Thương giữ 1 buổi Mặt cơ bản và 11 buổi Gội đầu dưỡng sinh 1; dòng GD 11 trong bảng gội là cùng quyền lợi, không cộng lần hai. Ng T Lệ Quyên còn 1 buổi Gội đầu cấp collagen và được tặng 1 buổi Laser Carbon. Khách thiếu SĐT giữ trống, không tự tạo số giả hoặc nhận SĐT khách phía trước.
PROPOSED kỹ thuật: openingInput.phone cho phép thiếu/null/chuỗi rỗng và chuẩn hóa thành undefined; duplicate detection chỉ kiểm số có thật. Khách thiếu SĐT không tự gộp với bất kỳ hồ sơ thiếu số khác, cùng tên có sẵn hoặc trùng tên trong nguồn phải đối chiếu riêng; tạo Customer không có field phone. Mã batch vẫn bảo vệ retry. Treatment input thêm gift/benefitNote tùy chọn, giữ quyền lợi mặt nạ thêm kèm trong tên liệu trình/chứng từ và audit, không cộng thành buổi gội hay tự đặt giá. Gói GD+CVG giữ nhãn kết hợp và phải ánh xạ với danh mục thực tế trước ghi. Gộp ngoại tuyến ra imports/opening-combined.review.json: 84 khách, 93 dòng quyền lợi/319 buổi, 6 thẻ số dư 14.310.000đ, riêng nợ mỹ phẩm 7.000.000đ; 3 khách chưa có số. Loại 3 dòng quyền lợi lặp và 1 thẻ lặp; lưu provenance hai nguồn trong file review bị Git bỏ qua. Chưa đối chiếu/ghi live.

Xác nhận đã cung cấp ngày 24/10/2026 (được người dùng nhắc lại): Meso nám → Tranacix, Meso phục hồi → Exocode; bảng ghép ngang Mặt cơ bản/CSD cơ bản → Chăm sóc da thư giãn, Nặn mụn cơ bản → Chăm sóc da mụn cơ bản, GD cổ vai gáy/GD collagen + CVG → Gội Massage CVG 1, Laser Carbon → Lazer cacbon đã được xác nhận. Chỉ chuẩn hóa nguồn nhập, không sửa danh mục hoặc quyền lợi có sẵn trong database.


## KTV thực hiện lịch hẹn có thể để trống (2026-10-25)
ĐÃ XÁC NHẬN theo yêu cầu người dùng: khi đặt lịch có thể để trống `staffId` (chưa phân công); nếu có chọn thì phải là OWNER/STAFF đang hoạt động trong spa của phiên đăng nhập. `Appointment.staffId` là tùy chọn. `CompleteAppointment` và `completeTreatmentAppointment` nhận `staffId` tùy chọn để phân công lịch chưa có KTV trước khi ghi nhận thực hiện, hoa hồng hoặc sử dụng liệu trình có xác nhận; mọi bước nằm trong giao dịch hiện có cùng idempotency và audit. Lịch đã phân công giữ nguyên KTV. ĐỀ XUẤT kỹ thuật: lịch chưa phân công vẫn hiển thị và quản lý được theo phạm vi quyền hiện có của chủ spa/thu ngân; phạm vi của nhân viên thường không đổi. Khi đổi lịch vẫn cần có KTV.


## Hóa đơn Thu ngân gồm nhiều dịch vụ (2026-10-25)
ĐÃ XÁC NHẬN theo yêu cầu người dùng: Thu ngân có thể chọn nhiều dịch vụ lẻ trên cùng một hóa đơn.
`serviceInvoice` (chỉ OWNER/thu ngân): nhận `customerId`, `staffId`, `items [{serviceId,total?}]`, `dueDate?`, `cashCard?`. Backend xác minh tài khoản hiện tại và từng tham chiếu thuộc spa đã xác thực; từ chối dịch vụ/KTV ngừng hoạt động, dịch vụ trùng, danh sách rỗng, quá 30 dòng, giá không dương hoặc tổng tiền vượt giới hạn. Giá mặc định lấy từ dịch vụ hiện tại. Thao tác này không gộp gói, sản phẩm hoặc lượt liệu trình.
`Invoice.serviceItems` lưu snapshot bất biến của `serviceId/name/total/fixed-commission`. Backend tính tổng hóa đơn và hoa hồng. Hóa đơn nhiều dịch vụ không có `serviceId` ở cấp hóa đơn; hóa đơn một dòng vẫn giữ trường này để tương thích. Cả hai có `kind=SERVICE`. Hóa đơn cũ vẫn đọc được mà không cần migration.
ĐỀ XUẤT kỹ thuật: một KTV được chọn thực hiện toàn bộ dịch vụ đã chọn. Mỗi hóa đơn có một bản ghi Commission chứa tổng hoa hồng cố định và tên các dịch vụ (serviceId tùy chọn khi gộp); số tiền từng dòng vẫn lưu trong `Invoice.serviceItems`. Khi Thu ngân lập hóa đơn, hệ thống ghi ngay `performedBy/performedAt` theo luồng dịch vụ đã hoàn thành. Không tạo hoa hồng bán gói.
Giao dịch hiện có ghi đồng thời hóa đơn, hoa hồng, khoản trừ thẻ tiền mặt/khoản thu thêm (nếu có), audit và idempotency. Các thao tác ghi trong giao dịch vẫn chạy tuần tự. Thẻ tiền mặt có thể thanh toán các dòng dịch vụ lẻ; các giới hạn hiện có với gói/sản phẩm/lượt liệu trình vẫn giữ nguyên. Thanh toán và cọc thông thường áp dụng lên số dư tổng của hóa đơn. Chi tiết và PDF hiển thị riêng từng dịch vụ/số tiền. Hạn chế sửa hóa đơn đã hoàn thành không đổi.


## Nơi sản xuất và ngày tháng của sản phẩm (2026-10-25)
Yêu cầu người dùng: form tạo/sửa sản phẩm có thêm nơi sản xuất, ngày sản xuất và ngày hết hạn (`origin`, `manufacturedOn`, `expiresOn`). Các trường này không bắt buộc với dữ liệu cũ hoặc chưa rõ thông tin. Nơi sản xuất được cắt khoảng trắng, tối đa 200 ký tự; ngày phải đúng lịch theo định dạng YYYY-MM-DD; nếu có cả hai ngày thì hạn dùng không thể trước ngày sản xuất (kiểm tra kỹ thuật). Schema Product, thao tác `product/updateProduct` và danh sách sản phẩm cung cấp các trường này theo quyền sửa hiện tại của OWNER và phạm vi spa. Để trống trên form sẽ xóa metadata. Ngày hiện mô tả sản phẩm trong danh mục, không phải từng lô tồn kho. Không tự điều chỉnh tồn, chặn bán hoặc gửi cảnh báo theo hạn.


## Đặt lịch công khai nhiều dịch vụ và chọn giờ đến theo phút (2026-10-25)
ĐÃ XÁC NHẬN theo yêu cầu người dùng: khách có thể đặt nhiều dịch vụ và chọn giờ đến theo giờ/phút thay vì các mốc cách nhau 30 phút. Form dùng ô chọn dịch vụ, hiển thị tổng tạm tính và trường giờ nhập theo bước 60 giây. Giờ mở cửa vẫn là 09:00–22:00 giờ Việt Nam; yêu cầu giờ đã qua hoặc ngoài giờ bị từ chối. Giờ khách đến không đặt trước thời lượng và không thể hiện sức chứa KTV.
`POST /api/booking` nhận `serviceIds` (1–30 ID dịch vụ không trùng) hoặc `serviceId` kiểu cũ, không nhận đồng thời cả hai. Dịch vụ đầu tiên xác định spa; mọi dịch vụ tiếp theo phải đang hoạt động và thuộc cùng spa đó. Không tin `spaId/staffId/price` do trình duyệt gửi lên. Tạo một Appointment với snapshot `requestedServices [{serviceId,name}]` và trường `serviceId` chính kiểu cũ. Một thông báo cho chủ spa chứa tất cả tên dịch vụ được yêu cầu. Các thao tác ghi và idempotency vẫn nằm trong giao dịch hiện tại.
Danh sách nội bộ, dòng thời gian và lịch sử khách hiển thị đủ tên dịch vụ được yêu cầu. Lịch thay thế do hoãn sao chép `requestedServices`. Khi hoàn thành lượt nhiều dịch vụ, tạo một hóa đơn SERVICE với `serviceItems`, giá trong danh mục hiện tại và tổng hoa hồng cố định; một KTV và một khoản hoa hồng áp dụng cho lượt đó như giỏ gộp tại Thu ngân. Form hoàn thành nhiều dịch vụ không cho nhập giá riêng cho một dịch vụ hoặc liên kết hóa đơn không liên quan. Luồng hoàn thành một dịch vụ kiểu cũ không đổi. Khi khách chỉ mới đặt lịch thì chưa tạo hóa đơn.


## Mở rộng hệ thống thông báo (2026-10-25)
ĐÃ XÁC NHẬN theo yêu cầu mới nhất của người dùng, thay thế quy tắc cũ chỉ thông báo cho chủ spa khi có lịch:
- Thông báo đẩy dùng tiêu đề/nội dung đã lưu (khách, điện thoại, dịch vụ đã chọn và giờ đến đối với lịch trực tuyến), có giới hạn phần xem trước và liên kết đến chi tiết.
- Lịch trực tuyến mới thông báo cho mọi OWNER/STAFF đang hoạt động trong cùng spa. STAFF được đọc lịch công khai có `bookingSource=PUBLIC_WEB` ngoài lịch của mình. Điều này không cấp quyền hoàn thành, đổi lịch, hủy, lập hóa đơn hoặc thao tác tài chính trên công việc của nhân viên khác. Lịch công khai thay thế sau khi đổi lịch vẫn giữ `bookingSource`.
- Hóa đơn mới tạo từ thao tác vận hành chỉ thông báo cho chủ spa đang hoạt động. Thông báo có khách hàng, mô tả/tổng hóa đơn, người tạo và liên kết hóa đơn. Việc xếp hàng thông báo nằm cùng giao dịch với hóa đơn/hoa hồng/thanh toán/audit/idempotency. Nhập số dư ban đầu không tạo thông báo bán hàng mới. Thử lại không tạo trùng sự kiện đã ghi.
- Lời nhắc chốt sổ gửi cho chủ spa lúc 22:00 giờ Việt Nam nếu bản ghi Day của ngày đó chưa có hoặc chưa CLOSED. Hệ thống không tự mở/chốt sổ. Lời nhắc được chống trùng theo spa/chủ/ngày bằng chốt giao dịch Control dùng chung. Kiểm tra mới nhất phát hiện ngày đã chốt sẽ chặn lời nhắc chưa gửi; `closeDay` đánh dấu lời nhắc đang chờ là đã đọc/đã gửi ngay trong giao dịch chốt sổ.
ĐỀ XUẤT lưu trữ kỹ thuật: Notification giữ thông báo lịch kiểu cũ và các index hiện tại; ActivityNotification là hàng đợi gửi chung riêng cho `INVOICE_CREATED` và `DAY_CLOSE`, gồm `userId`, `eventKey`, `kind`, `invoiceId/day` tùy chọn, `title/body/url`, `readAt`, `pushState`, `nextAttemptAt` và `attempts`. Index duy nhất `(spaId,userId,eventKey)`, index hộp thư `(spaId,userId,createdAt)`, index gửi `(pushState,nextAttemptAt)`. Lệnh bổ sung `npm run push:db` tạo collection/index mới; không xóa lịch sử hoặc thay index cũ.
`GET/POST /api/notifications` xác thực OWNER/STAFF đang hoạt động và giới hạn mọi thao tác đọc/ghi hộp thư/thiết bị theo spa/người dùng hiện tại. STAFF chỉ đọc thông báo lịch; hộp thư chủ spa gộp thông báo lịch, tài chính và lời nhắc. Thiết bị vẫn cần được người dùng cấp quyền trình duyệt rõ ràng. Đăng ký không hợp lệ/hết hạn sẽ bị xóa; lỗi push tạm thời giữ hàng đợi lease/backoff để thử lại. Gửi nền dùng `after()` sau khi thao tác vận hành đã ghi xong.
`GET /api/notifications/daily-close` được bảo vệ bằng xác thực Bearer `CRON_SECRET` so sánh thời gian hằng, dùng `no-store`, xếp hàng lời nhắc còn thiếu và gửi các push đang chờ. `vercel.json` đặt lịch `0 15 * * *` (UTC), tương ứng 22:00 giờ Việt Nam. Cần cấu hình `CRON_SECRET` trong môi trường production của Vercel và triển khai production mới. Vercel Hobby không bảo đảm đúng phút: tác vụ có thể được gọi trong khoảng 22:00–22:59; muốn chạy đúng phút cần gói/bộ lập lịch phù hợp. Bộ lập lịch ngoài có thể gọi cùng endpoint đã xác thực này. Tham khảo: https://vercel.com/docs/cron-jobs/usage-and-pricing.


## Lời nhắc trước 10 phút và mã hóa đơn dễ đọc (2026-10-25)
ĐÃ XÁC NHẬN theo yêu cầu người dùng: gửi nhắc lịch trước 10 phút; làm nổi bật dịch vụ, khoản thanh toán, trạng thái và số tiền trên hóa đơn; hiển thị mã hóa đơn dạng HD kèm chữ số.
Lời nhắc lịch: ActivityNotification bổ sung `APPOINTMENT_REMINDER`, `appointmentId` và `appointmentStartAt`. Bộ lập lịch tìm lịch CONFIRMED có `now < startAt <= now+10min`, kiểm tra lại trong giao dịch Control của spa và chống trùng `eventKey` dạng `appointment:<id>:<startAt ISO>` theo từng người nhận. Lịch công khai báo cho mọi chủ spa/nhân viên đang hoạt động; lịch nội bộ chỉ báo cho chủ spa và KTV được phân công. Giờ bắt đầu mới có thể tạo lời nhắc mới; trước khi gửi, hệ thống kiểm tra lại lịch đã hủy/hoãn/hoàn thành/hết hạn hoặc đổi KTV. TTL của lời nhắc tối đa đến giờ khách đến (không quá 600 giây). Nếu khách đặt lịch cách giờ đến dưới 10 phút, gửi ở lần kiểm tra kế tiếp, không tự tạo một khoảng 10 phút giả định.
`GET /api/notifications/dispatch` hiện xếp hàng lời nhắc lịch đến hạn trước khi gửi; endpoint vẫn cần xác thực Bearer `CRON_SECRET`. Gọi endpoint mỗi phút từ bộ lập lịch bên ngoài hoặc cấu hình gói Vercel phù hợp. `vercel.json` mặc định giữ tác vụ chốt sổ hằng ngày tương thích Hobby; không bật cron mỗi phút có thể làm hỏng triển khai Hobby. Việc hộp thư kiểm tra định kỳ và callback đặt lịch/thao tác cũng rà các lịch sắp đến, nhưng không bảo đảm gửi nền khi không có khách nào đang mở. Thay đổi mã nguồn này chưa thiết lập bộ lập lịch bên ngoài. Hộp thư STAFF chỉ gồm thông báo đặt lịch và sự kiện APPOINTMENT_REMINDER; thông báo hóa đơn/chốt sổ chỉ dành cho OWNER, kể cả thao tác read/readAll.
ĐỀ XUẤT quy tắc mã kỹ thuật: `Invoice.code` có tiền tố HD và số thứ tự riêng theo spa, thêm số 0 ở đầu để đủ sáu chữ số; dùng partial unique index `(spaId,code)`. `Control.invoiceSequence` tăng trong giao dịch tạo hóa đơn hiện có, được hoàn tác nếu giao dịch lỗi và không tăng khi phát lại yêu cầu idempotent. MongoDB ObjectId trong URL và tham chiếu không đổi. Metadata hóa đơn cũ được bổ sung bằng `npm run db:invoice-codes`; lệnh tạo index và tuần tự hóa migration theo từng spa dưới khóa Control, giữ mã/số liệu tài chính hiện có và tiếp tục sau số thứ tự lớn nhất đã cấp. Trước khi bổ sung xong, hệ thống hiển thị ObjectId dạng số đầy đủ, xác định ổn định, không cắt ngắn. Các thay đổi mã nguồn này chưa chạy bổ sung dữ liệu trực tiếp. Danh sách, chi tiết, PDF và thông báo hóa đơn mới dùng chung bộ định dạng; có thể tìm theo mã trong danh sách hóa đơn.


## Hủy hóa đơn chưa thanh toán — 25/10/2026
CONFIRMED theo yêu cầu người dùng: OWNER được hủy hóa đơn nhập sai chưa thanh toán để không cộng công nợ; giữ chức năng sửa hóa đơn chưa giao dịch. Không xóa cứng lịch sử.
PROPOSED kỹ thuật: cancelInvoice {id, expectedUpdatedAt, reason} dùng phiên active/cùng spa, quyền OWNER, transaction Control guard, idempotency và audit before/after. Dùng cùng điều kiện an toàn với updateInvoice: chỉ SERVICE/legacy/PACKAGE chưa thực hiện, chưa liên kết lịch/buổi, không phải quà hay chứng từ mở đầu; không có lịch sử Payment/Allocation/CashCardUse/hoa hồng, hoàn tiền hoặc thẻ tặng; gói và quà chưa dùng/chưa có lịch, ngày lập chưa chốt. Sai phiên bản trả 409. Hủy cả họ hóa đơn/quà và liệu trình liên quan trong transaction tuần tự. Invoice.status=CANCELLED, cancelledTotal giữ giá trị trước hủy, total=0/paid=0 để mọi tổng hợp công nợ và giá trị hóa đơn hiện tại không tính khoản đã hủy; cancelledAt/cancelledBy/cancelReason lưu dấu vết. Giá trị trước hủy chỉ để đối chiếu, không phải tiền đã thu/hoàn. Treatment.status bổ sung CANCELLED; không xóa số buổi lịch sử. Không tạo dòng tiền hay hoàn tiền. Mọi thao tác ghi tham chiếu hóa đơn hủy bị backend từ chối. Không migration/index hoặc ghi dữ liệu vận hành trong phiên triển khai. Hóa đơn đã thực hiện/hoa hồng hoặc xuất kho dù chưa thu tiền vẫn cần quy trình xử lý riêng, chưa hỗ trợ hủy trực tiếp.


## Sửa/hủy dịch vụ đã thực hiện nhưng chưa thanh toán — 25/10/2026
CONFIRMED theo yêu cầu mới nhất: chỉ OWNER được sửa/hủy hóa đơn dịch vụ chưa thanh toán kể cả đã ghi nhận thực hiện/hoa hồng; thay hạn chế trước về performedAt/appointmentId đối với dịch vụ lẻ. STAFF kể cả cashier bị từ chối tại backend. Giữ chặn lịch sử tiền/cọc/thẻ, chứng từ mở đầu, buổi liệu trình và hóa đơn gói đã dùng. Không thay quyền các nghiệp vụ khác.
PROPOSED kỹ thuật: updateInvoice sửa nội dung, tổng tiền dương, hạn trả; giữ khách, dịch vụ, người thực hiện và hoa hồng cố định. serviceItems phân bổ tổng giá mới theo tỷ lệ giá snapshot với số nguyên/BigInt, phần lẻ chia theo thứ tự dòng, không dùng giá danh mục hôm nay. Không hỗ trợ đổi danh mục dịch vụ/nhân viên qua form này. cancelInvoice đưa Commission chưa gắn payrollId về 0, giữ bản ghi và snapshot trước hủy trong Audit; nếu hoa hồng đã thuộc bảng lương duyệt/chi thì chặn hủy với lý do rõ ràng, không sửa bảng lương đã khóa. Sửa giá không thay hoa hồng cố định kể cả đã chốt lương. Giữ lịch hẹn/thời điểm thực hiện để đối chiếu; hủy hóa đơn không tự hủy lịch hay tạo lượt phục vụ mới. Không migration/index hoặc ghi dữ liệu vận hành. Mọi cập nhật trong transaction tuần tự, kiểm tra phiên bản và idempotency hiện có.

Bổ sung theo xác nhận tiếp theo: hủy phải loại hoa hồng và số liệu khách tương ứng; sửa tự cập nhật số liệu. updateInvoice nhận items? [{serviceId,total}] (1–30, không trùng, active/cùng spa, tổng khớp total). Form sửa dịch vụ chọn lại dịch vụ và giá từng dòng, backend tự kiểm tra tổng; giữ người thực hiện. Đổi dịch vụ cập nhật tên/snapshot và hoa hồng cố định từ danh mục cho dịch vụ mới, dịch vụ không đổi giữ mức snapshot cũ. Chỉ đổi giá không đổi hoa hồng cố định. Hoa hồng đã chốt lương không được đổi giá trị; trả 409 nếu thay dịch vụ làm đổi hoa hồng. Commission.cancelledAt mới đánh dấu bản ghi hủy, amount=0; danh sách/thống kê hoa hồng và tập lấy vào bảng lương loại cancelledAt, không xóa cứng. Hồ sơ khách giữ lịch sử hóa đơn hủy nhưng không tính số hóa đơn hiệu lực/công nợ; gói hủy không tính gói đang dùng. Lịch sử lịch hẹn vẫn giữ sự kiện khách đã đến, không tự xóa lần đến. Không thêm index/backfill.


## Xóa vĩnh viễn hóa đơn nhập nhầm chưa phát sinh — 25/10/2026
CONFIRMED theo yêu cầu mới nhất: chỉ OWNER được xóa hẳn hóa đơn nhập nhầm đã hủy, chưa thanh toán/áp cọc/thẻ, chưa phát sinh hoa hồng, thực hiện, lượt dùng hoặc liên kết vận hành. Ngoại lệ này thay quy tắc giữ mọi hóa đơn hủy trước đó; không cho xóa lịch sử tài chính hoặc dữ liệu đang được tham chiếu. Hồ sơ khách giữ nguyên.
PROPOSED kỹ thuật: deleteInvoice {id,expectedUpdatedAt,reason,confirmDelete:true}. Backend xác thực active OWNER/cùng spa, trạng thái CANCELLED, phiên bản mới nhất. Chặn openingBalance; paid/cardPaid/refunded/saleCommissionAccrued; performedAt/performedBy; appointmentId/treatmentId/treatmentUseId/giftOfInvoiceId/productId; kind PRODUCT/SESSION/GIFT. Kiểm tra Payment, Allocation, CashCardUse, Commission (kể cả đã hủy/0đ), SaleCommission, SharedSaleCommission, StockMovement, Treatment theo invoiceId/giftOfInvoiceId, hóa đơn quà và CashCard nguồn. Bất kỳ tham chiếu nào đều chặn 409, không cascade. Ngày lập đã chốt phải mở lại. Xóa Invoice và thông báo INVOICE_CREATED tuần tự trong transaction Control snapshot/majority; giữ audit/idempotency và nhật ký cũ, không sao chép thêm hóa đơn. Retry cùng khóa không xóa lại. Không tái dùng mã/giảm sequence. UI OWNER có Xóa vĩnh viễn ở danh sách/chi tiết hóa đơn hủy; bắt lý do và tích xác nhận không thể khôi phục. Không schema/index/migration mới; không xóa dữ liệu vận hành trong phiên triển khai.


## Xem trước đối chiếu chốt sổ — 25/10/2026
CONFIRMED theo yêu cầu người dùng: tiền mặt kỳ vọng hiện khi sổ OPEN; nhập tiền kiểm đếm được xem trước thừa/thiếu trước khi xác nhận chốt. Không tự tạo khoản cân sổ, không thay quyền mở/chốt/mở lại.
PROPOSED kỹ thuật bổ sung theo yêu cầu 02/11/2026: Tổng quan hiển thị thực thu theo phương thức; báo cáo và CSV có tổng thu/chi theo CASH và BANK_TRANSFER bên cạnh tổng theo ngày. Chốt sổ dùng cùng bộ lọc dòng đảo; expected tiền mặt là đầu ngày cộng thu tiền mặt trừ chi tiền mặt, bankNet là chuyển khoản thu trừ chi và không cộng vào tiền mặt.
PROPOSED kỹ thuật cập nhật theo yêu cầu người dùng 02/11/2026: GET workspace section=days bổ sung liveExpected,cashIn,cashOut,liveBankNet cho từng ngày OPEN. Tổng quan, sổ thu chi, báo cáo/biểu đồ/CSV, xem trước và backend chốt sổ dùng cùng điều kiện tổng hợp: loại dòng gốc `reversed=true` và dòng `kind=REVERSAL` có `originalId` liên kết. Không suy luận theo nội dung, số tiền hoặc thời gian. Hai dòng vẫn hiển thị trong sổ/audit nhưng không tính thực thu/chi; `kind=REFUND` vẫn tính là chi thật. CLOSED giữ snapshot đã lưu, không backfill; chốt sau khi mở lại dùng quy tắc mới. OPEN/reopened không hiển thị counted/difference cũ như số mới. Không ghi Day khi xem. Form closeDay xem đầu ngày/thu/chi/kỳ vọng, nhập counted và hiển thị chênh lệch; submit gửi expectedPreview? (số nguyên, tùy chọn tương thích client cũ). Backend tính lại trong transaction và trả 409 nếu khác expectedPreview, trước khi lưu/audit/đánh dấu thông báo; client tải lại, yêu cầu mở lại đối chiếu. Giữ idempotency và audit hiện có. Không schema/index/migration hay ghi dữ liệu vận hành trong phiên triển khai. Số tạm tính phản ánh lúc tải, không cam kết realtime; đóng sổ vẫn kiểm tra lại ở backend.


## Xóa hóa đơn đã thu, nhập ngày hóa đơn, lịch gói và dịch vụ thêm — 25/10/2026
CONFIRMED yêu cầu mới nhất thay giới hạn chỉ xóa hóa đơn hủy chưa thanh toán: OWNER được xóa hóa đơn nhập sai đã thu và trừ số liệu liên quan. Hóa đơn có ngày tùy chọn, mặc định hiện tại; dùng gói 0đ có thể thêm dịch vụ lẻ phải trả trong cùng hóa đơn. Khi đặt lịch, chọn khách thấy các gói khả dụng của khách và chọn gói tự chọn dịch vụ; dịch vụ chọn bằng ô lớn.
PROPOSED kỹ thuật: deleteInvoice giữ active OWNER/phiên bản/idempotency/transaction; xử lý cả invoice và họ quà. Khoản Payment chưa đảo được đánh dấu reversed và có CashEntry REVERSAL OUT ngày hiện tại với originalId unique (không ghi là hoàn tiền thực tế); cần sổ hiện tại OPEN nếu có tiền. Allocation chưa đảo trả balance cọc; CashCardUse chưa đảo trả balance thẻ và lưu reversedAt; hoa hồng chưa gắn payrollId đưa về 0, Commission đánh dấu cancelledAt. Phiếu xuất bán được bù phiếu nhập MANUAL có audit; gói chưa dùng chuyển CANCELLED, thẻ tặng chưa dùng về 0. Xóa bản ghi hóa đơn chính, giữ lịch sử tiền/kho/audit/idempotency; thông báo tạo hóa đơn được gỡ. Hóa đơn quà giữ CANCELLED/0đ. Chặn chứng từ mở đầu, buổi đã ký, gói có lượt ký, gói còn lịch chờ, thẻ tặng đã dùng, hóa đơn đã hoàn và hoa hồng đã chốt/chi lương; không xóa dây chuyền các bằng chứng đó. Đây là giới hạn triển khai hiện tại, chưa phải hỗ trợ mọi ngoại lệ. Không reset dữ liệu thật.
issuedOn? YYYY-MM-DD chỉ nhận ở invoice/serviceInvoice/sellPackage/sellProduct; backend kiểm ngày thật/không tương lai. Khi có ngày, Invoice.createdAt dùng 12:00 giờ Việt Nam của ngày chọn để tra/báo cáo theo ngày; recordedAt giữ thời điểm nhập thật. Không có ngày giữ thời gian hiện tại. Thu tiền/cọc vẫn theo ngày thực ghi hiện tại, không backdate tiền. Gói triệt 36 tháng tính ngày mua đã chọn. Không tự backdate chữ ký/thực hiện/hoa hồng lịch sử.
invoice thêm additionalServices? [{serviceId,total}] tối đa 30, không trùng, dịch vụ active/cùng spa, giá dương. Nhánh treatmentId ghi buổi có chữ ký như cũ rồi trong cùng transaction thêm serviceItems (dòng gói 0đ + dòng lẻ), tổng phần lẻ và công nợ, cộng hoa hồng cố định vào Commission lần thực hiện cho cùng nhân viên. Hóa đơn kind SESSION có tổng dương khi có phần lẻ; không áp thẻ cho hóa đơn hỗn hợp trong phiên bản này. Lỗi rollback cả buổi/chữ ký/quyền lợi/hóa đơn/hoa hồng. Cashier cho chọn thêm ô dịch vụ lẻ và giá từng dòng trong Dùng gói. Gói khả dụng vẫn chịu điều kiện ngày/quyền lợi/bảo lưu tại backend. Không thêm indexes hoặc migration; schema mới Invoice.recordedAt, CashCardUse.reversedAt.


## Giữ giỏ liệu trình khi chuyển danh mục — 25/10/2026
CONFIRMED người dùng: khách dùng gói đã mua phải có thể thêm dịch vụ lẻ và sản phẩm trong cùng một lần thu ngân; chuyển tab không được thay thao tác làm mất gói đang chọn.
PROPOSED kỹ thuật: tách browseMode danh mục khỏi mode hóa đơn. Khi đã chọn gói, tab dịch vụ/sản phẩm thêm hoặc bỏ dòng trong giỏ, giữ gói/người thực hiện/chữ ký. Đổi khách xóa toàn bộ giỏ. Bán gói mới vẫn là luồng riêng (chọn tab này xóa giỏ hiện tại). Nhánh invoice có treatmentId thêm additionalProducts? [{productId,quantity,unitPrice}] tối đa 30, không trùng ID, giá/số lượng nguyên dương; kiểm product active/cùng spa/tồn kho và tổng tiền ở backend. Tạo Invoice.productItems snapshot tên/đơn vị/giá/số lượng/tổng; tổng hóa đơn = phần dịch vụ lẻ + sản phẩm, buổi gói vẫn 0đ. Không sinh hoa hồng bán sản phẩm. StockMovement.checkoutInvoiceId lưu tham chiếu hóa đơn hỗn hợp, không tái dùng invoiceId vì index unique cũ chỉ cho một phiếu/hoá đơn; không thay index đang vận hành. Xuất kho tuần tự cùng transaction ghi buổi/chữ ký/hoa hồng/hóa đơn, lỗi bất kỳ rollback cả lượt dùng và tất cả sản phẩm; idempotency giữ một lần trừ kho. API đọc/PDF hiển thị sản phẩm riêng. Không áp thẻ tiền cho hóa đơn hỗn hợp; không mở xóa hóa đơn đã có chữ ký. Không migration hay ghi dữ liệu vận hành trong phiên này.


## Nhiều liệu trình trong một lần đến — 25/10/2026
CONFIRMED theo yêu cầu người dùng: đặt lịch có lọc nhóm/tìm dịch vụ; một khách có thể chọn nhiều liệu trình đã mua trong cùng lịch hoặc hóa đơn (ví dụ gội và triệt). Chọn thêm gói không thay gói đã chọn. Mỗi liệu trình theo buổi ghi 1 buổi; gói theo thời gian giữ cách ghi lượt hiện có. Đặt lịch chưa trừ quyền lợi; hoàn thành phải xác nhận từng liệu trình.

PROPOSED kỹ thuật: một nhân viên thực hiện chung các liệu trình trong lần xác nhận. Khách ký riêng từng gói, mỗi chữ ký có snapshot/digest và remainingBefore riêng. Backend kiểm tra phiên active, quyền, cùng spa/khách, không trùng ID, đủ tất cả gói của lịch, trạng thái/bảo lưu/hạn và token mới nhất. Gộp một hóa đơn SESSION với từng dòng gói 0đ; Thu ngân vẫn thêm dịch vụ lẻ/sản phẩm theo luồng hiện có. Một Commission theo hóa đơn cộng mức cố định của các liệu trình và dịch vụ lẻ, không sinh hoa hồng sản phẩm. Mọi lượt dùng, trừ buổi, hóa đơn, hoa hồng, xuất kho, thông báo, audit và idempotency chạy tuần tự trong cùng transaction; bất kỳ lỗi nào rollback toàn bộ. Thông báo hóa đơn được tạo khi đã có nội dung/tổng cuối cùng, trước commit. Audit chỉ lưu digest chữ ký, không sao chép nét ký vào payload.


## Nhắc kiểm kê tiền/chốt sổ từ 22h — 25/10/2026
CONFIRMED: nhắc chủ spa kiểm đếm tiền, đối chiếu thu chi và chốt sổ lúc 22:00 giờ Việt Nam khi sổ hôm nay chưa CLOSED.
PROPOSED kỹ thuật bổ sung: GET /api/notifications của OWNER gọi queueClosingReminders trước khi đọc inbox, chỉ trong spaId từ phiên active; STAFF không kích hoạt nhắc chủ spa. Client đang hiển thị kiểm tra mỗi 30 giây và tải ngay khi quay lại tab. Trước 22h không truy vấn/ghi nhắc; sau 22h giữ Control transaction và unique eventKey theo spa/người/ngày, không tạo trùng hoặc tự mở/chốt sổ. Lỗi tạo nhắc không chặn đọc inbox. Thông báo ghi rõ kiểm đếm tiền thực tế.
Endpoint CRON_SECRET /api/notifications/dispatch bổ sung queueClosingReminders cùng nhắc lịch và dispatch, dynamic/no-store; scheduler ngoài gọi endpoint này cũng có thể tạo nhắc chốt sổ. /daily-close và cron 0 15 * * * (UTC) giữ nguyên. Polling là dự phòng khi mở ứng dụng, không bảo đảm gửi nền nếu đóng app. Vercel Hobby có thể gọi trong 22:00–22:59; gửi nền sát 22:00 cần scheduler phù hợp đã được cấu hình. Production cần CRON_SECRET, collections/indexes push và VAPID/thiết bị đã cấp quyền để nhận push; chưa xác minh cấu hình/log production trong phiên này. Không schema/index/migration hay thao tác dữ liệu thật.


## Một chữ ký tùy chọn cho hóa đơn — 25/10/2026 (ưu tiên mới nhất)
CONFIRMED theo yêu cầu mới nhất: mỗi hóa đơn chỉ ký một lần và chữ ký không bắt buộc. Yêu cầu này thay quy tắc phải ký từng liệu trình/phải có chữ ký mới ghi buổi trước đây. Hóa đơn có nhiều liệu trình vẫn ghi nhận từng lượt dùng và trừ đúng quyền lợi dù không ký; không thay kiểm tra quyền, spa/khách, trạng thái, remainingBefore, transaction, idempotency hoặc audit.

PROPOSED kỹ thuật: Thu ngân, form hóa đơn và hoàn thành lịch nhiều liệu trình dùng một SignaturePad chung, có thể để trống. Ghi buổi không đặt lịch cũng có chữ ký tùy chọn. UI chỉ gửi signature nếu đã vẽ; chữ ký gửi lên nhưng sai định dạng vẫn bị từ chối (xóa nét ký để bỏ qua). invoice/completeTreatmentAppointment nhận signature? chung và treatments [{treatmentId,remainingBefore}]; use.signature cũng optional. Tương thích client cũ: chữ ký từng dòng được nhận nếu đồng nhất với chữ ký chung/nhau; gửi nhiều chữ ký khác nhau bị từ chối, không âm thầm bỏ bằng chứng.

TreatmentUse.confirmationUseId? (ObjectId) liên kết các lượt sau với lượt đầu cùng hóa đơn; chỉ lượt đầu lưu nét ký. Có ký: lượt đầu method DRAWN_SIGNATURE, các lượt dùng chung method INVOICE_SIGNATURE, giữ digest/snapshot và tham chiếu xác nhận. Không ký: method STAFF_RECORDED, không tạo signature/signatureDigest giả; snapshot ghi rõ nhân viên ghi nhận, không có chữ ký khách hàng. Các lượt sau vẫn liên kết lượt đầu để xem hóa đơn không lặp xác nhận. Audit không lưu nét ký, chỉ digest nếu có và evidenceRecorded phản ánh thực tế.
Đọc chữ ký dùng chung kiểm quyền trên cả lượt hiện tại và nguồn, nguồn phải cùng spa/customer/checkoutInvoiceId, không theo chuỗi tham chiếu. Chi tiết hóa đơn dùng buổi chỉ hiển thị một xác nhận; lịch sử gói vẫn tra được chữ ký chung của buổi tương ứng. Dữ liệu/chữ ký cũ giữ nguyên. Không thêm indexes/migration/backfill, không sửa dữ liệu thật. Giữ hạn chế sửa/xóa lịch sử đã có lượt dùng, kể cả lượt không ký.


## Giỏ nhiều loại và lịch kết hợp dịch vụ/gói — 25/10/2026
CONFIRMED: một lịch hẹn có thể chọn nhiều dịch vụ lẻ cùng nhiều liệu trình khách đã mua. Tìm kiếm/nhóm chỉ lọc dịch vụ lẻ; liệu trình nằm riêng bên dưới, không bị lọc và không bị mất khi chọn dịch vụ. Thu ngân cho tích nhiều gói mới/nhiều sản phẩm; giữ mọi loại mục khi chuyển danh mục.

PROPOSED kỹ thuật:
- Appointment.serviceIds? lưu riêng các dịch vụ lẻ; treatmentIds giữ các gói dùng. requestedServices chứa tên cả hai để hiển thị/nhắc lịch. serviceId và treatmentId đầu vẫn tương thích dữ liệu cũ. appointment nhận serviceIds? (1–30 không trùng) và treatmentIds? (1–30); mọi tham chiếu active/cùng spa, gói đúng khách/ngày. Đặt lịch không ghi tiền/trừ buổi. Dời/xếp lại giữ cả danh sách; hoàn thành lịch gói tính thêm đúng các serviceIds với giá/hoa hồng danh mục tại lúc hoàn thành, giữ một hóa đơn SESSION và một chữ ký tùy chọn. Gói 0đ không bị cộng giá bán lại. Lịch chỉ có dịch vụ lẻ dùng luồng completeAppointment nhiều dòng hiện có.
- Thu ngân giữ bốn danh sách giỏ độc lập. Giá/số lượng/khuyến mãi/gói tặng/thẻ tặng theo từng gói mới; danh sách người tư vấn và hạn trả chung áp dụng từng hóa đơn gói. Đổi khách/xóa giỏ mới xóa các mục. Không tự áp thẻ hoặc tự xác nhận đã thu tiền.
- productInvoice {customerId,dueDate?,items:[{productId,quantity,unitPrice}]} OWNER/cashier: một hóa đơn PRODUCT có productItems snapshots, nhiều StockMovement.checkoutInvoiceId để giữ unique invoiceId index cũ. Trừ kho tuần tự, kiểm tồn/active/cùng spa và tiền nguyên/tổng giới hạn. serviceInvoice bổ sung additionalProducts để gộp dịch vụ lẻ và sản phẩm; invoice có liệu trình vẫn gộp dịch vụ/sản phẩm như trước. Không hoa hồng sản phẩm; thẻ tiền bị chặn trên hóa đơn có productItems ở cả lúc tạo và dùng thẻ sau. PDF không lặp dòng tổng cho hóa đơn sản phẩm; kho mở đúng hóa đơn qua checkoutInvoiceId. Xóa sai sót theo quyền/quy trình hiện có bù kho cả phiếu invoiceId và checkoutInvoiceId; sửa/hủy từng dòng hóa đơn có sản phẩm chưa hỗ trợ để tránh lệch giá/kho.
- checkout {customerId,issuedOn?,actions:[{action,data}]} chỉ OWNER/cashier. Whitelist invoice/serviceInvoice/productInvoice (tối đa một hóa đơn phần đã làm/sản phẩm) và sellPackage (tối đa 30 gói mẫu khác nhau). Mỗi gói mới giữ hóa đơn/liệu trình riêng theo unique Treatment.invoiceId hiện hành để quản lý công nợ/hoa hồng/hoàn gói; không tự gộp công nợ hay đổi quy tắc 5%. Một lần lưu giỏ có thể sinh nhiều hóa đơn; UI nói rõ và chuyển tới danh sách khi có nhiều hóa đơn.
- Tất cả action của checkout cùng spa/khách, một phiên active, một Control transaction snapshot/majority, một khóa idempotency/fingerprint; thực thi/audit/notifications tuần tự, lỗi bất kỳ rollback toàn bộ (gồm xuất kho, gói/quà và buổi đã ghi trước lỗi). Retry không tạo trùng hóa đơn/gói/kho/thông báo. Audit con có checkoutKey digest; không ghi nét ký/mật khẩu vào log. Kết quả trả invoiceIds/invoices/total để đối chiếu giỏ. issuedOn chung vẫn không backdate tiền hoặc thực hiện.
Không thêm indexes, migration/backfill hoặc ghi dữ liệu vận hành trong phiên triển khai.


## Quà tặng dịch vụ lẻ thay cho cả liệu trình — 26/10/2026
CONFIRMED theo yêu cầu mới nhất: quà khi bán gói chỉ chọn dịch vụ lẻ, không tặng nguyên gói liệu trình. Thay quy tắc trước cho chọn PackageTemplate làm quà mới; quà đã cấp giữ nguyên quyền lợi/lịch sử. Tên/ghi chú ưu đãi (promotion) mô tả chương trình áp dụng để tra cứu, không tự tạo mức giảm giá; giữ điều kiện có quà/thẻ tặng thì nhập ghi chú.
PROPOSED kỹ thuật: sellPackage.gifts đổi thành [{serviceId}] strict, không nhận templateId/giá/số buổi từ client. Backend kiểm dịch vụ active/cùng spa và tạo chứng từ GIFT total=paid=0 liên kết hóa đơn mua. Dùng hạ tầng quyền lợi hiện có lưu một lượt dịch vụ tặng (Treatment packageType SESSIONS,totalSessions=remaining=1, không templateId/durationMonths); không cấp bảo hành/gói nhiều buổi và không tự đặt hạn. Khách có thể dùng sau qua luồng dùng quyền lợi: một lượt, chữ ký tùy chọn, hoa hồng thực hiện theo dịch vụ như trước; không sinh khoản thu/công nợ/hoa hồng bán gói cho quà. Mọi quà và gói mua cùng transaction/idempotency/audit, lỗi rollback toàn bộ. UI ghi Dịch vụ lẻ tặng 1 lần, dropdown từ Service; form cũ gửi templateId phải tải lại. Không schema/index/migration/backfill hoặc sửa dữ liệu thật.

## Sửa ngày hóa đơn — 26/10/2026

CONFIRMED theo yêu cầu người dùng: form sửa hóa đơn bổ sung Ngày hóa đơn,
điền sẵn ngày hiện có theo giờ Việt Nam. OWNER được sửa ngày khi hóa đơn đủ
điều kiện sửa hiện hành. Bỏ trống/không gửi giữ nguyên ngày, không lấy ngày hôm nay.
PROPOSED kỹ thuật (phần về hoa hồng đã được thay thế bởi BR-INVOICE-BUSINESS-PERIOD-001): updateInvoice nhận issuedOn? YYYY-MM-DD, kiểm ngày thực,
không tương lai và cả ngày cũ/ngày mới chưa CLOSED. Đổi ngày cập nhật Invoice.createdAt
về 12:00 Việt Nam; nếu chọn lại cùng ngày giữ giờ cũ. recordedAt giữ thời điểm nhập
thật (chứng từ cũ thiếu trường này dùng createdAt trước sửa). Không đổi ngày thanh
toán, thực hiện hay ngày bắt đầu/hết hạn liệu trình chỉ vì sửa ngày hóa đơn; hoa hồng
chưa chốt chuyển kỳ theo ngày nghiệp vụ hóa đơn, còn ledger thuộc snapshot payroll đã
chốt được bảo vệ theo BR-INVOICE-BUSINESS-PERIOD-001. Các trường liệu trình vẫn theo
form sửa riêng. Giữ transaction, kiểm phiên active, cùng spa, OWNER, expectedUpdatedAt,
idempotency và audit trước/sau. Không backfill hoặc sửa dữ liệu thật; không schema/index mới.

## Lịch hẹn và thu ngân dùng chung lần thực hiện — 26/10/2026

CONFIRMED theo yêu cầu triển khai: khi đã đặt lịch, hoàn thành qua thu ngân hoặc
chọn lịch trong thu ngân phải dùng một hóa đơn dịch vụ/buổi cho lần làm. Lưu thành
công mới hoàn thành lịch; đã liên kết thì mở hóa đơn, không tạo lại. Hóa đơn có thể
còn nợ sau khi lịch hoàn thành. Khách không đặt lịch vẫn lập hóa đơn riêng. Gói mới
mua thêm giữ hóa đơn riêng như quy tắc checkout hiện có. OWNER có thể đối chiếu và
liên kết hóa đơn đã lập rời với lịch, không tự ghép bằng khách/ngày.

PROPOSED kỹ thuật: checkout nhận appointmentId?; active OWNER/thu ngân, cùng spa và
khách, lịch CONFIRMED hoặc COMPLETED/đã tới giờ/chưa có hóa đơn và chưa ghi buổi, đủ các serviceIds và treatmentIds
của lịch. Người thực hiện phải khớp người được phân công (lịch chưa giao lấy người
thực hiện trên hóa đơn). Thêm dịch vụ/sản phẩm/gói mới vẫn theo checkout. Một hóa đơn
SERVICE/SESSION cho phần thực hiện; mua gói mới vẫn tách chứng từ. Transaction Control
chung ghi tuần tự hóa đơn, trừ buổi, kho, hoa hồng, lịch, audit, thông báo và idempotency;
lỗi bất kỳ rollback. Không tự ghi Payment hay thu tiền khi đánh dấu hoàn thành.

recordUse của checkout lịch nhận appointmentId vào snapshot của buổi đầu, buổi sau
vẫn dùng liên kết xác nhận hiện có. completeAppointment/completeTreatmentAppointment
sau đó dùng lại invoice/use đã liên kết. Retry cùng key trả kết quả cũ, key khác hoặc
hai lần thu ngân cạnh tranh không lập thêm hóa đơn cho cùng lịch.

POST /api/operations linkAppointmentInvoice {appointmentId,invoiceId,reason}: chỉ OWNER,
cùng spa/khách, lịch CONFIRMED hoặc COMPLETED đã tới giờ, hóa đơn SERVICE/SESSION đã
có performedBy/performedAt, đủ dịch vụ và buổi thực hiện, không mở đầu/quà/hoàn tiền,
không liên kết lịch khác. Kiểm người thực hiện khớp; buổi không thuộc lịch khác.
Chỉ gắn tham chiếu và hoàn thành lịch, không trừ buổi/cộng hoa hồng/thu tiền lần nữa;
giữ snapshot và chữ ký ban đầu, audit ghi lý do cùng trạng thái trước/sau. Hóa đơn
chưa ghi nhận thực hiện cần hoàn thành dịch vụ trước khi liên kết theo luồng này.

GET /api/appointments/checkout: active OWNER/thu ngân; query customerId và page (20
lịch/trang, CONFIRMED/COMPLETED), hoặc appointmentId với customerId tùy chọn để lấy
chi tiết đúng spa/khách. Trả lịch, dấu hiệu hóa đơn đã liên kết; chi tiết trả khách,
dịch vụ, liệu trình để điền giỏ. no-store; không thay endpoint đặt lịch công khai.
UI hỗ trợ phân trang, không giới hạn lịch sử ở trang đầu. Không schema/index/migration
mới, không tự liên kết dữ liệu cũ hay chạy ghi dữ liệu thật khi triển khai code.


## Điều chỉnh riêng ngày hóa đơn đã thực hiện — 26/10/2026

CONFIRMED theo yêu cầu khắc phục hóa đơn buổi liệu trình bị chặn sau khi đã mở lại
sổ: OWNER được điều chỉnh riêng ngày hóa đơn SERVICE/SESSION/PACKAGE/PRODUCT đã
thực hiện hoặc có thanh toán; không mở quyền sửa giá, dịch vụ, số buổi hay lịch sử
thanh toán. Trước đó updateInvoice chặn SESSION/liên kết buổi; ngoại lệ mới chỉ áp
dụng action riêng correctInvoiceDate. Chứng từ nhập ban đầu và hóa đơn CANCELLED
vẫn không dùng action này. Không sửa dữ liệu thật tự động trong phiên phát triển.

PROPOSED kỹ thuật / API: POST /api/operations action correctInvoiceDate,
data strict {id,expectedUpdatedAt,issuedOn:YYYY-MM-DD,reason}. Backend lấy actor/spa
từ phiên active, kiểm OWNER, đúng spa, phiên bản, ngày thực/không tương lai và cả
ngày cũ/ngày mới không CLOSED. Cần mở lại ngày đã chốt trước khi điều chỉnh. Không
yêu cầu ngày mới đã mở sổ vì không ghi dòng tiền. Ngày mới khác ngày cũ dùng 12:00
Việt Nam cho Invoice.createdAt; cùng ngày giữ giờ cũ. Giữ Invoice.recordedAt; chứng
từ cũ thiếu trường này dùng createdAt trước đổi làm thời điểm ghi nhận ban đầu.
Chỉ cập nhật createdAt/recordedAt/updatedAt của hóa đơn; không ghi Payment/CashEntry,
không đổi performedAt, chữ ký/snapshot/digest TreatmentUse, quyền lợi Treatment,
ngày bắt đầu/hết hạn gói hay lịch hẹn. **Quy tắc cũ tại mục này rằng Commission không
đổi đã được thay thế bởi BR-INVOICE-BUSINESS-PERIOD-001:** ledger commission đủ điều
kiện và chưa thuộc snapshot payroll đã chốt chuyển earnedAt theo ngày nghiệp vụ hóa
đơn trong transaction, giữ nguyên số tiền và attribution. Ledger thuộc snapshot
APPROVED/PAID được bảo vệ; nếu chuyển kỳ làm đổi lịch sử đã chốt thì từ chối để đối
soát riêng. Không tự phát hiện hoặc dựng lại ledger lịch sử bị thiếu. Sổ tiền và
thực hiện vẫn theo ngày riêng của chúng.
Control transaction, idempotency fingerprint và audit metadata trước/sau cùng lý
do được giữ. UI có nút Sửa ngày hóa đơn tại danh sách/chi tiết; Sửa hóa đơn trên
buổi liệu trình/đã thanh toán mở form chỉ gồm ngày và lý do. Không schema/index hay
migration mới, không xóa/tạo lại hóa đơn hoặc bút toán để thay ngày.


### Điều chỉnh ngày thu khi nhập hóa đơn muộn (2026-10-26)

CONFIRMED trước đây theo yêu cầu chủ spa: `correctInvoiceDate.adjustPaymentDates: true` là lựa chọn tường minh, độc lập để chuyển ngày giao dịch của các khoản thu trực tiếp CASH/BANK_TRANSFER còn hiệu lực khi người dùng xác nhận chúng thực tế được thu vào ngày đó. Đây không phải hành vi của thao tác chỉ sửa ngày hóa đơn và không được bật/suy ra tự động. Form Sửa hóa đơn hiện tại không hiển thị hoặc gửi cờ này. Không chuyển ngày tiền cọc/thẻ; giữ số tiền, công nợ, thời gian ghi nhận Payment.createdAt/CashEntry.createdAt, buổi dùng, chữ ký và hoa hồng.

Ngày thu cũ và mới phải có sổ OPEN; ngày hóa đơn cũ/mới không được CLOSED. Backend kiểm tra cùng spa, phiên/quyền, phiên bản hóa đơn, liên kết Payment–CashEntry; chặn khoản đảo/dùng chung và hóa đơn đã hoàn tiền. Ghi tuần tự trong transaction, tăng Day.revision cho các ngày thay đổi, giữ idempotency và Audit.details gồm adjustPaymentDates, receiptChanges (receiptId, paymentId, amount, method, before, after), lý do và ngày hóa đơn trước/sau. Không tạo khoản thu mới; tổng toàn kỳ không đổi, thực thu theo ngày chuyển theo CashEntry.day.


## Một lần mua nhiều gói dùng chung hóa đơn — 26/10/2026

CONFIRMED theo yêu cầu mới nhất: các gói mới trong cùng lần mua của một khách gộp thành một hóa đơn PACKAGE, nhiều dòng giá và nhiều hồ sơ Treatment độc lập; thu tiền/công nợ trên tổng hóa đơn. Thay thế mô tả checkout trước đây mỗi gói có hóa đơn riêng. Không tự gộp chứng từ lịch sử. Phần dịch vụ đã làm/sản phẩm trong giỏ vẫn theo chứng từ vận hành hiện có; yêu cầu này áp dụng các gói mua mới.

Giữ ngày bắt đầu/hạn/số buổi và khuyến mãi từng gói; quỹ hoa hồng bán gói vẫn 5% thực thu, chia theo danh sách tư vấn chung. Không tự thu tiền khi lưu. PROPOSED kỹ thuật: một hạn thanh toán và danh sách tư vấn cho hóa đơn chung; thẻ tiền tặng được cộng thành một thẻ cùng nguồn hóa đơn để giữ index chống trùng. Quà dịch vụ giữ chứng từ/quyền lợi 0đ theo cơ chế hiện hành. Không cho sửa nội dung một gói qua form sửa hóa đơn đơn cũ: chỉ sửa ngày; hủy toàn bộ khi chưa giao dịch vẫn kiểm tất cả gói. Hoàn tiền theo tổng thực thu có xác nhận OWNER không tự hủy quyền lợi từng gói.


## Ẩn liệu trình đã hủy khỏi vận hành — 26/10/2026

CONFIRMED theo phản hồi người dùng: gói đã hủy do hóa đơn nhập nhầm không còn xuất hiện trong Gói của khách hoặc tab liệu trình của hồ sơ khách. Lọc tại backend trước đếm/phân trang, kể cả khi tìm theo khách hoặc lọc quà tặng. Giữ bản ghi nội bộ và audit để đối chiếu điều chỉnh tài chính; không xóa lịch sử liên quan hoặc khôi phục quyền lợi đã hủy. Công cụ bổ sung Hương Lan KL chỉ kiểm trùng các gói chưa CANCELLED, nên gói nhập nhầm đã hủy không chặn việc thêm quyền lợi lịch sử đúng; không sửa hoặc xóa gói đã hủy. Gói còn ACTIVE/PAUSED/COMPLETED khác ngày vẫn chặn để đối soát. Không migration hay sửa dữ liệu thật.

## Chính sách phát hành bảo vệ quyền STAFF — 28/10/2026

CONFIRMED theo chính sách đã chốt trong phiên release: OWNER và STAFF cashier được openDay; chỉ OWNER được closeDay/reopenDay và xem Reports hoặc tổng tài chính toàn spa. Ca trong release này là ngày Việt Nam; không xây hệ thống ca mới. Cashier phải thu được nợ hóa đơn cũ hợp lệ cùng spa.

PROPOSED kỹ thuật thực hiện chính sách: cashier đọc hóa đơn còn nợ chưa CANCELLED không giới hạn ngày tạo, hóa đơn tạo trong ngày, hóa đơn có Payment còn hiệu lực trong ngày và hóa đơn được phân công. Hóa đơn vừa tất toán vẫn tra được trong ngày thu; lịch sử đã tất toán không thuộc các phạm vi này không được mở rộng. Tìm khách cho OWNER/cashier giữ nguyên để phục vụ thu ngân; lịch sử hóa đơn áp dụng invoiceScope theo customerId cùng spa. Payment tiếp tục kiểm tài khoản active/cashier từ DB, cùng spa, hóa đơn chưa CANCELLED, số tiền không vượt nợ, sổ hôm nay OPEN, transaction/idempotency/audit. Không thay quyền allocate theo phân công.

STAFF thường: phạm vi khách lấy từ lịch đã giao hoặc buổi mình ghi/thực hiện; phạm vi Treatment lấy từ treatmentId/treatmentIds của lịch đã giao và buổi mình ghi/thực hiện; TreatmentUse chỉ actorId/staffId của mình. Áp dụng trước count/pagination, tìm trực tiếp ID, lịch sử khách, dữ liệu tham chiếu workspace và thống kê buổi; query customer/search không mở rộng quyền. Không thêm phân công nhân viên theo từng dịch vụ. Không schema/index/migration/backfill. Phần này thay thế mô tả cũ cho rằng phạm vi theo ca chưa đổi.
## BR-PAY-002 — Toàn vẹn hoa hồng từng dòng và chứng từ — 30/10/2026

CONFIRMED, ưu tiên mới nhất. Mỗi `InvoiceLineCommission` chỉ thuộc tối đa một payroll; duyệt payroll phải khóa toàn bộ ID của các ledger trong cùng transaction và rollback nếu không gắn đủ. Khoản đã thuộc payroll duyệt/đã chi là bất biến; sửa/hủy/vô hiệu hóa hóa đơn phải trả 409 cho đến khi có quy trình adjustment được phê duyệt.

Khi tiếp tục duyệt một draft, ledger đã mang `payrollId` đúng bằng ID của draft đó được xem là thuộc chính lần duyệt đang tiếp tục và không bị gắn lại sang bảng lương khác. Ledger chưa gắn được claim cho draft; ledger mang ID payroll khác bị từ chối. Cập nhật draft cũng giữ các ledger đã gắn chính draft đó trong snapshot để lần duyệt sau đối chiếu cùng tập ID.

Không xóa cứng hóa đơn tài chính. Xử lý hóa đơn nhập nhầm giữ bản ghi gốc ở trạng thái CANCELLED, giữ mã và audit, đồng thời đảo tuần tự các khoản thu, cọc, thẻ, kho, quyền lợi và hoa hồng chưa chốt theo các guard hiện hành. Sửa hóa đơn nhiều dòng chỉ được giữ nguyên tập dịch vụ/người thực hiện/lineId khi đã có line commission; thay dòng hoặc đổi người thực hiện chưa có chính sách adjustment nên bị chặn.

Ledger commission được xem là đã chốt khi có `payrollId` hoặc ID nằm trong snapshot tương ứng của payroll APPROVED/PAID cùng spa (`commissionIds`, `invoiceLineCommissionIds`, `saleCommissionIds`, `sharedSaleCommissionIds`; line ledger legacy cũng có thể nằm trong `commissionIds`). Hóa đơn có ledger như vậy không được sửa, hủy hay vô hiệu hóa khi chưa có adjustment được phê duyệt; không backfill payroll cũ. Invoice đã CANCELLED không được xử lý reversal lần hai. Retry cùng Idempotency-Key trả kết quả cũ, key mới trả 409.

Khi void invoice, audit bất biến ghi snapshot before/after của cả bốn collection commission trong cùng transaction, bao gồm ledger ID, spaId, invoiceId, nhân viên hưởng, amount, trạng thái và liên kết nguồn. Dữ liệu ledger sau void có thể đặt amount=0 nhưng phải giữ cancelledAt, trong đó sale/shared dùng cùng semantics. Chỉ lưu customerId để liên kết, không thêm tên hoặc điện thoại khách vào snapshot.

## Thông báo lịch hẹn nội bộ — 30/10/2026

CONFIRMED: tạo lịch nội bộ gửi một thông báo đến từng OWNER đang hoạt động cùng spa và STAFF đang hoạt động được phân công; STAFF khác không nhận. Notification được ghi trong transaction tạo lịch, không chứa tên/số điện thoại khách và retry cùng Idempotency-Key không phát sinh bản sao. Notification Center đọc cả Notification lẫn ActivityNotification; reminder APPOINTMENT_REMINDER vẫn chỉ được tạo khi lịch CONFIRMED nằm trong cửa sổ tối đa 10 phút.

### BR-PERFORMER-001 — Người thực hiện theo từng dòng hóa đơn
Trạng thái: CONFIRMED theo thiết kế đã audit. Mỗi dòng dịch vụ hoặc lượt dùng liệu trình có thể lưu `performerId`; hệ thống không tự gán người tạo. Hoa hồng dịch vụ được ghi theo performer của từng dòng. Gói mua mới giữ hoa hồng 5% theo nhân viên tư vấn; lượt dùng gói 0đ không tự phát sinh hoa hồng khi chưa có cấu hình.

Thanh toán một phần phải mang phân bổ tường minh theo mã dòng và tổng phân bổ phải bằng số tiền thực thu. Cọc chỉ giảm số dư cọc, không tạo CashEntry mới; thẻ tiền chỉ áp dụng cho dịch vụ lẻ theo các guard hiện hành. Đảo thanh toán/cọc phải đảo đúng ledger gốc trong cùng transaction và qua idempotency.

Khắc phục 29/10/2026: nếu nhiều dòng còn nợ, thu một phần phải chỉ định từng dòng. Tiền trừ thẻ và tiền thu thêm có phân bổ độc lập, cùng transaction; đảo tiền thu thêm giữ nguyên tiền thẻ. Giao diện thu tiền/cọc và chi tiết thẻ gửi phân bổ này. Giỏ nhiều dịch vụ lưu hóa đơn trước rồi dùng thẻ tại chi tiết, để chọn mã dòng ổn định.

PROPOSED kỹ thuật, không phải chính sách spa mới: khi chỉ một dòng còn nợ hoặc tất toán toàn bộ, backend có duy nhất một cách phân bổ và lưu tường minh vào ledger. Hóa đơn cũ hoàn toàn thiếu mã dòng giữ luồng tổng cũ. Hóa đơn có mã dòng nhưng số dư không khớp hoặc thiếu mã một phần bị chặn thu thêm để đối soát; không tự backfill hay chia tiền lịch sử. Đảo chứng từ cũ thiếu phân bổ giữ cách ghi tổng cũ.

`performerId` đã dùng cho dòng có hoa hồng không được sửa khi Commission đã gắn payroll. OWNER chỉ được sửa trước khi chốt lương, với expected version, audit và đối soát lại ledger.

## Cải tiến liệu trình, hóa đơn và thông báo đẩy — 01/11/2026

### BR-TRT-003 — Dùng liệu trình nhiều lượt và chia sẻ cho người thân (phần người nhận riêng đã được BR-TRT-OWNER-USE-001 thay thế)
Trạng thái: CONFIRMED theo yêu cầu người dùng.
- Cho phép ghi nhận nhiều lượt dùng từ cùng một gói liệu trình trong một lần thao tác (batch use).
- Mỗi lượt dùng trừ đúng một buổi (`remaining -= 1`); tổng số lượt dùng trong thao tác không được vượt quá số buổi còn lại của gói (`treatment.remaining >= sessions.length`).
- Phân biệt rõ chủ gói (`ownerCustomerId`) và người thực nhận dịch vụ (`recipientCustomerId`, `recipientName`, `recipientPhone`, `isShared`).
- Mỗi lượt dùng lưu thông tin người nhận riêng, thời điểm, nhân viên thực hiện, dịch vụ và xác nhận/chữ ký riêng.
- Invariant bất biến: Không dùng một chữ ký hoặc xác nhận của chủ gói thay cho nhiều người nhận dịch vụ. Các người nhận khác nhau trong cùng lượt ghi nhận phải có chữ ký/xác nhận riêng biệt.
- Toàn bộ lượt dùng trong một thao tác được thực hiện nhất quán trong một transaction; nếu lỗi giữa chừng, toàn bộ thay đổi (số buổi, lượt dùng, hóa đơn buổi 0đ, audit) phải rollback toàn bộ.
- Bảo đảm chống gửi lặp qua `Idempotency-Key` và ngăn ngừa race condition ghi nhận vượt số buổi còn lại.
- Quy tắc PROPOSED: Hiện tại tính năng chia sẻ áp dụng an toàn cho gói tính theo số buổi (`SESSIONS`). Với gói không giới hạn theo thời gian (`TIME`), chính sách chia sẻ người thân (có giới hạn lượt/ngày hay không) cần chủ spa xác nhận trước khi cho phép chia sẻ; hiện giữ nguyên quy tắc sử dụng cá nhân cho gói TIME.

### BR-INV-003 — Rút gọn form hóa đơn khi đã thanh toán đủ
Trạng thái: CONFIRMED theo yêu cầu người dùng.
- Khi hóa đơn đã thanh toán đủ và số dư còn phải thu bằng 0 (`total - paid <= 0`), ẩn trường nhập hạn thanh toán (`dueDate`) trên giao diện thu ngân và sửa hóa đơn để form ngắn gọn hơn.
- Chỉ ẩn trường khi thực sự không còn công nợ; hóa đơn chưa thanh toán hoặc thanh toán một phần vẫn giữ luồng nhập `dueDate` như hiện tại.
- Ẩn trường trên giao diện không xóa hoặc ghi đè `dueDate` đã lưu trong database: backend chỉ cập nhật `dueDate` khi client truyền giá trị tường minh (`d.dueDate !== undefined`); nếu client không truyền trường này (do form ẩn), giá trị `dueDate` ban đầu được giữ nguyên để bảo toàn lịch sử và đối soát công nợ.

### BR-PKG-006 — Bán nhiều gói trong cùng một hóa đơn
Trạng thái: CONFIRMED theo yêu cầu người dùng.
- Cho phép thêm từ hai gói trở lên vào cùng một hóa đơn bán gói, bao gồm cả trường hợp mua nhiều gói cùng loại mẫu (`templateId`). Phân biệt các dòng gói trong giỏ hàng qua `cartId` duy nhất.
- Mỗi gói là một dòng riêng (`packageItems`), giữ đúng dịch vụ, số buổi, giá, giảm giá, người bán và thông tin hoa hồng tương ứng.
- Tạo riêng từng hồ sơ `Treatment` độc lập cho từng gói được mua, liên kết chung về `invoiceId`.
- Thanh toán, phân bổ tiền, công nợ, thẻ tiền mặt và báo cáo xác định đúng từng dòng gói; không cộng nhầm số buổi hay hoa hồng giữa các gói.
- Hóa đơn, các gói `Treatment`, payment/ledger, audit và idempotency xử lý trong cùng transaction. Gửi lại request với cùng `Idempotency-Key` trả về hóa đơn hiện có, không tạo trùng hóa đơn, gói hay hoa hồng.

### BR-NOTIF-002 — Khôi phục và bảo đảm toàn vẹn thông báo đẩy Web Push
Trạng thái: CONFIRMED & PROPOSED kỹ thuật.
- Phân biệt rõ thông báo nội bộ trong ứng dụng (`ActivityNotification`, `Notification` đọc từ MongoDB) với Web Push Notification của trình duyệt qua Service Worker và giao thức RFC 8291 / RFC 8292.
- Chuẩn hóa Base64URL padding cho VAPID public key 87 ký tự (bổ sung padding `=` để đạt độ dài chia hết cho 4 trước khi giải mã qua `atob()`), loại bỏ lỗi DOMException/InvalidCharacterError trên trình duyệt di động.
- Mở rộng whitelist máy chủ push được phép (`allowedPushEndpoint`): hỗ trợ Android FCM/GCM (`android.googleapis.com`), Apple APNs Web Push (`*.push.apple.com`, `api.push.apple.com`, `web.push.apple.com`), Mozilla (`updates.push.services.mozilla.com`), Windows WNS (`*.notify.windows.com`).
- Tự động dọn dẹp subscription hết hạn/lỗi: khi endpoint phản hồi HTTP 400 (Bad Request / DeviceTokenNotForTopic / InvalidRegistration), HTTP 404 hoặc HTTP 410, hệ thống tự động xóa bản ghi `PushDevice` tương ứng để ngăn chặn gửi lặp và spam log.
- Bảo mật: Tuyệt đối không log subscription token, push endpoint đầy đủ, private key hay dữ liệu định danh khách hàng. Không dùng khóa production trong môi trường test.

## Hạn thanh toán tùy chọn (2026-11-02)
ĐÃ XÁC NHẬN theo yêu cầu mới nhất, thay thế quy định bắt buộc hạn thanh toán khi bán gói: hạn thanh toán là tùy chọn, kể cả khi bán gói tại Thu ngân. Để trống hoặc không gửi nghĩa là không có hạn; không tự suy ra ngày mặc định. Hạn nhập cho gói vẫn phải hợp lệ và không trước ngày bán. Các hạn trên hóa đơn hiện có không đổi. Số dư còn nợ vẫn thanh toán được dù có hay không có hạn.


### Kiểm chứng đảo khác ngày và sổ CLOSED — 02/11/2026
PROPOSED kỹ thuật, không phải xác nhận chính sách mới: báo cáo và CSV dùng ledger hiện tại theo CashEntry.day, nên khoản gốc đã đảo bị loại cả khi ngày gốc đã CLOSED; bút toán REVERSAL liên kết ở ngày sau cũng bị loại. Ngày chỉ còn các dòng bị loại có thể không xuất hiện trong báo cáo/CSV (không tự thêm hàng 0). Snapshot Day CLOSED (expected, bankNet, counted, difference) giữ nguyên; có thể khác báo cáo tính lại. Xem dữ liệu hoặc export không ghi lại snapshot. Khi OWNER mở lại rồi chốt, preview và backend cùng tính lại theo bộ lọc mới; expectedPreview cũ bị từ chối 409. Không tự mở lại, backfill hoặc tạo khoản cân sổ.
BR-OPEN-005 vẫn PARTIALLY ANSWERED: spa chưa chốt quy trình xử lý sai sót ở ngày đã chốt, lựa chọn mở lại ngày cũ hay điều chỉnh ngày hiện tại, và cách đối soát chênh giữa snapshot với báo cáo tính lại. Test cash-flow-cross-day dùng định danh giả và model doubles để ghi nhận hành vi kỹ thuật hiện có của reversal, readReport, CSV và closeDay/reopenDay; không thay thế kiểm thử MongoDB thực hoặc nghiệm thu chính sách.


## BR-INV-PRICE-001 — Giá thực tế trên dòng hóa đơn mới (03/11/2026)
ĐÃ XÁC NHẬN; yêu cầu mới nhất thay thế giới hạn trước đây chỉ cho phép giá dịch vụ lẻ/sản phẩm bán lớn hơn 0. Khi tạo, tổng dòng dịch vụ, tổng gói mới và đơn giá sản phẩm nhận số nguyên VNĐ trong khoảng [0, MAX_MONEY], vẫn mặc định theo danh mục. Giá âm, số thập phân hoặc vượt giới hạn bị từ chối. Tổng dòng sản phẩm bằng đơn giá thực tế nhân số lượng; tổng hóa đơn là tổng các dòng thực tế; công nợ bằng tổng trừ đã thanh toán. Hóa đơn tổng 0 không có nợ và không tạo khoản thu/doanh thu từ khách. Hoa hồng dịch vụ dùng mức cố định đã cấu hình trong danh mục cho KTV được chọn, kể cả dịch vụ lẻ giá 0. Hoa hồng bán gói vẫn là 5% khoản thu thực tế; số lượng tồn vẫn giảm với sản phẩm giá 0. Lượt dùng gói đã mua tiếp tục giá 0 và giữ mọi chốt sử dụng/hoa hồng hiện có. Không định giá lại hóa đơn lịch sử, nới kiểm tra khoản thu hoặc migration.


## Lương nháp và quản lý ngày nghỉ — 04/11/2026 (ưu tiên mới nhất)
CONFIRMED theo yêu cầu người dùng: chỉ ghi nghỉ, không chấm công hằng ngày hoặc xác nhận đủ công tháng. Lương tháng giữ nguyên khi không nghỉ không lương; nghỉ hưởng lương không tự giảm lương. Giữ lịch sử Workday và snapshot APPROVED/PAID; không migration/backfill hoặc sửa dữ liệu vận hành. Yêu cầu này thay thế phần bắt buộc ghi/xác nhận công trong luồng DAILY trước đây, không xác nhận một công thức giảm lương mới.
OPEN: DAILY trước đây tính theo công thực tế + phép trong hạn mức, không định nghĩa cách giảm lương chỉ từ nghỉ không lương. Chưa chốt mẫu số, ngày lịch/ngày làm, hạn mức và làm tròn của mô hình chỉ ghi nghỉ. Để an toàn, nháp mới/cập nhật giữ nguyên lương cơ bản; có nghỉ không lương phải hiển thị cảnh báo để OWNER đối soát và nhập deductions có lý do nếu cần. Không tự dùng base/26 hay chuyển công thức công thực tế thành công thức nghỉ. Thưởng/phụ cấp thêm tách riêng hoa hồng.
PROPOSED kỹ thuật đang áp dụng: GET payroll chỉ đọc, không âm thầm ghi tài chính qua GET. So sánh snapshot nháp với các ledger hiện tại theo staff/spa/đúng tháng Việt Nam, hiển thị số cũ và mới, yêu cầu Cập nhật nháp cuối kỳ trước duyệt. Không bắt cập nhật sau từng khách. savePayroll thay thế toàn bộ bốn danh sách ID và tổng từng loại trong transaction/idempotency/audit hiện có; không cộng snapshot cũ. Duyệt kiểm tập ID, tiền từng loại và expectedTotal; chặn 409 nếu nguồn đã đổi. APPROVED/PAID không đổi theo phát sinh mới.
Chỉ nghỉ đã duyệt (hoặc legacy đã ghi thiếu status) được thống kê; chặn duyệt lương nếu có nghỉ PENDING trong kỳ. Fingerprint nghỉ/chính sách được đối chiếu trước duyệt, không còn phụ thuộc Workday. Nháp trước phiên bản chỉ ghi nghỉ phải được cập nhật trước khi duyệt nếu digest cũ khác. Dữ liệu đã duyệt/đã chi không tính lại.


### Sửa payload tạo/cập nhật Payroll — 04/11/2026
PROPOSED kỹ thuật: savePayroll chỉ lấy rõ salaryPolicy, leaveStats, workdays và attendanceDigest từ kết quả tải nghỉ để lưu snapshot. pendingLeaves là dữ liệu tạm chỉ dùng cho kiểm tra approvePayroll, không thuộc payload tạo/cập nhật và không thêm vào schema. Giữ strict:'throw', kiểm nghỉ PENDING/fingerprint trước duyệt, transaction/idempotency/audit và các quy tắc lương hiện hành. Không migration/backfill hay thay đổi bảng đã duyệt/đã chi.

## Hiển thị chi tiết hóa đơn — 05/11/2026

CONFIRMED theo yêu cầu người dùng: kỹ thuật viên hiển thị ngay dưới từng dịch vụ theo phân công đã lưu, thiếu thì ghi “Kỹ thuật viên: Chưa có”; không lấy nhân viên chung để điền dòng thiếu phân công. Các khoản thu trực tiếp hiển thị riêng phương thức và số tiền theo giao dịch thực tế, kể cả nhiều khoản cùng phương thức. Bỏ cảnh báo sửa/hủy hóa đơn đã trả và dòng người thực hiện chung kèm thời gian; giữ Người tạo, tổng tiền, đã trả, còn nợ. Chỉ thay cách đọc/hiển thị, không đổi quyền hay điều kiện sửa/hủy, thu tiền, lịch sử hoặc dữ liệu hóa đơn.

## Thanh toán gộp nhiều phương thức — 05/11/2026

CONFIRMED theo yêu cầu người dùng: một lần Thanh toán nhập tiền mặt/chuyển khoản, bỏ qua khoản 0 ở giao diện, tổng dương không vượt công nợ mới nhất ở backend. Lưu riêng từng khoản dương theo phương thức; lỗi một khoản hủy toàn bộ lần xác nhận, retry cùng nội dung/khóa không ghi trùng. Từng phương thức phải xác nhận đã thực nhận; giữ phiên active, spa, OWNER/thu ngân hoặc STAFF trong phạm vi lịch/gói được giao, ngày thu OPEN và phân bổ theo dòng hiện hành. Nhiều dòng: tổng phân bổ của từng nguồn bằng số tiền nguồn; dòng đã được nguồn trước thanh toán không được nguồn sau phân bổ vượt dư. Khi một nguồn trả một phần cho nhiều dòng nợ vẫn phải nhập phân bổ rõ ràng, kể cả tổng hai nguồn tất toán hóa đơn.

PROPOSED kỹ thuật: action splitPayment bao 1–2 khoản dương không trùng phương thức, gọi tuần tự logic payment trong transaction Control hiện có, một fingerprint/idempotency ngoài cùng. Mỗi khoản giữ Payment/CashEntry/audit payment/hoa hồng nguồn riêng; audit splitPayment liên kết lần thao tác. Chưa có migration/backfill. Luồng payment đơn cũ vẫn tương thích; quy tắc thay thế chứng từ nhiều khoản thu vẫn bị chặn như trước.

## Rút gọn phân bổ trong biểu mẫu thanh toán — 05/11/2026

CONFIRMED theo yêu cầu mới nhất: chỉ một dòng còn nợ hoặc trả hết công nợ thì ẩn các khung phân bổ và tự phân bổ theo số dư thực tế. Khi có nhiều dòng nợ và trả một phần, đưa các ô nhập vào mục thu gọn “Phân bổ theo dịch vụ”; mặc định đóng, mở khi người dùng chọn hoặc xác nhận mà phân bổ còn thiếu/sai. Giữ xác nhận thực nhận của từng phương thức. Yêu cầu này thay phần phải nhập tay kể cả khi tổng hai phương thức tất toán trong mô tả trước; không bỏ kiểm tra phân bổ hoặc thay cách lưu giao dịch.

PROPOSED kỹ thuật: client tạo lineAllocations rõ ràng cho từng khoản tự động, theo thứ tự dòng mà backend đang dùng (bỏ dòng buổi được phản chiếu) và thứ tự phương thức trên form (tiền mặt rồi chuyển khoản). Mỗi nguồn lần lượt dùng số dư chưa được nguồn trước thanh toán; không chia đều/theo tỷ lệ, không đổi amount người dùng nhập. Chỉ áp dụng khi một dòng còn nợ hoặc tổng thu bằng công nợ, dữ liệu dòng/tổng/paid khớp. Thu một phần nhiều dòng vẫn dùng resolve/apply hiện có; thiếu hoặc vượt phân bổ mở mục để sửa và không gửi request. Hóa đơn legacy giữ thu theo tổng, dữ liệu lệch bị chặn đối soát. Backend, quyền, transaction, idempotency và lưu Payment/CashEntry không đổi.

## Thanh toán theo tổng hóa đơn — 05/11/2026 (ưu tiên mới nhất)

CONFIRMED theo yêu cầu mới nhất: loại bỏ toàn bộ phân bổ tiền theo dòng khi thu tiền hóa đơn. Mục này thay thế quy tắc phân bổ theo lineId và mục rút gọn/tự phân bổ trước đây. Một hoặc hai phương thức có số tiền dương được lưu riêng theo hóa đơn; tổng đã trả/còn nợ dựa Invoice.paid và Invoice.total, không yêu cầu khớp paid ở từng dòng. Giữ xác nhận thực nhận từng phương thức, cùng spa/khách/phân công, tài khoản active, sổ ngày, transaction tuần tự, idempotency/audit và cấm thu vượt nợ. Không thay chính sách hoa hồng, hoàn tiền hoặc thay thế chứng từ V1.

PROPOSED kỹ thuật: payment/splitPayment, áp cọc allocate và dùng thẻ redeemCashCard (kể cả inline/thu thêm) chỉ cập nhật tổng paid và ledger nguồn hiện có; không cập nhật line.paid hoặc tạo lineAllocations mới. Áp cọc/thẻ giữ bản chất không phải thu tiền mới, chỉ phần thu thêm tạo phiếu thu. Giao diện xóa hẳn các ô/mục/hướng dẫn và helper tạo phân bổ theo dịch vụ, không chặn thanh toán vì lineId/paid lịch sử thiếu hoặc lệch tổng.

Giữ nguyên field và bản ghi lineAllocations/line.paid lịch sử. Khoản mới không có phân bổ khi đảo chỉ giảm tổng hóa đơn. Đảo một khoản cũ có phân bổ vẫn áp dụng đúng phân bổ gốc và cập nhật số dư lịch sử trong transaction theo quyền hiện có, không đòi sum(line.paid)=Invoice.paid vì có thể có thu mới theo tổng; không thay mảng phân bổ gốc hoặc phân phối lại khoản thu mới. Dữ liệu lịch sử không hợp lệ vẫn bị chặn khi đảo để đối soát, không tự bịa phân bổ.

## Lặp dịch vụ trong giỏ thu ngân — 05/11/2026 (ưu tiên mới nhất)

CONFIRMED: mỗi lần thêm một dịch vụ là một lượt riêng, kể cả serviceId hoặc kỹ thuật viên giống nhau. Lượt khác kỹ thuật viên/giá/thông tin thực hiện không được gộp khi lưu hoặc tính tiền/hoa hồng. Nhân viên bỏ đúng dòng nhập nhầm trước khi lưu; các dòng khác và thông tin đã gán giữ nguyên. Yêu cầu này thay giới hạn dịch vụ lẻ không được trùng trong cùng hóa đơn ở luồng tạo serviceInvoice và dịch vụ thêm khi dùng gói. Giới hạn 30 lượt, dịch vụ/nhân viên active/cùng spa và các guard hiện có vẫn giữ.

PROPOSED kỹ thuật: serviceInvoice.items[] và invoice.additionalServices[] chấp nhận serviceId lặp, cấp lineId mới cho từng phần tử theo thứ tự gửi. InvoiceLineCommission dùng lineId/sourceId riêng, nên cùng dịch vụ/cùng người thực hiện vẫn có một ledger cho mỗi lượt. Giỏ có thể thu gọn hiển thị các lượt cùng danh mục, nhưng giữ từng occurrence/performer/giá trong array, không gom payload. Retry cùng key trả hóa đơn/ledger cũ; lỗi bất kỳ lượt nào rollback toàn bộ. Tiền thu theo Invoice.total/paid như quy tắc mới nhất, không tạo lineAllocations.


## KTV từng lượt thực hiện — 05/11/2026 (ưu tiên mới nhất)

CONFIRMED: mỗi dòng thực hiện ngay phải được chọn KTV hợp lệ; cùng dịch vụ 2–3 lần được dùng cùng hoặc khác KTV, không gộp dòng/hoa hồng. Thiếu bất kỳ dòng nào chặn toàn thao tác, thông báo số dòng và tên. Giá 0 không miễn yêu cầu này. Người tạo/người ghi nhận không phải KTV dự phòng. Thay mô tả KTV tùy chọn của các luồng ghi dịch vụ/buổi và mặc định nhân viên phiên ở BR ký buổi trước đây. Không yêu cầu KTV khi bán gói để dùng sau, bán sản phẩm, hoặc tạo hóa đơn dịch vụ chưa thực hiện.

PROPOSED kỹ thuật: serviceInvoice.items và invoice.additionalServices khi ghi buổi phải có performerId mỗi lượt; invoice.treatments phải chọn performerId từng lượt, không bù từ invoice.staffId. invoice đơn không có buổi và không staffId vẫn tạo chứng từ trước làm, chưa performedAt/ledger thực hiện; nếu chọn staffId tường minh thì xác nhận thực hiện như hiện có. Payload legacy một treatmentId dùng staffId đã chọn cho đúng một buổi. use yêu cầu staffId tường minh (hoặc từng sessions[]/staffId chung được chọn); không lấy actor.id. Lịch đã được giao KTV giữ nguồn phân công đó khi xác nhận hoàn thành. Backend kiểm active/role/cùng spa và quyền chọn người khác, transaction tuần tự, idempotency/audit; thiếu KTV rollback toàn giỏ. Không thay dữ liệu lịch sử thiếu KTV, quy tắc hoa hồng hoặc thu tiền cấp hóa đơn.


## BR-TRT-EDIT-001 — OWNER sửa gói khách — 06/11/2026

CONFIRMED theo yêu cầu mới nhất: OWNER thấy và thực hiện Sửa gói trong hồ sơ khách; kể cả gói đã dùng/hóa đơn đã trả đủ. Bắt đối chiếu trước/sau và lý do. Chỉ thay quyền lợi hiện hành cho buổi chưa dùng; giữ nguyên buổi đã làm, ngày, KTV, chữ ký, chứng từ, khoản thu và hoa hồng lịch sử. Không thu/hoàn tiền/xóa bản gốc. Tổng mới >= đã dùng; còn lại = tổng mới − đã dùng. Audit trước/sau, người sửa, thời điểm, lý do cùng transaction/idempotency. Ngoại lệ này thay hạn chế cũ trong đúng luồng sửa gói riêng; không đổi updateInvoice hay quyền STAFF/cashier. BR-OPEN-008 về định giá đổi dịch vụ vẫn OPEN.

PROPOSED kỹ thuật đã triển khai: giữ loại SESSIONS/TIME, mỗi Treatment một serviceId. Kiểm phiên bản updatedAt, active OWNER, spa/khách của mọi tham chiếu; chặn gói/chứng từ CANCELLED. Dịch vụ mới phải active, cho giữ dịch vụ cũ đã ngừng. Đã dùng = max(TreatmentUse count, usedSessions, totalSessions − remaining) cho gói buổi thường. TIME/chuyển sổ chỉ max(count, usedSessions), không suy ra sử dụng trước chuyển đổi. Tổng mới của gói chuyển sổ tính từ lúc chuyển sổ; giữ openingRemaining nguồn, usedSessions và số thứ tự buổi. Gói buổi hết dư thành COMPLETED, thêm dư mở ACTIVE; PAUSED giữ bảo lưu kể cả dư 0, mở lại vẫn thao tác riêng. TIME giữ trạng thái/bộ đếm, bắt số tháng và ngày đầu/cuối hợp lệ; ngày cuối nhập rõ ràng, không tự cộng ngày khi đổi tháng. Ngày hai đầu tính bao gồm theo rule hiện hành. Không sửa lịch hẹn đã đặt; lần dùng tiếp theo đọc Treatment hiện hành. Transaction Control tuần tự rollback cả gói/audit/idempotency; không cần mở sổ vì không ghi tài chính.

Bổ sung PROPOSED kỹ thuật: hai giao diện preview nạp số TreatmentUse thật và dùng cùng treatmentEditRights với backend; payload expectedUseCount được kiểm tra lại trong transaction, thay đổi sau preview trả 409. Khi ghi buổi, quyền lợi hữu hạn không vượt tổng trừ lượt dùng lịch sử dù counter remaining cũ còn dương. Gói sau VOID chỉ tiếp tục đặt lịch/thu ngân/ghi buổi nếu retainedAfterVoid=true và quyền lợi vẫn còn.


Bổ sung 06/11/2026 (CONFIRMED theo yêu cầu người dùng): trang Gói của khách thêm mục Sửa gói trong menu Thao tác từng dòng, chỉ OWNER. Giữ điểm vào trong hồ sơ khách; cả hai dùng chung TreatmentEdit và action updateCustomerTreatment, cùng đối chiếu/lý do/audit trước sau. Sau lưu tải lại danh sách; không thêm điều kiện chặn gói đã dùng/đã thu đủ hoặc thay đổi quy tắc tài chính. PROPOSED kỹ thuật: điểm vào danh sách mở dialog ngoài menu để menu đóng không làm mất form. Không đổi schema/API/quyền backend.
