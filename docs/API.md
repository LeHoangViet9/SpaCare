# API nội bộ

## Điều chỉnh tiền đầu ngày — 14/12/2026

`POST /api/operations` action `adjustDayOpening`, bắt buộc `Idempotency-Key`; strict data `{id,day,expectedOpening,opening,reason}`. Chỉ OWNER đang active trong spa phiên; ID/ngày phải khớp một `Day` cùng spa ở trạng thái `OPEN`, ngày không ở tương lai. Tiền là số nguyên VNĐ không âm, tối đa `MAX_MONEY`; lý do sau trim không rỗng (tối đa 500 ký tự). `expectedOpening` phải bằng giá trị hiện tại, nếu stale trả 409 để tránh ghi đè. Sổ CLOSED phải được OWNER mở lại qua action `reopenDay` trước; action này không tự mở sổ.

Thành công trả `{id,message}` và trong cùng transaction cập nhật duy nhất `Day.opening`, Audit (`targetId=Day ID`, `actorId`, timestamps, `details.dayId/before/after/reason/adjustedAt`) cùng Idempotency. Không ghi CashEntry hoặc chạm dữ liệu hóa đơn/công nợ/cọc. Workspace ngày mở tính lại `liveExpected` từ opening và CashEntry hợp lệ. Không thay đổi API/model schema hoặc index.

GET workspace Tổng quan giữ contract hiện có; thẻ OWNER **Chi** dùng `totals.outflow`, tổng CashEntry OUT hợp lệ của ngày `spaDay()` theo UTC+7 và cùng quy tắc `cashFlowMatch` của report/sổ quỹ. Không thay đổi dữ liệu cọc.

## CORRECT/VOID và hoàn bù TreatmentUse — 08/12/2026

`previewInvoiceAdjustment` / `applyInvoiceAdjustment` tiếp tục là luồng CORRECT/VOID duy nhất. OWNER được xác minh tại server trong transaction; giữ expectedUpdatedAt, previewToken, idempotency, spa scope, sổ ngày, audit và các guard payroll/ledger hiện có. CORRECT content cho phép `customerId` mới trong cùng spa chỉ khi mọi tham chiếu có thể chuyển an toàn; backend chặn khoản thu, lịch, lượt dùng, hoa hồng, quà, kho, opening balance/chuyển sổ và chuỗi chứng từ chưa đối soát. Hợp lệ thì `Invoice` và Treatment chưa dùng chuyển khách cùng transaction.

VOID nhận bổ sung `returnUseIds?: ObjectId[1..100]` (không trùng) và `unperformedConfirmed?: true`. Nếu có lượt, bắt buộc confirmation literal true và lý do VOID hiện có không rỗng. `GET /api/invoices/:id` cho OWNER trả `returnUseCandidates[]` với session number, package name, eligibility và blockedReason. Candidate cần hóa đơn SESSION liên kết chính xác cùng spa đã CANCELLED, không có bằng chứng thực hiện/ảnh hưởng tiền/lịch còn hiệu lực/ledger hoa hồng. Preview và apply đều kiểm tra lại các điều kiện này trong transaction; evidence liên kết tham gia preview token để chặn preview cũ. Thiếu hóa đơn, sai spa hoặc dữ liệu không đầy đủ trả lý do đối soát.

J1 — theo OWNER: các TreatmentUse do luồng hiện tại tạo đều là lượt đã ghi nhận thực hiện; API chặn restoration cho mọi TreatmentUse hiện có, kể cả OWNER xác nhận và invoice/appointment đã CANCELLED. Appointment evidence được đối chiếu cùng spa, treatment, customer, service và Audit hủy có lý do khớp. Không có candidate restoration hiện hành được phép apply; cần đối soát riêng.

Apply đọc tuần tự mọi TreatmentUse và TreatmentUseAdjustment của gói, xác minh nguồn/quota/counter/lịch sử liên tục, hóa đơn SESSION, evidence, appointment, tài chính và commission trong transaction; mỗi lượt chỉ được hoàn một lần theo unique index `(spaId,treatmentUseId)`. Counter chỉ được cập nhật sau kiểm tra; TIME dùng `usedSessions`, SESSIONS dùng `remaining` (và `usedSessions` nếu có). Tạo TreatmentUse mới cũng bị chặn khi counter/quota nền không khớp lịch sử; không tự đánh số/sửa dữ liệu cũ. Báo cáo nhân viên trừ đúng adjustment hợp lệ cùng spa, đúng liên kết và actor; adjustment sai hoặc trùng không trừ. Thiếu nền hoặc mismatch trả 409 tiếng Việt kèm lý do, không ghi một phần. Retry cùng key trả kết quả cũ; key mới/VOID lần nữa không hoàn lượt trùng. STAFF/role khác bị từ chối.

Action `treatment` chỉ tạo gói có `totalSessions` và server lưu `packageType=SESSIONS`; hồ sơ lịch sử thiếu loại gói không được tự backfill.

## Hóa đơn nhập trễ và lương tự cập nhật — 01/12/2026 (cập nhật 02/12/2026)

Không đổi payload/quyền/session. invoice/serviceInvoice/productInvoice/sellPackage/checkout tiếp tục nhận issuedOn; doanh thu và hoa hồng hóa đơn dùng ngày này theo contract Invoice.createdAt, không dùng recordedAt hoặc ngày thu. Khoản hoa hồng mới và các ledger chưa thuộc snapshot chốt lương luôn ghi `earnedAt` theo tháng của ngày hóa đơn, không tự nhảy sang tháng sau chỉ vì tồn tại Payroll `APPROVED`/`PAID` trong tháng. correctInvoiceDate, updateInvoice và applyInvoiceAdjustment chuyển kỳ ledger chưa chốt và tính lại DRAFT trong transaction, retry không thêm ledger; audit ghi trước/sau kỳ. Preview điều chỉnh đưa commissionPeriods vào dependency token. Không tự đổi ngày Payment/CashEntry/StockMovement/performedAt. Cờ adjustPaymentDates riêng của luồng sửa ngày thu đã có không được tự bật để chuyển kỳ hoa hồng.

GET payroll trả NOT_CREATED, DRAFT và các bản ghi Payroll cũ không có bằng chứng ledger snapshot với số liệu tính động theo ledger mới nhất từ `earnedAt` (chưa cài baseSalary ở NOT_CREATED thì tổng vẫn null), salarySummary dùng cùng projection trên toàn bộ nhân viên được phép trước phân trang. Không ghi hoặc xóa dữ liệu cũ khi GET. UI tự tải lại khi focus/trở lại tab và mỗi 30 giây khi hiển thị. approvePayroll tự làm mới nguồn DRAFT trong transaction, vẫn kiểm expectedTotal hiện tại, ngày nghỉ và quyền sở hữu ledger; không cần savePayroll chỉ để làm mới hoa hồng. Giữ thưởng/khấu trừ/tạm ứng và createdAt. Snapshot đã chốt thực sự (`APPROVED`/`PAID` có gắn ledger `payrollId`, hoặc có ID trong `*CommissionIds`, hoặc duyệt/chi hợp lệ cho kỳ 0 hoa hồng) chỉ đọc snapshot; đổi tháng/hủy/sửa nội dung/thay tư vấn chạm vào ledger đã chốt trả 409 cần đối soát, không khóa toàn bộ nhân viên/tháng chỉ vì trạng thái `Payroll`. Bút toán bù của riêng ledger đã thực sự chốt đi sau các kỳ có snapshot chốt thực tế. [Chi tiết và giới hạn](INVOICE_BUSINESS_DATE.md).

## Origin trên Vercel Preview — 01/12/2026

PROPOSED kỹ thuật: mọi endpoint dùng `checkOrigin`, gồm `POST /api/auth/login` và đăng nhập nền tảng, tiếp tục yêu cầu Origin tường minh trước xác thực/DB. Ngoài origin của `APP_ORIGIN`, chỉ khi `VERCEL=1` và `VERCEL_ENV=preview` mới chấp nhận chính xác HTTPS origin từ `VERCEL_URL` và `VERCEL_BRANCH_URL`. Đây là hostname do deployment cấu hình, không có scheme/port/path/credentials/wildcard. Production/local chỉ dùng `APP_ORIGIN` như trước. Không lấy allowlist từ Host, X-Forwarded-Host, Referer hoặc request URL. Origin thiếu/null/khác danh sách trả 403; cấu hình không hợp lệ không tạo origin được phép. Xem [hướng dẫn Preview](PREVIEW_ORIGIN.md).

## Quản trị/nhập Excel — 01/12/2026

Tất cả route sau xác thực session PLATFORM_ADMIN và admin hoạt động; no-store. GET `/api/platform/overview` trả thống kê spa thật/hoạt động gần đây; GET `/api/platform/spas/[spaId]` trả metadata, counts tenant, OWNER đã lọc và lịch sử audit/lô nhập, không dữ liệu tài chính hay credentials. Danh sách spa hiện có bổ sung createdAt và page đã giới hạn theo tổng thực.

GET `/api/platform/spas/[spaId]/imports?kind=CUSTOMERS|SERVICES|PRODUCTS` tải mẫu trống. POST cùng URL multipart với file `.xlsx`, mode inspect hoặc preview; preview thêm options JSON `{kind,sheet,mapping,policy}` (mapping field → chữ cột). Origin/session/target kiểm trước đọc upload; inspect trả metadata sheet/cột, preview trả batch ID/token, expiry, counts và dòng đã kiểm. Chỉ lưu staging, không tạo dữ liệu tenant.

POST `/api/platform/imports/[batchId]/commit` chỉ nhận `{previewToken,confirmedSpaName}` strict; target từ lô server thuộc actor, không nhận spaId. Lỗi/trùng ERROR chặn cả lô, thay đổi so preview/hết hạn/tạm ngưng trả 409, thiếu index 503, vượt dung lượng 413. Thành công trả counts/mã lô; retry cùng lô không nhân đôi. Không có endpoint cập nhật/rollback. [Định dạng, validation và giới hạn](PLATFORM_DATA_IMPORT.md).

## Người bán và KTV theo dòng — 30/11/2026

productInvoice.items / serviceInvoice.additionalProducts / invoice.additionalProducts nhận productSellerId cho từng dòng; root productSellerId chỉ là tương thích client một người cũ. Form Thu ngân mới gửi từng dòng. Thiếu cả hai bị từ chối; không tự lấy actor làm người bán. Sửa hóa đơn nhận content.productItems[].productSellerId qua preview/applyInvoiceAdjustment hiện có, không nhận tên/tỷ lệ client. Backend giữ kiểm active/role/cashier/same spa; snapshot tên từ DB và bút toán bù từng người; không sửa ledger/lương đã chốt.

serviceInvoice.items / invoice.additionalServices nhận performerIds[] có thứ tự, ID duy nhất, đồng thời giữ performerId là người đầu. invoice dịch vụ lẻ cũng nhận performerIds[] và staffId chính; gửi hai trường mâu thuẫn bị từ chối. Sửa hóa đơn nhận content.serviceItems[].performerIds, performerId chính; giữ guard nguồn/lương hiện có. GET chi tiết trả đủ IDs/names và performerName ghép tên để UI/PDF tương thích. Hoa hồng chỉ ghi cho KTV đầu; quỹ sản phẩm một lần, phân bổ theo quy tắc BR-INVOICE-LINE-PEOPLE. DRAFT tự tính lại trong cùng transaction; APPROVED/PAID không đổi.

## Khách không có điện thoại và tự tính lương nháp — 30/11/2026

`customer` / `updateCustomer` nhận phone tùy chọn; thiếu, `""` và toàn khoảng trắng được lưu như không có phone (khi sửa thì xóa giá trị phone). Có số giữ chuẩn hóa/validation và trả 409 nếu trùng khách khác cùng spa. Không đổi API đăng nhập hoặc đăng ký/đặt lịch công khai. Mutation tạo/bán/thu tiền/đảo/điều chỉnh hoa hồng tự tính lại Payroll DRAFT trong cùng transaction và ghi audit; API GET payroll không ghi. Duyệt tiếp tục kiểm expectedTotal, quyền và nguồn ledger; APPROVED/PAID giữ nguyên. Tổng lương âm vẫn cần chủ spa đối soát theo guard hiện hành.

Auto-refresh chỉ sửa field tính toán của DRAFT; giữ `_id`/spaId/createdAt và để Mongoose quản lý updatedAt. Payload/HTTP/quyền không thay đổi; không cho client hoặc snapshot nội bộ ghi đè field hệ thống khi tính lại.

Thay tư vấn `replacePackageAdvisor` cũng tự tính DRAFT trong transaction: thành công có snapshot ledger/tổng tiền mới và needsRecalculation=false; không cần gọi savePayroll trước approvePayroll. Nếu tổng âm vẫn giữ dấu cần đối soát. Tổng tiền cũ bị từ chối dù cờ đã false; duyệt tiếp tục kiểm tập ledger và attendanceDigest. Không thay payload hoặc khóa APPROVED/PAID.

## Quản trị nền tảng — 30/11/2026

PROPOSED kỹ thuật theo BR-PLATFORM-SPA-001 CONFIRMED:

- `/platform` kiểm tra session nền tảng và active PLATFORM_ADMIN ở server. `/platform/login` chỉ là form đăng nhập, không có đăng ký.
- POST `/api/platform/login` strict `{email,password}`, throttle riêng, cookie HttpOnly/SameSite=Strict/secure trong Production, hạn 1 giờ. Không nhận role/spaId; không dùng cookie tenant. POST `/api/platform/logout` thu hồi phiên nền tảng hiện tại.
- Chẩn đoán đăng nhập: khi một giai đoạn thất bại, log `platform.login.stage_failed` chỉ có `event`, `stage`, `code`. Stage thuộc danh sách cố định `check_origin`, `connect_db`, `verify_login_attempt_indexes`, `write_login_attempt`, `find_platform_admin`, `verify_password`, `create_platform_session` (gồm transaction và kiểm lại admin). Code được ánh xạ sang hằng cho phép; lỗi không nhận diện dùng `UNEXPECTED_ERROR`. Không log email, mật khẩu, hash, URI, cookie/token, message/stack/cause hoặc đối tượng lỗi. Thiếu index LoginAttempt trả 503 trước khi ghi bộ đếm; request không tự tạo index. Giữ nguyên `request.failed`, phản hồi và mã HTTP; không ghi log thành công hoặc thay validation/throttle/quyền. Validation đầu vào, write-freeze và ghi cookie nằm ngoài các giai đoạn này.
- GET `/api/platform/spas?search=&status=all|active|suspended&page=1`: active PLATFORM_ADMIN, 20 spa/trang, owners chỉ name/email/phone/active/id/spaId/updatedAt. Không có passwordHash/credentialHash/token/salary. Phản hồi no-store/private.
- POST cùng endpoint: Origin hợp lệ, session nền tảng, strict `{action,data}` và Idempotency-Key 16–100 ký tự chữ/số/gạch nối. createSpa `{name,slug,publicEnabled,owner:{name,email?,phone?,password}}`; owner cần ít nhất email/phone, password 12–128 ký tự. Server luôn gán OWNER/active/cashier=false/spaId mới, tạo Control trong cùng transaction.
- updateSpa `{spaId,name,slug,publicEnabled}`; setSpaStatus `{spaId,active}`; updateOwner `{spaId,ownerId,name,email?,phone?,expectedUpdatedAt}` (strict, có active trả 400); setOwnerStatus `{spaId,ownerId,active,expectedUpdatedAt}`; revokeOwnerSessions `{spaId,ownerId}`. Hai lệnh sửa OWNER đều kiểm phiên bản, cũ trả 409 và không ghi gì. target spa được PLATFORM_ADMIN chọn tường minh; ownerId luôn truy vấn kèm spaId và role OWNER. Mọi lần sửa OWNER đều thu hồi phiên người này, suspend thu hồi mọi phiên của spa và chuyển event PENDING sang SKIPPED. Không có DELETE, đổi role hoặc chuyển tenant.
- createSpa idempotency v2: fingerprint chỉ metadata không có password; retry so mật khẩu với credentialHash scrypt salted select:false. Đổi mật khẩu cùng key hoặc request legacy trả 409. Không log/trả credentialHash hoặc đưa vào audit.
- Managed image URL mới `/api/product-images/v2/:id`; URL cũ dùng chung guard khi request tới server. V2/legacy chỉ cho nhân viên cùng spa active hoặc sản phẩm active gắn ảnh của spa public đã cấu hình. Cả hai trả no-store/private. URL cũ đã cache vẫn cần purge/invalidate trước khi tuyên bố thu hồi ảnh.
- Mọi thao tác ghi revalidate PLATFORM_ADMIN từ DB, audit whitelist cùng transaction và chống retry ghi trùng. 401 thiếu/hết phiên, 403 sai quyền/inactive/suspend, 400 payload, 404 sai target/owner khác spa, 409 trùng/stale retry, 503 thiếu index bắt buộc. Không trả driver error/bí mật.

Đăng nhập tenant nay khóa Control, kiểm Spa active và User hiện tại trước tạo Session; actor/maybeActor kiểm Spa active ở mỗi request. Public legacy `/`, `/services`, `/services/:id`, `/products`, `/booking` chỉ đọc PUBLIC_SPA_ID được cấu hình tường minh và spa active/publicEnabled=true; không còn fallback spa đầu tiên hoặc trộn danh mục. Public booking xác nhận spa của dịch vụ đang active/publicEnabled sau Control lock. Ảnh chỉ trả cho nhân viên cùng spa hoặc sản phẩm active của spa công khai đã cấu hình; Cache-Control no-store/private. Runbook nêu giới hạn cache ảnh cũ và URL theo slug.

## Bán hàng phát sinh khi kỳ lương đã chốt — 29/11/2026

PROPOSED kỹ thuật: payment/allocate/refundPackage/reversal giữ payload/quyền hiện hành; earnedAt của delta hoa hồng bán gói một/nhiều người và sản phẩm mới đi vào kỳ lương đầu tiên còn mở của người hưởng. Không đổi CashEntry.day hoặc số tiền thực thu/hoàn, không sửa payroll APPROVED/PAID. API đọc/xuất hoa hồng tiếp tục lọc tháng earnedAt. Không tự di chuyển bút toán cũ.

## Revision khi đối soát số đã trả sau hoàn — 29/11/2026

PROPOSED kỹ thuật: applyInvoiceAdjustment CORRECT phải tăng financialRevision nếu đối soát làm đổi paid hoặc adjustmentCredit, kể cả total không đổi và content chỉ có metadata. payment/allocate và lần điều chỉnh tiếp theo dùng paid sau hoàn của revision này, không trừ refunded hai lần. Không đổi payload/endpoint/quyền hoặc tạo giao dịch tiền ngoài luồng hiện hành.

## productSellerId bắt buộc khi bán sản phẩm — 29/11/2026

PROPOSED contract theo BR-PRODUCT-SELLER-001 CONFIRMED: sellProduct/productInvoice nhận productSellerId; serviceInvoice/invoice nhận cùng field khi additionalProducts có phần tử. checkout đặt productSellerId trong data của action con chứa sản phẩm, không dùng sellerId của gói hoặc staffId KTV. Field là ObjectId, parse optional để không đổi hóa đơn không có sản phẩm; backend bắt buộc lúc bán/thêm sản phẩm và không có fallback người đăng nhập. UI chỉ mặc định chính mình cho STAFF, OWNER phải chọn.

Trong transaction, actor vẫn được kiểm active/role/cashier từ DB; chỉ OWNER/cashier hoặc chính mình được chọn người hưởng, không mở rộng quyền action. User đích phải cùng spa, active=true, role OWNER/STAFF; thiếu lựa chọn trả 400, ID sai định dạng trả validation 400, tham chiếu khác spa/không tồn tại 404, inactive/sai role 409 và thiếu quyền 403. Lỗi rollback hóa đơn/kho/quyền lợi/ledger/audit cùng giao dịch; retry cùng key/người bán trả kết quả cũ, đổi người bán cùng key trả 409. Không nhận productSellerName/rate từ client để lưu/tính; snapshot tên lấy User, rate cố định 5. Các action payment/allocate/reversal không đổi người bán hóa đơn đã lưu.

## Hoa hồng sản phẩm — 29/11/2026

PROPOSED contract thực hiện BR-PRODUCT-COMMISSION-001: không thêm field tỷ lệ/người hưởng từ client. sellProduct/productInvoice, serviceInvoice.additionalProducts, invoice.additionalProducts khi dùng gói và checkout hiện có tự snapshot người bán từ tài khoản active cùng spa của transaction. payment/splitPayment/allocate và thao tác đảo đồng bộ ledger PRODUCT_SALE theo thực thu cộng dồn; không thêm lineAllocations hoặc sửa paid theo dòng.

GET payroll view=commission trả category=PRODUCT_SALE, productItems[] snapshot, staffName, rate=5, productReceived và amount (có thể âm). summary.saleCommission là tổng bán gói + sản phẩm; summary.packageCommission/productCommission là từng phần. Salary dùng saleCommissionTotal/saleCommissionIds hiện có. STAFF chỉ đọc của mình, OWNER trong spa; OWNER hưởng hoa hồng khi bán nhưng không tham gia lương. Export hoa hồng và báo cáo nhân viên/CSV bao gồm sản phẩm trong tổng bán hàng, chi tiết bảng kê có nhãn riêng.

previewInvoiceAdjustment/applyInvoiceAdjustment hiện có thêm commissionChanges.category=PRODUCT_SALE với snapshot sản phẩm/IDs nguồn khi cần bù. VOID đưa target về 0; CORRECT đối chiếu số tiền/phần sản phẩm sau sửa, ledger bù vào kỳ chưa chốt, nháp cần cập nhật. refundInvoiceAdjustment chỉ hoàn credit đã loại khỏi cơ sở hoa hồng, không trừ lần hai. Giữ giới hạn hiện có cho hóa đơn hỗn hợp có gói khi sửa tiền/nội dung; không tạo API hoàn sản phẩm riêng. Transaction/Control/idempotency/audit, active account và spa scope giữ nguyên.

## Ghi nhận dùng gói theo khách đứng tên — 13/11/2026 (ưu tiên mới nhất)

Contract PROPOSED kỹ thuật thực hiện BR-TRT-OWNER-USE-001 CONFIRMED, use nhận treatmentId, staffId?, signature?, remainingBefore?, appointmentId? và sessions[] theo cấu trúc hiện có đã bỏ recipientCustomerId/recipientName/recipientPhone. invoice.treatments[] chỉ nhận treatmentId/remainingBefore/performerId?/signature?. completeTreatmentAppointment.treatments[] chỉ nhận treatmentId/remainingBefore?/signature?. use/sessions[] strict từ chối dữ liệu người nhận đã bỏ; invoice.treatments[] và completeTreatmentAppointment.treatments[] loại field dư theo validation hiện có. Client không gửi isShared hoặc danh tính chủ gói để thay nguồn backend.

Các action mới lấy chủ gói từ Treatment đã kiểm tra cùng spa và đối chiếu khách hóa đơn/lịch hẹn. Không thay quyền, khoản tiền, thời điểm/KTV hoặc response hiện có. GET đọc lịch sử tiếp tục trả các field người nhận đã lưu khi reader hiện hành có hỗ trợ. Nội dung này thay hợp đồng người nhận riêng ở phần API ngày 01/11/2026 bên dưới.

## Số buổi gói trên bản in — 13/11/2026

PROPOSED kỹ thuật thực hiện BR-INV-PACKAGE-PRINT-001, GET /api/invoices/:id/export tiếp tục kiểm quyền và phạm vi hóa đơn qua readInvoice. Projection in bổ sung số thứ tự buổi, tổng buổi và số dư ngay trong ô nội dung dòng gói hoặc lượt gói. Backend đọc Treatment cùng spa/khách và TreatmentUse thuộc các gói đã liên kết. Đây là dữ liệu đọc lúc xuất, không thêm payload ghi hoặc trường lưu trên hóa đơn. GET chi tiết và phân trang chữ ký tiếp tục dùng hợp đồng hiện có.

Bổ sung theo yêu cầu TIME mới nhất, export vẫn dùng cùng endpoint và quyền đọc. Dòng TIME hiển thị số thứ tự đã lưu của lượt liên kết; chỉ thêm tổng/còn lại khi Treatment.totalSessions hợp lệ. TIME chưa có lượt và không có quota không hiện số dư buổi. Không thêm field input, endpoint hoặc mutation.

Chuẩn hóa export để số lượt chỉ xuất hiện một lần, lấy tên riêng từ dữ liệu gói/lượt đã lưu và số thứ tự từ sessionNumber. TIME không giới hạn in “Tên gói · Buổi X”; gói có tổng in một dòng “Buổi X/Y · Còn lại: Z buổi”. Giữ KTV và nội dung tiền hiện có; payload ghi và dữ liệu lịch sử không đổi.

## Gỡ chương trình giảm giá theo ngày — 11/11/2026 (ưu tiên mới nhất)

Contract PROPOSED kỹ thuật thực hiện BR-DISCOUNT-PROGRAM-RETIRED-001 CONFIRMED: gỡ GET /api/discount-programs và section discount_programs. POST operations không còn saveDiscountProgram/setDiscountProgramStatus/deleteDiscountProgram, trả lỗi thao tác không hợp lệ. Payload discountProgram cũ không còn được xử lý hoặc dùng để chọn chương trình; trường dư vẫn theo cơ chế parse hiện có, không tạo snapshot chương trình.

Các action tạo hóa đơn/checkout giữ discount?: {type:AMOUNT|PERCENT,value:number} thủ công và kiểm tra hiện có; completeAppointment không tra chương trình. GET invoice, báo cáo, PDF vẫn trả/hiển thị snapshot chương trình cũ; không tính lại total/paid/nợ hay thay lịch sử. API hạn thanh toán, KTV và thanh toán giữ nguyên.

## [Lịch sử — đã được thay thế] Chương trình giảm giá theo ngày — 11/11/2026

Contract PROPOSED kỹ thuật thực hiện BR-DISCOUNT-PROGRAM-001 CONFIRMED:

- GET /api/discount-programs?manage=1&page=1: chỉ OWNER; phân trang 20, rows/total/page/today, sort startsOn/_id giảm. STAFF kể cả cashier nhận 403. Workspace /workspace/discount_programs nằm trong Quản trị và chỉ OWNER truy cập.
- GET /api/discount-programs?day=YYYY-MM-DD: OWNER/STAFF active cùng spa được xem chương trình áp dụng để preview bán/hoàn thành lịch; không có chức năng quản lý. Ngày mặc định hôm nay Việt Nam; trả {program,day}, program=null khi không hiệu lực, 409 khi nhiều chương trình bật cùng ngày. Private/no-store. STAFF không được dùng endpoint này để sửa cấu hình hoặc xem danh sách quản lý.
- POST operations saveDiscountProgram {id?,expectedUpdatedAt?,name,startsOn,endsOn,percent,enabled,confirmedRunning?}; tạo mới không id, sửa có id/phiên bản. setDiscountProgramStatus {id,expectedUpdatedAt,enabled,confirmedRunning?}. Strict objects, ngày thực, phần trăm nguyên 0–100. Chỉ active OWNER từ DB; ID cùng spa, thiếu nguồn 404, stale/overlap/thiếu xác nhận đang chạy 409; audit, transaction/idempotency/Control như action khác.
- POST /api/operations với action=deleteDiscountProgram và data={id,expectedUpdatedAt,confirmDelete:true}; strict object, Idempotency-Key bắt buộc như các operation. Chỉ active OWNER cùng spa; STAFF 403, nguồn khác spa/không tồn tại 404, phiên bản cũ hoặc từng áp dụng 409. Kiểm Invoice hiện tại/lịch sử, InvoiceAdjustment và audit invoiceDiscount trong Control transaction; đã dùng trả hướng dẫn tắt. Thành công theo envelope operation hiện có, audit before đầy đủ/after=null, retry cùng key không xóa/audit lần hai. Không thêm HTTP DELETE hoặc sửa API hóa đơn.
- Payload tạo mới hiện có thêm discountProgram?: {id,updatedAt}|null, chỉ để đối chiếu preview; không tin client cho tỷ lệ/tên/số giảm. Backend chọn theo ngày hóa đơn thực lưu (kể cả issuedOn), áp trước cashCard/payments và sau ráp giỏ. Có chương trình thì không nhận discount thủ công; snapshot lấy backend. Nguồn khác preview trả 409; UI yêu cầu tải lại. Checkout gửi ở cấp ngoài, không trong action con. completeAppointment hỗ trợ preview chương trình khi tạo hóa đơn mới, không thêm giảm thủ công vào luồng này, không sửa hóa đơn đã liên kết.

GET invoice và báo cáo giữ discount snapshot; báo cáo Hóa đơn & doanh số hiện tên/phần trăm/số giảm trong nội dung từng hóa đơn. Aggregate doanh số/nợ giữ total/paid sau giảm, dòng tiền từ CashEntry; không cộng chương trình như doanh thu hoặc khoản chi mới. Điều chỉnh hóa đơn không nhận programme mới, không sửa snapshot giảm cũ.

## Hạn thanh toán tạo mới/hiển thị — 11/11/2026

Theo BR-INV-DEADLINE-001 CONFIRMED: invoice/serviceInvoice/productInvoice/sellProduct/sellPackage/completeAppointment nhận dueDate? YYYY-MM-DD, kiểm ngày lịch thực; '' chuẩn hóa undefined, không gửi/trống không tự chọn ngày. Giữ điều kiện ngày hạn gói hiện có. Checkout gửi cùng hạn trong data của các action con theo cashierActions, không thêm nguồn ngày mặc định hoặc payload thu tiền mới. Nhánh invoice dùng gói lưu dueDate trên hóa đơn mới, không sửa hạn hóa đơn mua gói nguồn.

GET invoice giữ dueDate đã lưu dù đã trả đủ; chi tiết/PDF chỉ hiện dòng hạn nếu dueDate có giá trị và total > paid, không dựa status. Content sửa vẫn nhận dueDate?: ngày|null (null xóa hạn), giữ kiểm tra quyền/phiên bản/preview/idempotency/audit và lịch sử hiện có. Không thay response tiền, giảm giá, ngày hóa đơn hoặc schema.

## Giảm giá khi tạo hóa đơn — 11/11/2026

Theo BR-INV-DISCOUNT-001 CONFIRMED; contract/làm tròn dưới đây PROPOSED kỹ thuật. invoice/serviceInvoice/sellPackage/sellProduct/productInvoice/checkout nhận discount?: {type:'AMOUNT'|'PERCENT',value:number}, object strict. AMOUNT nguyên 0–10^12, không vượt tạm tính; PERCENT nguyên 0–100. Backend tính số giảm/làm tròn VNĐ, lưu Invoice.subtotal/discount.amount/total sau giảm. Không nhận amount trong object discount. payments/cashCard áp trên tổng sau giảm trong cùng transaction/idempotency/audit. Khoản vượt nợ/thiếu xác nhận/ngày đóng tiếp tục bị chặn, rollback toàn lần tạo.

Checkout chỉ nhận discount cấp ngoài, không nhận trong actions[].data; áp một lần sau khi ráp một hóa đơn chung. Giỏ nhiều chứng từ có giảm giá trả 409, không chia giảm giá. SESSION có bán thêm được giảm phần có giá; SESSION thuần 0đ/GIFT/chuyển số dư không nhận. Các action không tạo hóa đơn từ chối field discount; content patch sửa hóa đơn tiếp tục strict và không nhận trường giảm giá. GET invoice trả snapshot đã lưu; export dùng cùng snapshot và total/paid hiện hành, gồm delta điều chỉnh nếu có. Dữ liệu cũ thiếu discount/subtotal giữ tương thích, không backfill. Retry cùng key có giảm giá khác trả 409.

## Form sửa hóa đơn thống nhất — 10/11/2026

Theo BR-INV-UNIFIED-EDIT-001 CONFIRMED; contract triển khai là PROPOSED kỹ thuật. Chi tiết chỉ có Xử lý hóa đơn → Sửa hóa đơn, tải GET /api/invoices/:id?edit=1 rồi dùng previewInvoiceAdjustment/applyInvoiceAdjustment như điểm sửa danh sách. Không thêm API hoặc gửi hai mutation độc lập cho nội dung và KTV. canCorrectPerformedServices giữ tương thích đọc, không còn tạo action UI riêng.

Payload content.serviceItems giữ key/sourceIndex/serviceId/total/performerId cho từng lượt; không gộp theo serviceId. Preview và lịch sử reconciliation.content.serviceCorrections[] thêm lineNumber?: number (1-based), chỉ hiển thị; lineId và nguồn backend vẫn quyết định dòng và ledger bù. Lịch sử cũ không có trường này vẫn hiển thị tên dịch vụ/KTV. Đối chiếu UI luôn hiện total/paid/công nợ trước-sau, delta kể cả 0 và commissionChanges (hoặc thông báo không thay đổi).

Không thay guard: correctionOnly không nhận thay giá/tổng/ngày/khoản thu cùng lần đổi danh tính đã làm; technicianOnly không đổi dịch vụ buổi gói. Chỉ dòng đủ điều kiện mới sửa giá/nội dung theo API hiện có. Giữ 403/404/409, active OWNER/spa, expectedUpdatedAt/expectedPreview/confirmed, Idempotency-Key, transaction/audit và bảo vệ payroll chốt. Chỉ đổi KTV không gửi receiptCorrections hoặc ngày thu; không tạo khoản thu/hoàn tiền.

## Báo cáo/chốt sổ theo phương thức — 09/11/2026

Theo BR-CASH-METHOD-001 CONFIRMED; contract cụ thể là PROPOSED kỹ thuật:
- GET workspace section=reports (OWNER): thêm cashIn/cashOut/bankIn/bankOut, mặc định 0 khi không có giao dịch phương thức đó; lấy từ methods đã lọc cùng spa theo CashEntry.day trong from/to bao gồm hai đầu, cùng bộ lọc giao dịch đảo với inflow/outflow. CSV Thu chi có bốn tổng này và giữ dữ liệu ngày/phương thức.
- GET workspace section=days: OPEN thêm bankIn/bankOut; giữ cashIn/cashOut/liveExpected/liveBankNet. CLOSED giữ snapshot hiện có, không ghi lại khi đọc.
- closeDay (OWNER) thêm expectedFlowPreview?: {opening,cashIn,cashOut,bankIn,bankOut}, strict object gồm đủ năm số nguyên không âm. Client hiện hành gửi object này cùng expectedPreview (tiền mặt kỳ vọng). Backend tính lại từ ledger cùng spa/đúng day trong transaction, trả 409 nếu một tổng hoặc expectedPreview khác; client tải lại và mở lại đối chiếu. Client cũ bỏ field vẫn tương thích và backend vẫn tính expected/bankNet từ nguồn hiện tại. Không tin số client để ghi tiền. counted chỉ là tiền mặt đếm thực tế, expected=opening+cashIn−cashOut, bankNet=bankIn−bankOut; giữ quyền/active session/idempotency/audit và snapshot CLOSED.

## Hợp đồng tải form sửa có KTV — 08/11/2026

PROPOSED kỹ thuật theo BR-INV-TECH-UI-001 CONFIRMED: loadInvoiceAdjustment dùng GET /api/invoices/:id?edit=1, kiểm ID hóa đơn và cấu trúc editContext (client/source/locks/catalogs). Workspace không mở form CORRECT khi phản hồi thiếu context; dialog nhận DTO cũ sẽ tải lại cùng endpoint trước khi dựng form, lỗi phải hiển thị và chưa có nút lưu. Không chế context/KTV từ dữ liệu tổng tiền. VOID giữ luồng hiện có, không buộc context nội dung.

Đính chính KTV vẫn gửi content.serviceItems với sourceIndex/key/serviceId/total gốc và performerId mới, reason/expectedUpdatedAt/expectedPreview/confirmed/Idempotency-Key hiện có. Không gửi ngày hay receiptCorrections trong chế độ correctionOnly. Backend giữ owner/spa/nguồn/commission/payroll guard; không đổi chữ ký/thời điểm/khoản thu. Preview và lịch sử GET invoice thêm reconciliation.content.serviceCorrections (có performerName trước/sau) để hiển thị rõ. Không thêm action cấp quyền hoặc bỏ guard khi API chưa có nguồn.

## [Lịch sử — quy tắc đổi khách đã được thay thế có điều kiện bởi BR-INV-CORRECT-VOID-002] Thu hẹp content theo hóa đơn đang sửa — 08/11/2026

Lịch sử: CORRECT content từng không cho đổi customerId. Theo BR-INV-CORRECT-VOID-002, đổi cùng spa nay chỉ được khi không có phụ thuộc cần chuyển/đối soát; nếu không, backend trả 409. Giới hạn serviceItems/productItems/packageItems theo loại ban đầu và các guard tiền/kho/quyền lợi vẫn giữ nguyên.

## VOID kèm đảo khoản thu nhập nhầm — 08/11/2026

PROPOSED kỹ thuật theo BR-INV-VOID-RECEIPTS-001 CONFIRMED: previewInvoiceAdjustment/applyInvoiceAdjustment thêm mistakenPaymentIds?: ObjectId[1..100] không trùng và mistakenReceiptsConfirmed?: boolean, chỉ mode VOID. Nếu confirmed=true khi apply có khoản được chọn thì bắt mistakenReceiptsConfirmed=true. Không gửi ID tương đương chỉ xác nhận mà không chọn nguồn. Payload CORRECT không nhận các trường này; VOID vẫn không nhận content/issuedOn/paid/receiptCorrections.

Không gửi mistakenPaymentIds giữ VOID cũ: bỏ nghĩa vụ, giữ tiền trực tiếp chờ xử lý; không tự đảo nguồn. Gửi danh sách thì backend tìm nguồn cùng invoice/spa/khách, đối soát trước hủy và trừ chính xác số nguồn được chọn khỏi funding. Preview trả reconciliation.mistakenReceipts {rows,books,total}; after.total/paid=0, after.adjustmentCredit phản ánh phần tiền trực tiếp còn lại. cashImpact.incoming/outgoing=0 vì REVERSAL không phải giao dịch nhận/hoàn tiền thật; directReceived trừ nguồn bị đảo. Apply ghi nguồn reversed + CashEntry REVERSAL và InvoiceAdjustment/Audit trong cùng transaction với hủy/kho/quyền lợi/hoa hồng. Idempotency-Key/expectedUpdatedAt/expectedPreview và xác nhận hiện có giữ nguyên.

CANCELLED chỉ nhận mode VOID có danh sách khoản sai còn hiệu lực; không nhận stockHandling/entitlementHandling/giftHandling để tránh xử lý lại. Không mở lại invoice, giữ thông tin lần hủy ban đầu. Nguồn legacy chưa có credit chỉ được tái đối soát trong phạm vi hẹp ghi tại BUSINESS_RULES; không suy từ cancelledTotal. GET invoice trả các payments chưa đảo để xử lý tiếp và adjustments[].reconciliation.createdReceiptReversals để tra cứu; canAdjustInvoice chỉ OWNER. Nguồn dùng chung/đã đảo/ngoài invoice, hoàn tiền/thay tư vấn, ngày thiếu/không OPEN hoặc preview cũ trả lỗi không ghi dở dang. Không hỗ trợ sửa snapshot CLOSED; cần đối soát/mở lại sổ theo quy trình hiện có.

## Sửa nội dung trong previewInvoiceAdjustment/applyInvoiceAdjustment — 08/11/2026

PROPOSED kỹ thuật theo BR-INV-CONTENT-001 CONFIRMED: CORRECT thêm content? (strict patch). Giữ các field id/expectedUpdatedAt/total/issuedOn/reason/confirmed/expectedPreview và idempotency hiện có. VOID không nhận content. Trường top-level nội dung cũ vẫn bị từ chối; không mở updateInvoice cũ để vượt đối soát.

content nhận customerId?, description?, dueDate?: ngày hoặc null, promotion?, consultantId?: ID hoặc null, participantIds?: ID[]; serviceItems?: [{key,sourceIndex?,serviceId,total,performerId?}], productItems?: [{key,sourceIndex?,productId,quantity,unitPrice}], packageItems?: [{key,sourceIndex?,templateId?,total,promotion?,totalSessions?,durationMonths?,startsOn?,expiresOn?}]. Số tiền nguyên 0–10^12, quantity dương, tối đa 30 dòng mỗi loại; references cùng spa, người hưởng/KTV mới active. participantIds rỗng chỉ được giữ nguyên nguồn rỗng, không xóa người hưởng đã có. Không nhận treatmentSessions/signature/paid/lineAllocations trong content. Ngày hết hạn không trước ngày bắt đầu.

GET /api/invoices/:id?edit=1 chỉ OWNER nhận editContext: client điền sẵn, source snapshot, catalogs cùng spa và locks theo trường/dòng; truy vấn thường/STAFF không nhận context này. Danh mục gói dùng bộ lọc bán gói hiện hành, không lọc tên. editContext dùng để tạo patch chỉ field đổi, không tin locks client khi lưu.

Preview thêm changedFields, noChanges và reconciliation.content (trước/sau có tên hiển thị, lineTotal/totalAdjustment, bù kho/quyền lợi). Apply cùng phiên bản/hash/idempotency và transaction; dependency thay đổi trả 409 yêu cầu xem lại, không ghi dở dang. No-op trả {id,noChanges:true,message}, không tạo ledger/chứng từ/audit nghiệp vụ hoặc đổi updatedAt. Thiếu nguồn/lịch sử có ràng buộc trả 409 kèm lý do ngắn. Thanh toán mới giữ action payment/splitPayment; sửa khoản thu hiện có vẫn là receiptCorrections độc lập, không tự phát sinh khi content đổi.

completeInvoiceService giữ schema/quyền cũ {id,staffId}; hỗ trợ nhiều serviceItems chưa thực hiện sau sửa, không yêu cầu serviceId tổng hợp khi từng dòng có nguồn. Giữ KTV/commission snapshot từng dòng, staffId làm fallback; xác nhận và ghi ledger trong cùng transaction, không tạo tiền. Nếu từng là nguồn gói, backend đếm TreatmentUse và kiểm quyền lợi CANCELLED/chưa dùng trước khi cho thực hiện dòng thay thế. Gói có buổi hoặc còn hiệu lực, hóa đơn phiên sử dụng gói/lịch hẹn vẫn bị chặn.

## Ngày thực nhận và thanh toán khi tạo hóa đơn — 08/11/2026

PROPOSED kỹ thuật theo nghiệp vụ CONFIRMED: payment thêm receivedOn?: YYYY-MM-DD (ngày lịch thực); splitPayment nhận trường này riêng trong mỗi phần tử payments. Không gửi vẫn ghi hôm nay cho client cũ. Ngày không hợp lệ/tương lai bị từ chối; sổ ngày nhận cùng spa phải OPEN, thiếu/đã chốt trả lỗi, không ghi sang ngày khác. Không nhận CashEntry.day trực tiếp từ client.

invoice/serviceInvoice/sellPackage/sellProduct/productInvoice/checkout thêm payments?: [{amount,method,receivedOn,receivedConfirmation:true,note?,transferReference?}]. Khi có danh sách, receivedOn bắt buộc từng khoản; 1–2 khoản dương, phương thức không trùng, tổng không vượt công nợ. Không gửi payments khi chưa thu (không tạo phiếu thu 0). Một transaction cho hóa đơn, thu, audit, kho/quyền lợi và idempotency. Retry cùng khóa trả kết quả cũ, không cộng trùng. Kết quả có paymentIds khi tạo cùng khoản thu.

Checkout chỉ nhận payments cấp ngoài, không nhận payments trong từng action con; chỉ tự thu khi kết quả có một hóa đơn chung. Giỏ nhiều hóa đơn trả 409 để người dùng thanh toán riêng, không tự chia tiền. cashCard inline và redeemCashCard thêm receivedOn? cho additionalAmount thực thu; không đổi ngày nguồn thẻ hoặc tạo CashEntry cho phần trừ thẻ. Không tự chuyển ngày khoản thu đã tồn tại khi sửa issuedOn.

## updateCustomerTreatment chọn mẫu gói — 08/11/2026

PROPOSED kỹ thuật theo nghiệp vụ CONFIRMED: input thêm templateId? (ObjectId). name/serviceId vẫn bắt buộc để đối chiếu preview nhưng phải trùng mẫu PackageTemplate đang bán có Service active/cùng spa; server không tin tên nhập tay. Sai mẫu/đã ngừng bán/tên hoặc dịch vụ lệch trả 409, tham chiếu ngoài spa trả 404. Không gửi templateId chỉ được giữ nguyên name/serviceId lịch sử và sửa quyền lợi, để tương thích dữ liệu/client cũ; không được đổi tên/dịch vụ tùy ý qua payload cũ.

Chặn đổi SESSIONS/TIME, đổi dịch vụ của gói đã dùng, chọn mẫu mới không đủ quota so với lịch sử; không bỏ expectedUpdatedAt/expectedUseCount/confirmUsedFloor, OWNER, transaction/idempotency/audit. Chọn mẫu cập nhật Treatment.templateId/name/serviceId; invoice, tiền, buổi, chữ ký giữ nguyên.

GET lịch sử khách kind=treatments chỉ OWNER nhận editablePackageTemplates từ PackageTemplate cùng spa qua bộ lọc bán gói, bên cạnh editableServices. STAFF/cashier không nhận danh mục sửa hoặc quyền sửa mới. Workspace giữ nguồn PackageTemplate hiện có; hai điểm vào Sửa gói dùng chung helper danh mục với CommercialFields và cashierCatalog, không lọc theo tên.

## Điều chỉnh từng khoản thu trong Sửa hóa đơn — 08/11/2026

PROPOSED kỹ thuật theo yêu cầu CONFIRMED: previewInvoiceAdjustment/applyInvoiceAdjustment bổ sung paid?: số nguyên VNĐ >=0 và receiptCorrections?: [{paymentId,amount,day}]. Mỗi phần tử strict; 1–100 ID không trùng, amount 0–10^12, day là ngày lịch thực không tương lai. Chỉ CORRECT nhận các field này. paid chỉ kiểm khớp nguồn sau sửa, không ghi trực tiếp; gửi paid khác mà không có nguồn sửa tương ứng bị từ chối. Thiếu receiptCorrections giữ hành vi chỉ sửa tổng/ngày cũ. Không nhận actorId/spaId/receiptId/phương thức mới từ client.

Backend kiểm active OWNER/spa/phiên bản, Payment thuộc hóa đơn và CashEntry đúng khách/cùng spa/chưa đảo/không dùng chung. Nguồn trước sửa phải khớp invoice; ngày cũ/mới đều OPEN. CLOSED/chưa mở, nguồn không khớp hoặc vượt total trả 409, không tự ghi tiền thừa. Hóa đơn đã hoàn tiền/thay tư vấn, phân bổ dòng lịch sử, nguồn thiếu ngày phải đối soát riêng. Preview/apply đều kiểm lại; apply giữ confirmed/expectedPreview và idempotency/transaction/audit hiện có. Không tạo CashEntry/Payment mới; cập nhật projection và append chứng từ chứa nguồn trước/sau liên kết giao dịch gốc. Không sửa snapshot CLOSED.

Preview trả reconciliation.receiptChanges với paymentId/receiptId/method/before/after; cashImpact.incoming/outgoing=0 thể hiện không có giao dịch mới, directReceived là tổng trực tiếp sau sửa. GET /api/invoices/:id: payments thêm receiptId/day; adjustments thêm reconciliation.receiptChanges để tra lịch sử. UI một khoản cho sửa số đã thanh toán; nhiều khoản cộng tổng từ từng số/ngày riêng; chưa có nguồn thì tổng chỉ đọc, không tạo khoản thu giả.

BR-OPEN-005: chưa hỗ trợ sửa khoản thu khi vẫn giữ sổ CLOSED; trả lỗi và yêu cầu đối soát/mở lại theo quy trình hiện có, không âm thầm sửa snapshot hay tạo bút toán hôm nay.

## Bất biến ngày thu khi sửa ngày hóa đơn — 08/11/2026

CONFIRMED theo yêu cầu mới nhất: UI Sửa hóa đơn gọi `previewInvoiceAdjustment`/`applyInvoiceAdjustment`; chỉ truyền `issuedOn` để sửa ngày hóa đơn. Hai action này không nhận `adjustPaymentDates`, không ghi Receipt/CashEntry mới và không đổi ngày của các Payment/CashEntry gốc. Mỗi lần lưu append InvoiceAdjustment/Audit với ngày trước/sau; sửa ngày lặp lại vẫn không cộng trùng thực thu. Ngày giao dịch thật nằm ở `CashEntry.day`.

Dashboard “Thực thu hôm nay”, báo cáo thu chi theo ngày và closeDay dùng ledger `CashEntry.day`. Báo cáo hóa đơn lọc `Invoice.createdAt` và thể hiện giá trị chứng từ theo ngày lập, không phải báo cáo thực thu. API legacy `correctInvoiceDate` vẫn có `adjustPaymentDates` cho một ý định điều chỉnh ngày giao dịch riêng, chỉ khi được gửi tường minh; đây không phải side effect của sửa `issuedOn` và không được UI sửa hóa đơn hiện hành gọi.

## Bổ sung input ngày và ngữ cảnh modal — 06/11/2026 (ưu tiên mới nhất)

PROPOSED kỹ thuật theo yêu cầu CONFIRMED: previewInvoiceAdjustment/applyInvoiceAdjustment thêm issuedOn?: YYYY-MM-DD, chỉ mode CORRECT. CORRECT không nhận description hoặc dữ liệu dòng; nội dung/lines gốc được giữ nguyên. Bỏ trường giữ ngày cũ; không nhận adjustPaymentDates. Chặn ngày không tồn tại/tương lai (400), ngày cũ/mới CLOSED khi thực sự đổi (409); recheck ở preview/apply, lưu cùng chứng từ before/after và không sửa ngày thu tiền. Các guard OWNER/spa/nguồn/token/transaction/idempotency giữ nguyên.

GET /api/invoices/:id thêm adjustmentContext? chỉ OWNER: {stock,packages,gifts} boolean. stock từ productId/productItems hoặc StockMovement invoiceId/checkoutInvoiceId; packages từ packageItems, gói liên kết trực tiếp hoặc ledger hoa hồng bán gói (không suy ra chỉ từ kind=PACKAGE); gifts từ hóa đơn quà hoặc CashCard.sourceInvoiceId thực tế. Gói quà không làm packages=true của hóa đơn mua. Context là projection, không phải quyền ghi và không miễn backend truy vấn lại nguồn. Reader adjustments[].before/after thêm createdAt để hiển thị ngày cũ/mới. Workspace tải mới invoice/customer/context trước khi mở form.

UI mới không gọi correctInvoiceDate/cancelInvoice/deleteInvoice: một form CORRECT và một form VOID. API legacy vẫn giữ tương thích/guard cũ, không phải đường đi của giao diện mới. Đổi tư vấn tiếp tục previewPackageAdvisorReplacement/replacePackageAdvisor riêng trong phạm vi V1; không nhận sellerId/participantIds ở applyInvoiceAdjustment. Đảo giao dịch vẫn là reverseCash trong sổ tiền với guard cũ.


## API điều chỉnh hóa đơn và quyền lợi — 06/11/2026 (ưu tiên mới nhất)

PROPOSED kỹ thuật theo nghiệp vụ CONFIRMED tại BR-INV-ADJ-001: POST /api/operations vẫn kiểm Origin, phiên active, spa từ phiên, OWNER trong transaction Control, Idempotency-Key bắt buộc. Thêm:
- previewInvoiceAdjustment / applyInvoiceAdjustment cùng strict data `{id,expectedUpdatedAt,mode:'CORRECT'|'VOID',total,reason,issuedOn?,stockHandling?:'KEEP_OUT'|'RETURN',entitlementHandling?:'KEEP'|'CANCEL_REMAINING',giftHandling?:'KEEP'|'REVOKE_UNUSED',confirmed?,expectedPreview?}`. Không nhận description hoặc trường dòng hàng hóa/dịch vụ, số lượng, người thực hiện, tư vấn hay quyền lợi; các trường thừa bị từ chối. reason 1–2000 sau trim, total nguyên VNĐ 0–10^12; id là Invoice, expectedUpdatedAt ISO datetime. VOID áp tổng 0; không nhận spaId/actorId/customerId hoặc sửa tiền thu gốc.
- Preview trả `{before,after,delta,reconciliation,previewToken}`: nguồn tiền, số trả về cọc/thẻ, direct credit, kho/gói/quà/ledger và tháng bù hoa hồng. Chỉ OWNER đọc được preview này. Apply bắt confirmed=true và expectedPreview SHA-256 khớp toàn bộ dữ liệu đã đối chiếu; có nguồn/quyền lợi/kỳ lương thay đổi phải xem lại, dù updatedAt hóa đơn chưa đổi. Các lựa chọn bắt buộc khi VOID thực sự có nguồn liên quan. Kết quả `{id,adjustmentId,message}`.
- refundInvoiceAdjustment strict `{id,expectedUpdatedAt,amount,method:'CASH'|'BANK_TRANSFER',reason,receivedConfirmation:true,transferReference?}`. Chỉ OWNER, số dương <= adjustmentCredit hiện tại; ghi OUT/REFUND qua receipt/touchDay hiện có. Bắt xác nhận thực trả/evidence, chỉ ngày thu chi hiện tại OPEN được ghi; hóa đơn CANCELLED vẫn được hoàn số tiền trực tiếp đang giữ. Kết quả `{id,adjustmentId,message}`. Không dùng refundPackage/reverseCash thay luồng này.

401 inactive, 403 không OWNER, 404 tham chiếu ngoài spa, 400 payload/lựa chọn thiếu, 409 phiên bản/preview cũ, đã vô hiệu hóa, nguồn tiền lệch, chuyển số dư, đổi giá GIFT hoặc đổi tổng hóa đơn hỗn hợp có gói chưa hỗ trợ. Trước khi thu hồi quà, nguồn thanh toán của từng hóa đơn con phải khớp tiền đã thu/chờ xử lý/đã hoàn; nếu còn số chưa xử lý thì chặn thu hồi, không xóa paid. Retry cùng khóa/nội dung trả kết quả cũ, không thêm chứng từ/chi/bù hoa hồng/nhập kho; khác nội dung cùng khóa 409. Không dùng cùng khóa preview để tải snapshot mới. Apply/refund/audit/idempotency và mọi cập nhật nguồn trong một transaction tuần tự.

GET /api/invoices/:id thêm canAdjustInvoice, adjustments[] (mode, actorName/actorId, createdAt, reason, before/after các trường tiền/nội dung, delta, receiptId), invoice.financialRevision/adjustmentCredit/lastAdjustmentId. Chỉ đọc trong invoiceScope hiện có; không trả toàn bộ reconciliation qua endpoint tra cứu. UI/PDF thể hiện điều chỉnh và tiền đang giữ riêng với khoản thu gốc. updateCustomerTreatment thêm confirmUsedFloor?:boolean; khi dưới mức đã dùng phải xác nhận giữ mức hiệu lực bằng số đã dùng, remaining=0; audit.details.rightsImpact và history.rows[].adjustments[].rightsImpact ghi tổng yêu cầu/tổng hiệu lực/số dư trước sau. Không sửa API thu nợ hiện có; các action sửa trực tiếp cũ bị chặn sau financialRevision để giữ đối soát.


## Thay tư vấn qua chứng từ thay thế — 02/11/2026

Trạng thái nghiệp vụ: CONFIRMED theo xác nhận chủ spa do người dùng cung cấp ngày 02/11/2026. V1 chỉ nhận hóa đơn thu đủ bằng đúng một khoản trực tiếp, chưa hoàn/đảo; chặn cọc, thẻ, nhiều khoản thu và hóa đơn hỗn hợp. Mô hình một hóa đơn vận hành, lịch sử bản cũ và mã riêng cho chứng từ thay thế đã được xác nhận. Phát sinh sau thay thế phải gắn với chứng từ hiện hành; bản cũ để tra cứu, không tính trùng doanh thu/hoa hồng. Điều này không mở thêm action đang bị chặn. Payload, tên field và cơ chế API bên dưới vẫn là chi tiết kỹ thuật PROPOSED; cập nhật trạng thái tài liệu không phải xác nhận đã nghiệm thu code.

Khắc phục P2: không đổi payload. Backend liên kết commission với khoản thu gốc bằng sourceType/sourceId, ledger thay thế giữ paymentId; không đòi timestamp các tư vấn giống nhau. Nháp chỉ bị yêu cầu tính lại ở đúng tháng earnedAt của ledger đảo/tạo. documentHistory của chứng từ legacy có thể không có code, thay bằng legacyInvoiceId; client dùng nhãn historicalInvoiceCode, vẫn trỏ documentId/replacedById như cũ. Migration cấp mã không biến định danh legacy thành sequence và không sửa snapshot cũ.

POST /api/operations, active OWNER, Origin và Idempotency-Key như hiện có:

- previewPackageAdvisorReplacement: strict `{id,expectedUpdatedAt,expectedDocumentId,oldStaffId,newStaffId}`; id là Invoice vận hành, expectedDocumentId=activeDocumentId hoặc Invoice._id khi chưa thay. Response before/after, beforeShares/afterShares, pool/formula, payment, treatmentIds và ID buổi/SESSION/lịch. Kiểm điều kiện trong transaction Control, không ghi tài chính.
- replacePackageAdvisor: cùng payload và reason bắt buộc. Kiểm lại spa/ngày/phiên bản/tiền/ledger/payroll; append snapshot REPLACED, cấp mã mới, cập nhật projection tư vấn bán gói, ghi ledger âm/dương/audit và đánh dấu draft trong một transaction. Response `{id,invoiceId,documentId,code,message}`; invoiceId giữ nguyên, documentId/code mới. Không nhận giá/khách/ngày/performer/consultant/chữ ký.

GET /api/invoices/:id trả activeDocumentId/effectiveCode/documentHistory để tra bản gốc và liên kết chuỗi chỉ đọc. Bản hết hiệu lực gửi expectedDocumentId cũ trả 409; retry cùng key/payload trả kết quả cũ, key mới/phiên bản cũ trả 409. Sai quyền 403, inactive 401, tham chiếu không cùng spa 404 hoặc 409. Ngoài phạm vi v1, khóa ngày/kỳ hoặc payroll đã chốt trả 409. V1 chỉ một khoản thu trực tiếp đủ, chưa hoàn/đảo, không cọc/thẻ/hỗn hợp/dòng seller khác nhau. Chặn sửa tài chính/nội dung/ngày hoặc vô hiệu hóa chuỗi sau thay thế; ghi buổi mới và thay tư vấn tiếp vẫn được. Chi tiết: [INVOICE_REPLACEMENT.md](INVOICE_REPLACEMENT.md).

API dùng cookie session cùng origin. Phải đăng nhập, không chấp nhận `spaId` hay `actorId` do client gửi để quyết định quyền.

| Endpoint | Nội dung |
|---|---|
| POST /api/auth/login | `{email,password}` → set cookie |
| POST /api/auth/logout | Thu hồi session hiện tại |
| GET /api/workspace | Dữ liệu theo spa/quyền; danh sách phân trang, số tổng quan aggregate toàn bộ |
| POST /api/operations | `{action,data}` + header `Idempotency-Key` |

Chi tiết hóa đơn bổ sung `handling` cho OWNER: các khóa `edit`, `date`, `replace`,
`cancel`, `void` chứa lý do chưa khả dụng (chuỗi rỗng khi chưa thấy chặn ở bước đọc).
Projection chỉ đọc các liên kết cùng spa, không phải quyền ghi hay cam kết action
sẽ thành công. POST vẫn kiểm toàn bộ guard trong transaction. Không trả thông tin
ledger/lương thô qua projection; STAFF không được nạp projection OWNER.

Tra cứu dòng đảo trong sổ thu chi (03/11/2026): `pages.cash.rows` và `cash` bổ sung
`reversalInvoiceCode` khi dòng REVERSAL có `originalId` trỏ đến CashEntry PAYMENT,
Payment có `receiptId` tương ứng và Invoice có mã gốc hợp lệ. Mỗi truy vấn tham
chiếu đều giới hạn `spaId` từ phiên; chỉ nạp tham chiếu cho trang đang đọc, kể cả
Payment đã đảo và Invoice CANCELLED. Dùng helper `invoiceCode` với riêng `code`
gốc, không dùng `effectiveCode` hoặc fallback từ ObjectId. Thiếu liên kết/mã hợp
lệ thì không trả trường này. Đây là projection chỉ đọc; giữ nguyên `originalId`,
mã giao dịch, phạm vi dòng được xem, phân trang và tổng thu/chi. UI hiển thị
“Hóa đơn: HD…” riêng với mã giao dịch gốc, không mở rộng quyền xem chi tiết hóa đơn.

Bổ sung 03/11/2026: dòng `PAYMENT` của trang sổ thu chi có `paymentInvoiceCode`
khi `CashEntry._id` → `Payment.receiptId` → `Payment.invoiceId` → `Invoice.code`
liên kết hợp lệ cùng spa. Dùng chung lookup theo lô với REVERSAL, không lọc bỏ
khoản thu đã đảo khi tra cứu lịch sử. Thiếu liên kết hoặc mã gốc hợp lệ thì không
trả trường này; không dựng mã từ ObjectId. Projection không đổi dữ liệu, bộ lọc
loại cặp đảo hay công thức tổng tiền.

Ví dụ tạo lịch, thời gian phải có UTC offset:

```json
{"action":"appointment","data":{"customerId":"OBJECT_ID","serviceId":"OBJECT_ID","staffId":"OBJECT_ID","startAt":"2026-11-01T09:00:00+07:00","notes":""}}
```

| Action | Quyền | Payload chính |
|---|---|---|
| customer | Tất cả nhân viên | name, phone, notes? |
| service | OWNER | name, price, duration |
| user | OWNER | name, email, password, cashier? |
| appointment | Nhân viên | customerId, serviceId, staffId, startAt, notes? |
| appointmentStatus | OWNER/thu ngân/người được phân công | id, status: COMPLETED/CANCELLED |
| invoice | OWNER/thu ngân (hiện tại); chưa rõ nhân viên có được lập hóa đơn dịch vụ không gắn với lịch hẹn không (BR-OPEN-001) | customerId, serviceId, dueDate? |
| deposit | OWNER/thu ngân | customerId, amount, method, note? |
| allocate | OWNER (hiện tại); dự kiến mở rộng cho nhân viên phục vụ theo BR-ACCESS-002 (chưa có code) | depositId, invoiceId, amount, reason |
| reverseAllocation | OWNER | id, reason |
| payment | OWNER/thu ngân (hiện tại); dự kiến mở rộng cho nhân viên phục vụ theo BR-ACCESS-002 (chưa có code) | invoiceId, amount, method, receivedConfirmation=true, note? |
| cash | OWNER/thu ngân | direction: IN/OUT, amount, method, note |
| reverseCash | OWNER | id, reason |
| treatment | OWNER/thu ngân | invoiceId, name, totalSessions |
| use | Nhân viên; khách xác nhận trên app; phương án thay thế khi không dùng được app còn mở (BR-OPEN-003) | treatmentId, method, reason?, evidenceReference |
| openDay | OWNER/thu ngân | day: YYYY-MM-DD, opening |
| closeDay | OWNER | day, counted, note? |
| reopenDay | OWNER | day, reason |

Tiền là integer VNĐ; method thanh toán là CASH/BANK_TRANSFER. Method xác nhận buổi là SIGNATURE_REFERENCE/ALTERNATIVE; ALTERNATIVE bắt buộc reason. Nhân viên cho khách xác nhận buổi liệu trình trên app; phương án thay thế khi không thể xác nhận trên app còn mở, chưa tự kết luận ảnh chụp nhóm chat là đủ (BR-OPEN-003). Không gửi ảnh/base64 trong evidenceReference.

Mã lỗi: 400 dữ liệu/quy tắc; 401 hết phiên; 403 quyền/origin; 404 dữ liệu không trong spa; 409 xung đột; 413 body lớn; 429 giới hạn đăng nhập; 500 lỗi chưa xử lý; 503 thiếu khởi tạo. Không có PATCH/DELETE sổ tiền hoặc xác nhận.

## Thao tác danh mục bổ sung — 20/10/2026

| Action | Quyền | Payload |
|---|---|---|
| updateCustomer | OWNER | id, name, phone, notes? |
| updateService | OWNER | id, name, price, duration |
| serviceStatus | OWNER | id, active: boolean |
| updateUser | OWNER, chỉ sửa STAFF | id, name, email, cashier: boolean |
| userStatus | OWNER, chỉ đổi STAFF | id, active: boolean |

Email được trim/lowercase; SĐT khách được chuẩn hóa +84 thành 0 và bỏ dấu phân cách trước kiểm tra trùng. Email unique toàn hệ thống; SĐT kiểm tra trong spa. Sửa giữ định danh của chính bản ghi được phép. Đổi active=false bị chặn nếu còn lịch CONFIRMED; lịch sử vẫn giữ. Chi tiết trạng thái chính sách: BUSINESS_RULES.md.

## Hoãn và dời lịch — 20/10/2026

| Action | Quyền | Payload |
|---|---|---|
| appointmentStatus | OWNER/thu ngân/người được phân công | id, status: COMPLETED/CANCELLED/POSTPONED, reason?; POSTPONED bắt buộc lý do |
| rescheduleAppointment | OWNER/thu ngân; STAFF chỉ lịch mình và giữ mình thực hiện | id, staffId, startAt (ISO có offset), reason bắt buộc |

CONFIRMED được dời/hoãn/hủy/hoàn thành; POSTPONED được xếp lại bằng rescheduleAppointment hoặc hủy. COMPLETED/CANCELLED không được đổi tiếp. Hoãn không giữ slot cũ; dời kiểm tra giao nhau và loại chính bản ghi đang sửa. Thay đổi không tác động cọc/hóa đơn/liệu trình. UI dời có thể chọn ngày/giờ sớm hơn hoặc muộn hơn giờ cũ nhưng phải là tương lai tại lúc lưu. Chưa có ghi nhận giờ đến thực tế.

## Hoàn thành và lập/liên kết hóa đơn

POST /api/operations, action=completeAppointment, quyền OWNER/thu ngân hoặc STAFF được phân công trên lịch đó; STAFF không được gửi existingInvoiceId hoặc dueDate.

```json
{"action":"completeAppointment","data":{"id":"APPOINTMENT_OBJECT_ID","existingInvoiceId":"OPTIONAL_INVOICE_OBJECT_ID","dueDate":"2026-11-01"}}
```

Bỏ existingInvoiceId để tạo mới hoặc dùng lại hóa đơn đã liên kết. Bỏ dueDate nếu chưa có hạn trả. Body ví dụ dùng placeholder cần thay bằng ObjectId thực. Response: {id: appointmentId, invoiceId, message}. Yêu cầu Idempotency-Key và Origin như các mutation khác.

Chấp nhận CONFIRMED hoặc COMPLETED đã đến giờ. CONFIRMED chuyển COMPLETED cùng việc tạo/liên kết invoice trong một transaction. Invoice đã có được dùng lại, kể cả request key mới; nếu chọn invoice khác với invoice đã liên kết thì 409. Invoice có sẵn phải cùng spa/khách/dịch vụ, chưa gắn lịch khác và chưa dùng tạo gói.

Không ghi tiền/cọc/buổi; không cần mở sổ để lập hóa đơn. Khi thực nhận tiền vẫn cần sổ OPEN và action payment; áp cọc theo allocate do OWNER duyệt. appointmentStatus COMPLETED cũ cho dịch vụ lẻ cũng tự tạo invoice khi nhân viên hoàn thành lịch mình; UI tài chính có nút Lập / liên kết hóa đơn cho lịch đã hoàn thành chưa có liên kết.

## Lịch thuộc gói và xác nhận thanh toán

- appointment nhận thêm treatmentId tùy chọn. Backend kiểm tra gói cùng spa, đúng khách/dịch vụ, ACTIVE và remaining>0. Để trống là lịch dịch vụ lẻ.
- completeTreatmentAppointment: {id,method:SIGNATURE_REFERENCE|ALTERNATIVE,evidenceReference,reason?}. Quyền OWNER/thu ngân/STAFF được phân công. Lịch phải CONFIRMED hoặc COMPLETED và đã tới giờ; lịch hoãn/hủy bị từ chối. Lần đầu yêu cầu xác nhận hợp lệ, ghi 1 buổi và hoàn thành atomically; retry lịch đã có Use trả treatmentUseId cũ, không giảm thêm. Response {id,treatmentUseId,message}.
- completeAppointment từ chối lịch có treatmentId. appointmentStatus COMPLETED cũng từ chối lịch gói để không bỏ qua xác nhận/trừ buổi.
- payment bổ sung receivedConfirmation: true bắt buộc. Các client/test cũ cần gửi trường này. Không chấp nhận false hoặc thiếu trường; vẫn cần quyền thu ngân, mở sổ và không vượt nợ.
- Trạng thái invoice trả về OPEN/PARTIALLY_PAID/PAID dựa trên paid/total. CashEntry mới chỉ tạo sau Payment; quét mã không gọi Payment tự động.
- GET workspace trả paymentInfo cho tài khoản tài chính: bankName,accountNumber,accountName,qrImagePath; không có khi chưa cấu hình hoặc không đủ quyền.

Ví dụ ghi nhận chuyển khoản đã đối chiếu thực nhận:

```json
{"action":"payment","data":{"invoiceId":"INVOICE_OBJECT_ID","amount":100000,"method":"BANK_TRANSFER","receivedConfirmation":true,"note":"SPACARE INVOICE_OBJECT_ID"}}
```

## Hành động kế hoạch — 21/10/2026

Các action sau **chưa có trong code**; được ghi để theo dõi yêu cầu đã xác nhận. Không dùng cho client cho đến khi có phiên bản chính thức.

| Action dự kiến | Quyền | Mục đích |
|---|---|---|
| sellPackage | OWNER/thu ngân (dự kiến) | Tạo Invoice và Treatment trong cùng transaction; không cần tạo hóa đơn trước (BR-PKG-001) |

Lưu ý `rescheduleAppointment` hiện tại cập nhận bản ghi POSTPONED cùng chỗ. Theo yêu cầu mới (BR-TECH-008), luồng xếp lại lịch hoãn sẽ tạo Appointment mới thay vì cập nhận; thiết kế API cho luồng này chưa chốt.
Cập nhật tự tạo invoice: STAFF được phân công gọi completeAppointment với {id} cho dịch vụ lẻ. Backend tự lập invoice, nhưng STAFF không được chọn hóa đơn/hạn trả, truy cập tài chính hoặc nhận tiền. Quyền lập hóa đơn dịch vụ độc lập không gắn với lịch hẹn cho nhân viên vẫn chưa chốt (BR-OPEN-001). appointmentStatus COMPLETED cũng lập invoice dịch vụ lẻ để giữ tương thích. Response invoiceId chỉ làm tham chiếu; quyền xem/ghi tài chính không thay đổi.


## Cập nhật ưu tiên theo yêu cầu mới nhất — 21/10/2026

Menu phân cấp có thể thu gọn/mở rộng, dùng chung cấu hình cây trên desktop và mobile. Tổng quan tại `/`; mỗi mục hoạt động mở trang riêng `/workspace/{section}`, hỗ trợ tải lại và Back/Forward. Server kiểm tra phiên và quyền: services/staff/audit chỉ OWNER, days/reports OWNER hoặc thu ngân. Không thay đổi quyền ghi tài chính hay phạm vi dữ liệu API workspace.

Yêu cầu này thay thế mô tả trước về trang Lương/Hoa hồng hiển thị sản lượng: chỉ tạo trang hoạt động khi nghiệp vụ được xác định. Hiện hai mục chỉ ghi “Chưa triển khai”, không liên kết, không có trang hoạt động, schema hoặc API lương/hoa hồng. Không tạo kỳ lương giả hay suy ra hoa hồng từ người ghi buổi. Khi triển khai: backend lấy spaId/actorId từ phiên, STAFF chỉ xem của mình, OWNER xem toàn spa. BR-OPEN-011 (công thức/thời điểm hoa hồng), BR-OPEN-012 (quyền quản lý xem nhân viên khác), BR-OPEN-013 (quy chế và kỳ lương) giữ OPEN. Cấu hình route là thiết kế kỹ thuật; không chốt thêm chính sách tài chính.


## API vận hành cập nhật — 21/10/2026
Các mô tả cũ “sellPackage chưa có code”, “allocate chỉ OWNER” và “STAFF không thu tiền” được thay thế trong phạm vi sau. Mọi action giữ Origin, Idempotency-Key, session actor, transaction và audit.

| Action | Quyền và payload |
|---|---|
| sellPackage | OWNER/thu ngân; {customerId, serviceId, name, totalSessions:1..1000, total:integer VND dương, dueDate:YYYY-MM-DD}. Ngày hợp lệ, không trước ngày bán theo UTC+7; không tự chọn 7/14 ngày. Response {id:treatmentId,invoiceId,message}. Chưa tạo payment/cash. |
| rescheduleAppointment | Quyền cũ giữ nguyên; {id,staffId,startAt,reason}. POSTPONED tạo lịch mới, giữ lịch cũ; response thêm replacementAppointmentId. Mỗi lịch hoãn chỉ có một lịch kế tiếp, key mới lặp lại trả 409; cùng key/payload trả kết quả cũ. CONFIRMED vẫn dời tại chỗ. |
| payment | OWNER/thu ngân hoặc STAFF được giao lịch liên kết trực tiếp/gói; {invoiceId,amount,method,receivedConfirmation:true,note?,transferReference?}. BANK_TRANSFER bắt buộc note hoặc transferReference có ít nhất 3 ký tự, mô tả/tham chiếu ảnh gửi nhóm. CASH xác nhận đã đếm và nhận. Không vượt nợ, cần sổ hôm nay OPEN. |
| allocate | OWNER hoặc STAFF có lịch CONFIRMED/COMPLETED được giao liên kết hóa đơn trực tiếp/gói; {depositId,invoiceId,amount,reason}. Cùng khách/cùng spa, không vượt nợ/số dư. Không tạo khoản thu mới, không cần mở sổ cho phân bổ. Quyền reverseAllocation vẫn chỉ OWNER. |

GET workspace mở dữ liệu hóa đơn/cọc/phân bổ đúng phạm vi cho nhân viên phục vụ; invoice bổ sung canAllocate, treatment bổ sung paymentDueDate/paymentOverdue. Đọc không thay quyền ghi. STAFF không tự tạo hóa đơn dịch vụ độc lập hoặc bán gói. Không có API đổi gói/bảo lưu mới. Hạn quá hạn chỉ cảnh báo, không tự khóa gói (chế tài OPEN).


## API ký trực tiếp và bảo lưu — 21/10/2026 (ưu tiên hơn mô tả cũ)
POST /api/operations giữ Origin, phiên đang hoạt động, cùng spa, Idempotency-Key, transaction/audit. Giới hạn body65536ký tự; signature chỉ nhận vector giới hạn, không nhận SVG/HTML/base64/URL.
| Action | Payload và quyền |
|---|---|
| use | {treatmentId,signature:{version:1,strokes:[[[x,y],...],...]},remainingBefore}. STAFF/OWNER như quyền ghi buổi hiện hành. Nhân viên phiên là người thực hiện cho buổi không lịch. Chỉ ACTIVE/còn buổi. |
| completeTreatmentAppointment | {id,signature,remainingBefore}. OWNER/thu ngân/STAFF phụ trách lịch. Giữ kiểm tra lịch tới giờ, đúng khách/dịch vụ/gói. Hoàn thành lịch + ghi Use + trừ1 atomically. Lịch đã ghi dùng lại Use cũ. |
| pauseTreatment | Chỉ OWNER. {id,holdUntil:YYYY-MM-DD,reason}. Gói ACTIVE/còn buổi; ngày hợp lệ từ hôm nay; chuyển PAUSED, giữ remaining/hạn sử dụng. |
| extendTreatmentHold | Chỉ OWNER. {id,holdUntil,reason}. Gói PAUSED, ngày mới sau ngày bảo lưu cũ và không trước hôm nay; vẫn PAUSED, không đổi hạn sử dụng. |
| resumeTreatment | Chỉ OWNER. {id,reason,expiresOn?:YYYY-MM-DD}. Gói PAUSED/còn buổi. Bỏ expiresOn giữ nguyên hạn; nếu nhập phải hợp lệ, từ hôm nay và sau hạn cũ nếu có. Không tự cộng ngày. |
Payload method/evidenceReference cũ không thay thế chữ ký cho buổi mới. remainingBefore không khớp trả409, yêu cầu tải lại và ký lại; thiếu/trống/sai chữ ký trả400 và không đổi dữ liệu.
GET /api/treatment-uses/{id}: phiên active, cùng spa; OWNER hoặc actorId/staffId của buổi được xem. Response {signature,snapshot,performedAt,digest}, Cache-Control:no-store,private. STAFF khác403; spa khác404; chưa đăng nhập401. GET workspace giữ ẩn nét ký và snapshot, list chỉ có nhãn đã ký/sessionNumber.


## Xử lý mất kết nối DB - 21/10/2026

Thiết kế kỹ thuật PROPOSED: request không có cookie trả 401 trước khi kết nối DB; login kiểm tra Origin và payload trước khi kết nối. Lỗi kết nối DB trả 503, Cache-Control: no-store, với code cố định DB_CONFIG_MISSING, DB_CONFIG_INVALID, DB_AUTH_FAILED, DB_DNS_FAILED hoặc DB_CONNECTION_FAILED. Không trả URI, mật khẩu hoặc thông báo gốc từ driver. Các lỗi lập trình khác vẫn trả 500. Mã DB_DNS_FAILED xác định lỗi tra cứu DNS từ driver; DB_CONNECTION_FAILED cần đối chiếu runtime logs và cấu hình mạng, không mặc định kết luận IP allowlist. Không đổi quyền, schema hoặc nghiệp vụ.


## Tra cứu khách hàng toàn bộ - 22/10/2026

GET /api/customers?search=&page=1&pageSize=20 trả {customers,total,page,pageSize}. Cần session và user active; spaId lấy từ actor(), bỏ qua spaId client. search tối đa 100 ký tự, tìm literal không phân biệt hoa/thường trên tên, điện thoại, ghi chú hoặc ID đầy đủ; không tự bỏ dấu tiếng Việt. page nguyên 1..1000000, pageSize nguyên 1..100; sai trả 400. id tùy chọn phải là ObjectId hợp lệ và luôn kết hợp spaId; khác spa trả danh sách rỗng. Sắp createdAt giảm dần, _id giảm dần, page vượt cuối được đưa về trang cuối. Phản hồi no-store; không mutation. Chỉ trả trường khách được phép: _id, name, phone, notes, createdAt, updatedAt.

Trang Khách hàng và bộ chọn khách trong form dùng endpoint này, không còn trần 500. GET /api/workspace vẫn tải preview khách và bổ sung khách cũ được tham chiếu bởi các bản ghi đang hiển thị để giữ tên/điện thoại. Các danh sách khác giữ giới hạn trước đây.


## Workspace phân trang toàn bộ - 22/10/2026

Mục này thay thế mọi mô tả limit/tableLimit 500 trước đây. GET /api/workspace nhận section (mặc định overview), search (literal, tối đa 100), page (1..1000000), pageSize (1..100), allocationPage (trang lịch sử phân bổ riêng), from/to (YYYY-MM-DD, ngày Việt Nam), actor (ObjectId cho lọc audit), action (lọc audit). from phải không sau to; đầu vào sai trả 400; section không được quyền truy cập trả 403. spaId/actorId quyền lấy từ session, không tin query client.

Response bổ sung pages[collection]={rows,total,page,pageSize}; collection là services, staff, appointments, invoices, deposits, allocations, treatments, uses, days, audit hoặc customers theo section. page vượt cuối được đưa về trang cuối. Arrays cấp ngoài là dữ liệu tham chiếu/lựa chọn form, không dùng làm toàn bộ lịch sử. invoices rows có trạng thái tính từ số tiền và canAllocate; treatments rows có thông tin hạn thanh toán. Không có tableLimit. Lịch sử phân bổ có pagination độc lập với cọc. Các field nhạy cảm User và TreatmentUse tiếp tục loại khỏi response.

report={inflow,outflow,days} tính toàn bộ giao dịch trong from/to theo spa, chỉ OWNER/thu ngân. days gồm {_id:day,incoming,outgoing}; giao diện biểu đồ chỉ vẽ 14 ngày có giao dịch cuối, số tổng vẫn tính toàn khoảng. totals thêm treatments, remaining, activeTreatments, uses và bookings cho STAFF tính từ toàn bộ lịch CONFIRMED của chính mình trong ngày Việt Nam.

Tìm kiếm hỗ trợ tên/điện thoại khách liên quan, tên nhân viên, tên dịch vụ/gói trong các danh sách tương ứng; ID đầy đủ hoặc chuỗi hex ngắn tối thiểu 6 ký tự, chuỗi nghiệp vụ và số tiền nguyên ở các field được phép. Audit tìm theo mã/tên thao tác, người thực hiện, khách tham chiếu và các trường note/reason/name/description được hỗ trợ; không tìm trên bí mật hoặc nét ký. Mọi response no-store.


## API bán gói/hóa đơn — 22/10/2026 (thay thế payload cũ tương ứng)
Mọi mutation giữ Origin, session active, tenant scope, Idempotency-Key và transaction/audit.
- packageTemplate OWNER: {name,serviceId,totalSessions:1..1000,price:integer>0}. updatePackageTemplate thêm id; packageTemplateStatus {id,active}. Sửa mẫu không sửa dữ liệu đã bán.
- service/updateService thêm commission:integer>=0, mặc định0; không tự tính thanh toán hoa hồng.
- customer/updateCustomer thêm consultantId tùy chọn cùng spa và active; update bỏ trường để gỡ mặc định. GET customers bổ sung consultantId.
- sellPackage OWNER/thu ngân: {customerId,templateId,total?:giá bán thay thế dương,dueDate,consultantId?,promotion?,gifts?:[{templateId}]}. Tối đa20 quà; quà bắt buộc tên đợt promotion không rỗng, không nhận trường giá. Server lấy tên/số buổi/dịch vụ từ mẫu và cưỡng chế giá quà0. Response id=gói chính, invoiceId=hóa đơn mua. Client cũ nhập name/serviceId/totalSessions phải chuyển sang templateId.
- invoice OWNER/thu ngân: {customerId,serviceId,description?,total?,consultantId?,dueDate?,treatmentId?,signature?,remainingBefore?}. Mua lẻ cho sửa giá/nội dung, giá dương; không gửi giá dùng giá danh mục. Có treatmentId: đúng khách/dịch vụ/gói ACTIVE/còn buổi, chữ ký/remainingBefore bắt buộc, giá server luôn0 kể cả client gửi giá khác; ghi buổi và hóa đơn cùng transaction. Dùng buổi không trả nợ hóa đơn mua gói.
- use/completeTreatmentAppointment: payload giữ nguyên, tạo thêm SESSION invoice0 cùng transaction; response bổ sung invoiceId nếu có hóa đơn buổi. Retry lịch đã có Use dùng lại invoice tương ứng, không tự backfill buổi cũ.
- GET /api/invoices/{id}: hóa đơn đúng phạm vi tài chính, khách, quà tặng kèm, lịch sử thao tác và chữ ký buổi nếu OWNER/actor/staff được phép xem. Không tự mở quyền chữ ký cho thu ngân. no-store,private.
- GET /api/customers/{id}/history?page=1: khách cùng spa và danh sách hóa đơn người xem được phép đọc, tổng/page, mỗi trang10. Gồm mua lẻ/gói/quà/buổi0đ. Không trả toàn bộ tài chính spa cho STAFF.
- GET workspace thêm package_catalog (OWNER), pages.packageTemplates và packageTemplates cho form chọn gói; vẫn phân trang backend. Ẩn menu audit/treatment_uses không xóa API hay audit đã lưu.

Bổ sung: history nhận kind=invoices|appointments|treatments (mặc định invoices), trả rows/kind/total/page. Lịch hẹn STAFF chỉ lịch mình, gói giữ quyền đọc hiện hành cùng spa. completeAppointment cho OWNER/thu ngân nhập description/total/consultantId khi tạo hóa đơn mới; liên kết hóa đơn cũ giữ số liệu cũ. STAFF phụ trách vẫn hoàn thành theo giá danh mục, không tự sửa giá bằng endpoint này.

Bổ sung chữ ký hóa đơn 22/10/2026: GET invoices/{id}?signaturePage=1 trả signatures/signatureTotal/signaturePage (5 buổi mỗi trang). Hóa đơn mua gói gom chữ ký của gói và các gói tặng liên kết; hóa đơn từng buổi đọc Use trực tiếp hoặc appointmentId cho liên kết cũ. Giữ tenant/customer scope và quyền OWNER/actor/staff từng buổi, không tự cấp quyền chữ ký cho thu ngân. Không backfill hay tạo chữ ký giả; ghi rõ buổi lịch sử thiếu chữ ký.


## Trang Thu ngân — 22/10/2026
GET workspace nhận section=cashier, backend chỉ OWNER hoặc cashier=true. Trả catalogs và các lựa chọn vận hành theo API workspace hiện có; không có pages cho trang soạn hóa đơn. Không thêm action ghi mới: dùng customer, invoice, sellPackage và payment như đã mô tả. Session/tenant/quyền/transaction/idempotency không đổi. Route /workspace/cashier; ?mode=package mở mặc định Bán gói. Dịch vụ/gói được chọn trên trình duyệt chưa tạo nháp DB; Lưu mới gửi operation. GET chi tiết hóa đơn giữ kiểm tra quyền; nút thu tiền mở lại form payment hiện có, server kiểm tra quyền khi ghi.


## Bộ lọc và hồ sơ — 22/10/2026
GET workspace nhận thêm status (đúng danh sách; sai trả400), employee/customer (ObjectId hoặc rỗng), method CASH|BANK_TRANSFER, direction IN|OUT, category literal<=100, order asc|desc. Mọi lọc AND với scope gốc trước phân trang. Lịch dùng startAt và order, mặc địnhdesc; cash/days lọc day, các lịch sử khác lọc createdAt hoặc performedAt; từ00h ngày đầu đến trước00h ngày sau theo UTC+7. Catalog/nhân viên không lọc ngày. category cho services; package_catalog tra serviceId theo nhóm dịch vụ. Không nhận spaId/actorId quyền từ client.
Status invoices: DEBT,OVERDUE,UNPAID,PARTIALLY_PAID,PAID,SESSION,GIFT; packages ACTIVE,PAUSED,COMPLETED,GIFT; deposits AVAILABLE,EXHAUSTED; services/package_catalog/staff ACTIVE,INACTIVE; appointments CONFIRMED,POSTPONED,COMPLETED,CANCELLED; days OPEN,CLOSED. pages.cash.summary={incoming,outgoing} tính toàn bộ kết quả trong quyền, không chỉ trang.
GET customers bổ sung lastVisit (lịch COMPLETED gần nhất không ở tương lai), nextVisit (CONFIRMED tới đây); cả hai theo quyền lịch của phiên, truy vấn theo lô khách trên trang. Giữ consultantId và các trường cũ. service/updateService thêm category tùy chọn, trim<=100, giữ quyền OWNER.
GET customers/{id}/history bổ sung summary={invoices,debt,credit,appointments,activePackages,lastVisit}, customer.notes/consultantName và serviceName/staffName của các dòng. credit=null khi không có quyền xem cọc; nợ/hóa đơn/lịch giữ scope hiện tại.
GET /api/staff/{id}: OWNER và cùng spa; trả staff{name,email,role,cashier,active,createdAt} + summary{appointments,completed,sessions,customers}. STAFF/thu ngân403 trước truy vấn hồ sơ; không session401. no-store,private. Không có hành động lương/chấm công/hoa hồng mới.


## API lương/hoa hồng — 22/10/2026
GET /api/payroll?month=YYYY-MM&view=salary|commission&employee=&page=1. month hợp lệ2000..9998, page1..1000000; phân trang10. OWNER xem/chọn toàn spa. STAFF/thu ngân bị ép staffId=user.id; yêu cầu employee khác trả403 trước đọc dữ liệu lương. Vai trò khác403. no-store,private. Response people (name,active,role,baseSalary hoặc null), rows,total,page,summary{commission,sessions,unsettled,unsettledCount}. Summary commission và unsettled đều giới hạn đúng tháng được chọn theo giờ Việt Nam; khoản chưa chốt của tháng trước không cộng vào tháng sau. Commission rows bổ sung payrollMonth/payrollStatus. people STAFF chỉ chứa chính mình; không trả hash/password/session. GET workspace nhận salary/commission để điều hướng, không trả bảng lương qua payload workspace chung.
Các action POST operations giữ Origin, phiên active, cùng spa, Idempotency-Key, transaction/audit:
- setStaffSalary OWNER: {staffId,baseSalary>=0}; cấu hình không sửa bảng đã lập.
- savePayroll OWNER: {id?:bảng đang sửa,staffId,month,baseSalary?,bonus>=0,deductions>=0,note?}. Mới lấy lương cấu hình nếu bỏ baseSalary; không có cấu hình phải nhập rõ. Bảng đã có yêu cầu đúng id và DRAFT. Điều chỉnh dương cần note. Chỉ tính hoa hồng có earnedAt trong đúng tháng đã chọn theo giờ Việt Nam; không chuyển hoa hồng tháng trước sang tháng sau, không tính lại ledger từ giá danh mục. Không lập tháng tương lai.
- approvePayroll OWNER: {id,expectedTotal}. Kiểm tra tập Commission trong đúng tháng và tổng so với nháp/expectedTotal; lệch409, chưa khóa/ghi chi. Thành công gắn payrollId và chuyển APPROVED. Retry giữ bảng cũ.
- payPayroll OWNER: {id,method:CASH|BANK_TRANSFER,receivedConfirmation:true,note?,transferReference?}. Số tiền server lấy từ bảng duyệt; không nhận amount/staffId để quyết định chi. BANK_TRANSFER cần note/reference>=3 ký tự. Khoản dương cần sổ hôm nay OPEN; ghi PAYROLL OUT + PAID atomically. Bảng PAID retry không ghi chi thêm. Khoản0 không tạo phiếu0. reverseCash từ chối PAYROLL.
- completeInvoiceService OWNER/thu ngân: {id,staffId}. Chỉ invoice dịch vụ lẻ, không Appointment/Treatment; nhân viên active cùng spa. Đánh dấu thực hiện và ghi Commission một lần, bất kể paid. Đã thực hiện khác người409. Invoice có lịch hoàn thành tại lịch; invoice đã thực hiện không gắn lịch mới.
- use thêm staffId tùy chọn; invoice có treatmentId thêm staffId tùy chọn cho buổi. Chỉ OWNER/thu ngân chỉ định người khác, STAFF chỉ mình. Signature snapshot và Commission gắn cùng staffId. completeTreatmentAppointment giữ nhân viên lịch.
Hoàn thành lịch lẻ, Use/lịch gói mới tự ghi Commission trong transaction. Hóa đơn0/gói tặng không chặn mức hoa hồng. Chưa có backfill, xóa/đảo hoa hồng hoặc mở lại bảng lương duyệt/chi.


## Cài hoa hồng theo dịch vụ — 22/10/2026
POST operations action=setServiceCommission {serviceId,commission}: OWNER, phiên active, same-spa Service, tiền nguyên VNĐ 0..1e12; giữ transaction, idempotency, audit before/after. Chỉ sửa commission, giữ tên/giá/thời lượng. GET /api/payroll view=commission trả thêm services {_id,name,active,commission} cùng spa cho OWNER; STAFF nhận danh sách rỗng.

## Danh mục sản phẩm - 22/10/2026
POST /api/operations action=product hoặc updateProduct: OWNER. Payload gồm name, sku, sizeMl (số nguyên 1..100000), price, groupId?, minStock?, description?, imageUrl?. API không nhận unit hoặc stock từ client; sản phẩm mới có đơn vị tồn mặc định `Sản phẩm`, stock vẫn chỉ đổi qua stockMovement. Danh sách sản phẩm trả sizeMl; sản phẩm cũ chưa được backfill.

## Cổng thông tin công khai và API Khách hàng - 22/10/2026
### POST /api/auth/register
- Quyền truy cập: Public. Kiểm tra `Origin`.
- Payload JSON: `name: String` (>=2 ký tự), `phone: String` (8..20 ký tự), `email: String` (email hợp lệ), `password: String` (>=6 ký tự).
- Logic: Tạo hoặc liên kết `Customer` cùng spa, tạo `User` với vai trò `CUSTOMER`, cấp phiên `Session` 8 giờ và gán cookie `spacare_session`.
- Trả về: `{ ok: true, role: 'CUSTOMER', name: String }`.

### POST /api/booking
- Quyền truy cập: Public hoặc Khách hàng đã đăng nhập.
- Payload JSON: `serviceId: ObjectId`, `startAt: ISO Date String` (tương lai), `name: String`, `phone: String`, `notes?: String`.
- Logic: Tìm dịch vụ `active=true`, kiểm tra xung đột lịch và tự động gán chuyên viên sẵn sàng `active=true` trong khung giờ. Tạo `Appointment` với trạng thái `CONFIRMED`.
- Trả về: `{ ok: true, appointmentId: ObjectId, serviceName: String, startAt: ISO String, duration: Number }`.

### Phân quyền các API quản trị đối với vai trò CUSTOMER
- Các endpoint quản trị nội bộ: `/api/workspace`, `/api/operations`, `/api/customers`, `/api/customers/[id]/history`, `/api/invoices/[id]`, `/api/payroll`, `/api/products`, `/api/staff/[id]`, `/api/treatment-uses/[id]`.
- Khi người dùng có vai trò `CUSTOMER` gọi vào các endpoint này: Server trả về HTTP 403 Forbidden ngay lập tức.

## Giờ hẹn
`appointment`, `rescheduleAppointment` và `POST /api/booking` kiểm tra giờ Việt Nam: thời điểm bắt đầu không trước 09:00, thời điểm kết thúc không sau 22:00 và cùng một ngày. Trang đặt lịch công khai hiển thị mốc bắt đầu mỗi 30 phút, lọc để dịch vụ kết thúc trước giờ đóng cửa.

## Chống đặt trùng trên web - 23/10/2026
POST /api/booking yêu cầu Origin khớp APP_ORIGIN và header Idempotency-Key dạng UUID. startAt phải là ISO có UTC offset; phone được chuẩn hóa +84 thành 0 và kiểm tra 10–11 chữ số. Không nhận spaId/staffId từ khách. Nếu tất cả nhân viên bận trong khoảng [startAt,endAt), trả HTTP 409 với error: “Khung giờ này đã có lịch, vui lòng chọn giờ khác”. Còn nhân viên rảnh vẫn nhận lịch. Gửi lại cùng key/nội dung trả kết quả đã lưu; key khác nội dung trả 409. Lịch, hồ sơ khách mới, audit và idempotency commit cùng transaction; xung đột không để lại bản ghi một phần.

## Đơn giản phiếu kho - 23/10/2026
stockMovement: {productId,direction,quantity,reason?}. reason không bắt buộc, mặc định chuỗi rỗng, tối đa 2000 ký tự. Backend giữ kiểm tra productId cùng spa và quyền OWNER, transaction/idempotency/audit.

## Ảnh và danh mục sản phẩm công khai - 23/10/2026
POST /api/product-images: OWNER, Origin hợp lệ, multipart image, <=5 MB, định dạng JPG/PNG/WebP kiểm tra bytes; 201 {imageUrl}. Request multipart bị giới hạn 5 MB +64 KB cả khi thiếu Content-Length. GET /api/product-images/[id]: công khai chỉ phục vụ file PRODUCT_IMAGE với MIME đã kiểm tra, nosniff, immutable cache. product/updateProduct chấp nhận imageUrl nội bộ hợp lệ và kiểm tra metadata.spaId từ phiên; URL cũ vẫn dùng được. GET /products: trang công khai danh mục active của spa MVP, tìm tên literal, 12 sản phẩm/trang; không dùng API sản phẩm nội bộ cho khách.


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

API bổ sung / mở rộng (spaId/actorId lấy từ phiên, luôn kiểm tra user active backend):
- POST /api/operations action recordStaffLeave {id?,staffId,startDay,endDay,period,type,paid?,note?}; day cũ vẫn nhận cho tương thích. OWNER hoặc STAFF chính mình, không cho STAFF chọn paid=true.
- `reviewStaffLeave {id,status:APPROVED|REJECTED,paid?}`: chỉ OWNER; `recordWorkday {staffId,day,period,note?}` và `setSalaryPolicy {staffId,standardDays,paidLeaveDays,mode}`: chỉ OWNER.
- sellPackage thêm sellerId tùy chọn (mặc định actor, không mặc định consultant), check nhân sự active cùng spa. payment/allocate/reversePayment qua reverseCash/reverseAllocation tự đồng bộ SaleCommission.
- refundPackage {invoiceId,amount,method,reason,receivedConfirmation:true,exceptionApproved:true,transferReference?}: OWNER, khoản còn được hoàn = paid-refunded; sổ hôm nay OPEN, kiểm tra bằng chứng chuyển khoản; REFUND OUT riêng.
- savePayroll thêm attendanceConfirmed:boolean, advance:number. readPayroll thêm salaryPolicy vào people, workdays/workSummary/workTotal/workPage, leaves và leaveSummary đếm theo đơn vị ngày (0.5), summary.serviceCommission/saleCommission; view=commission hợp nhất hai ledger trước phân trang và tổng hợp. Chặn STAFF xem nhân viên khác.
- Validation Zod trả {error,fields:{tenTruong:thongBaoTiengViet}} để hiển thị lỗi dưới trường; tiền gửi backend vẫn number.


## Thông báo — 23/10/2026
GET /api/notifications: OWNER active, scope phiên; trả 30 items mới nhất (title/body/url/readAt/createdAt), unread toàn bộ và publicKey công khai hoặc null; no-store. POST cùng route kiểm tra origin và OWNER; action subscribe {subscription:{endpoint,keys:{p256dh,auth}}}, unsubscribe {endpoint}, read {id}, readAll. Không nhận spaId/userId từ client. read chỉ sửa bản ghi thuộc chính người nhận; unsubscribe chỉ thiết bị của mình. Subscribe chỉ HTTPS dịch vụ push được cho phép; không follow redirect. GET /api/notifications/dispatch: chỉ Bearer CRON_SECRET, xử lý outbox; 401 khi thiếu/sai secret. POST /api/booking thêm Notification trong transaction, gửi push sau commit, không thay response đặt lịch. Cấu hình/giới hạn: PUSH_NOTIFICATIONS.md.


## Nhân viên đăng nhập số điện thoại — 23/10/2026
POST operations user {name,phone,password,cashier?}; updateUser {id,name,phone,cashier}. OWNER/active/cùng spa như trước, backend chuẩn hóa phone và trả 409 khi trùng. Không bắt email, không thay mật khẩu khi sửa thông tin, giữ email cũ. POST /api/auth/login nhận {identifier,password}, identifier là phone hoặc email; giữ tương thích payload {email,password} và {phone,password}. Kiểm tra active/mật khẩu, throttle theo định danh đã chuẩn hóa, không nhận spaId/role từ client; thiếu index LoginAttempt trả 503 trước khi ghi bộ đếm, không tự tạo index trong request. Workspace STAFF list và staff detail của OWNER thêm phone; tìm nhân viên theo phone. Migration indexes: npm run db:staff-phone; chỉ cập nhật indexes, không seed.


## Bỏ ô tham chiếu ảnh chuyển khoản — 23/10/2026
CONFIRMED theo yêu cầu mới nhất: bỏ trường nhập tham chiếu ảnh chuyển khoản trong form thu tiền hóa đơn; không bắt ghi chú thay thế. Quy tắc này thay yêu cầu ghi tham chiếu/ghi chú ảnh khi thu chuyển khoản trước đây. Vẫn bắt xác nhận đã kiểm tra tài khoản và thực nhận tiền, giữ quyền, trạng thái ngày, transaction, idempotency và audit. PROPOSED kỹ thuật: paymentEvidence dùng chung chỉ kiểm tra receivedConfirmation; transferReference vẫn là trường tùy chọn trong API/schema và giữ toàn bộ dữ liệu lịch sử. Không thay quy trình xác nhận buổi liệu trình/chữ ký; tham chiếu chi lương riêng không thuộc thay đổi này.


## Trạng thái sổ hôm nay và mở sổ lặp — 23/10/2026
PROPOSED kỹ thuật theo yêu cầu sửa lỗi danh sách trống nhưng mở sổ báo đã tồn tại: GET workspace thêm todayDay cho OWNER/thu ngân, query trực tiếp cùng spa/ngày Việt Nam và độc lập bộ lọc/phân trang. Trang days không áp dụng từ khóa search vì không có ô tìm kiếm; vẫn giữ lọc trạng thái/khoảng ngày. UI hiển thị rõ hôm nay chưa mở/đang mở/đã chốt; đã mở không hiện nút tạo thêm, đã chốt chỉ OWNER có Mở lại với lý do. openDay trên sổ OPEN trả sổ hiện có, không đổi tiền đầu ngày, không tạo sổ thứ hai; sổ CLOSED trả 409 và không tự mở lại. Giữ transaction, idempotency và audit snapshot thực tế. Không thay chính sách ai được mở/chốt/mở lại hoặc ghi đè dữ liệu lịch sử.


## Xuất PDF hóa đơn và hoa hồng - 23/10/2026
CONFIRMED: PDF để tải, in hoặc chia sẻ hóa đơn khách hàng và bảng kê hoa hồng theo nhân viên/tháng trên máy tính và điện thoại.
PROPOSED kỹ thuật: API chỉ đọc từ phiên active và cùng spa. OWNER xem phạm vi spa; STAFF giữ quyền đọc hóa đơn hiện có, chỉ xuất hoa hồng của mình. Không ghi tài chính hoặc xác nhận thu tiền/chi lương. Bảng kê lấy toàn bộ tháng theo giờ Việt Nam, tách dịch vụ/bán gói, giữ điều chỉnh âm.
GET /api/invoices/[id]/export; GET /api/payroll/export?month=YYYY-MM&employee=<id hoặc rỗng>: trả ExportDocument JSON, private/no-store. Browser tạo file PDF. 401 thiếu phiên, 403 vượt quyền, 404 không có bản ghi đúng phạm vi, 400 bộ lọc sai. Không nhận spaId/actorId từ client.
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

POST /api/operations (phiên active, origin, Idempotency-Key) thêm sellCashCard {customerId,amount,method CASH|BANK_TRANSFER,receivedConfirmation:true,note?}; mệnh giá bằng tiền thực nhận, không hỗ trợ trả thiếu. redeemCashCard {cardId,invoiceId,amount,additionalAmount?:0,method?,receivedConfirmation?}; khi additionalAmount>0 bắt method và xác nhận true. Giảm balance và tăng invoice.paid/cardPaid, ghi CashCardUse và Payment/CashEntry phần thu thêm cùng transaction. SellPackage thêm giftCashCardAmount?:0; dương phải có promotion. Không có API xóa/hoàn/chuyển/nạp thẻ. GET /api/cash-cards?customerId=&invoiceId?=&page=1&usePage=1: phân trang độc lập 10 thẻ/lịch sử; OWNER/thu ngân xem cùng spa, STAFF thường bắt invoiceId trong phạm vi và cùng khách, chỉ thấy lịch sử dùng của hóa đơn đó. CUSTOMER/MANAGER 403. No-store/private. GET invoice thêm giftCards và invoice.cardPaid; PDF giải thích dùng thẻ không phải thu mới.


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


## Gộp bảng mặt và gội — xác nhận 24/10/2026
CONFIRMED: Yến Thương giữ 1 buổi Mặt cơ bản và 11 buổi Gội đầu dưỡng sinh 1; dòng GD 11 trong bảng gội là cùng quyền lợi, không cộng lần hai. Ng T Lệ Quyên còn 1 buổi Gội đầu cấp collagen và được tặng 1 buổi Laser Carbon. Khách thiếu SĐT giữ trống, không tự tạo số giả hoặc nhận SĐT khách phía trước.
PROPOSED kỹ thuật: openingInput.phone cho phép thiếu/null/chuỗi rỗng và chuẩn hóa thành undefined; duplicate detection chỉ kiểm số có thật. Khách thiếu SĐT không tự gộp với bất kỳ hồ sơ thiếu số khác, cùng tên có sẵn hoặc trùng tên trong nguồn phải đối chiếu riêng; tạo Customer không có field phone. Mã batch vẫn bảo vệ retry. Treatment input thêm gift/benefitNote tùy chọn, giữ quyền lợi mặt nạ thêm kèm trong tên liệu trình/chứng từ và audit, không cộng thành buổi gội hay tự đặt giá. Gói GD+CVG giữ nhãn kết hợp và phải ánh xạ với danh mục thực tế trước ghi. Gộp ngoại tuyến ra imports/opening-combined.review.json: 84 khách, 93 dòng quyền lợi/319 buổi, 6 thẻ số dư 14.310.000đ, riêng nợ mỹ phẩm 7.000.000đ; 3 khách chưa có số. Loại 3 dòng quyền lợi lặp và 1 thẻ lặp; lưu provenance hai nguồn trong file review bị Git bỏ qua. Chưa đối chiếu/ghi live.


Hiệu năng Workspace (2026-10-25): `GET /api/workspace?section=customers` trả về khung dữ liệu gọn (người dùng, ngày, danh sách nhân viên trong phạm vi và các collection vận hành rỗng). Danh sách khách và lịch sử sử dụng vẫn lấy qua endpoint `GET /api/customers` có xác thực và phân trang. Hợp đồng các mục khác và quyền backend không đổi.


## KTV thực hiện lịch hẹn có thể để trống (2026-10-25)
ĐÃ XÁC NHẬN theo yêu cầu người dùng: khi đặt lịch có thể để trống `staffId` (chưa phân công); nếu có chọn thì phải là OWNER/STAFF đang hoạt động trong spa của phiên đăng nhập. `Appointment.staffId` là tùy chọn. `CompleteAppointment` và `completeTreatmentAppointment` nhận `staffId` tùy chọn để phân công lịch chưa có KTV trước khi ghi nhận thực hiện, hoa hồng hoặc sử dụng liệu trình có xác nhận; mọi bước nằm trong giao dịch hiện có cùng idempotency và audit. Lịch đã phân công giữ nguyên KTV. ĐỀ XUẤT kỹ thuật: lịch chưa phân công vẫn hiển thị và quản lý được theo phạm vi quyền hiện có của chủ spa/thu ngân; phạm vi của nhân viên thường không đổi. Khi đổi lịch vẫn cần có KTV.


Theo dõi hiệu năng (2026-10-25, ĐỀ XUẤT thiết kế kỹ thuật): các mục lương, hoa hồng, sản phẩm, nhóm sản phẩm, tồn kho và thẻ tiền mặt cũng dùng khung Workspace gọn vì từng bảng gọi API đã xác thực riêng. Điều hướng mềm gắn trực tiếp các bảng này. Tổng tài chính của bảng tổng quan chỉ tính cho mục overview; tổng lượt dùng liệu trình chỉ tính cho treatment_uses. Các tổng khác trong phản hồi mặc định bằng 0 và không phải số liệu bảng tổng quan. Các truy vấn tham chiếu tìm kiếm độc lập chạy đồng thời ngoài giao dịch. `GET /api/workspace` và `GET /api/customers` cung cấp thời lượng auth/data qua Server-Timing, không kèm giá trị yêu cầu hoặc bí mật. Không tạo bộ nhớ đệm tài khoản xuyên yêu cầu hoặc nới quyền xác thực.


Đo tiếp trên production (2026-10-25): các mẫu đọc có xác thực: khách 1316ms (auth 412,5ms, data 619,9ms), hóa đơn 2795ms (auth 422,7ms, data 1888,1ms), lịch hẹn 5401ms (auth 2148,2ms, data 2955,4ms). Đây là các mẫu đơn lẻ, không phải cam kết SLA. Tuyến phản hồi báo `hkg1::iad1`; vùng Atlas chưa được xác minh. ĐỀ XUẤT tối ưu kỹ thuật: đọc trang/danh mục đồng thời; đọc metadata hóa đơn gói/tham chiếu khách đồng thời; đếm và lấy dòng khách đồng thời, vẫn giữ phương án dự phòng trang cuối. Chỉ thay đổi đọc; kiểm tra tài khoản/phạm vi spa và ghi giao dịch backend không đổi. Đo lại sau triển khai; chỉ chọn vùng tính toán sau khi xác minh vùng cơ sở dữ liệu.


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
Thao tác nội bộ `appointment` ghi thông báo lịch vào collection `notifications` hiện có trong cùng giao dịch. Mỗi OWNER đang hoạt động và STAFF đang được phân công nhận một bản ghi; STAFF khác không nhận thông báo. Yêu cầu thử lại theo idempotency không tạo bản ghi trùng. Nội dung thông báo có tên dịch vụ được yêu cầu và giờ hẹn, không có tên hoặc số điện thoại khách. `GET /api/notifications` đã gộp `notifications` và `activitynotifications`; không cần đổi bộ lọc tuyến.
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


## Chọn nhiều liệu trình — 25/10/2026
CONFIRMED phạm vi: một lần đặt lịch/thu ngân có nhiều liệu trình của cùng khách.
PROPOSED kỹ thuật, POST /api/operations giữ xác thực/quyền/idempotency/transaction:
- appointment thêm treatmentIds?: string[] (1–30 ID không trùng), hoặc treatmentId cũ; không gửi cả hai. serviceId là dịch vụ của gói đầu. Backend kiểm mọi gói cùng spa/khách và dùng được tại ngày hẹn; chưa ghi buổi.
- invoice thêm treatments?: [{treatmentId,signature,remainingBefore}] (1–30, không trùng), hoặc treatmentId/signature/remainingBefore cũ; không gửi cả hai kiểu. serviceId là dịch vụ đầu, staffId chỉ nhân viên active OWNER/STAFF. Các dòng additionalServices/additionalProducts vẫn dùng; cashCard bị chặn cho hóa đơn có liệu trình. Mỗi gói có chữ ký/token riêng, trả invoiceId chung.
- completeTreatmentAppointment nhận treatments với đúng tập ID đã đặt, chữ ký/token từng gói; client cũ vẫn gửi signature/remainingBefore khi lịch chỉ có 1 gói. Chỉ chủ/thu ngân/nhân viên được giao hoàn thành. Thiếu một xác nhận hoặc một token cũ rollback tất cả; lịch chưa COMPLETED. Retry đã hoàn thành không trừ buổi lại.
- rescheduleAppointment kiểm tất cả gói khả dụng ngày mới, giữ treatmentIds/requestedServices khi tạo lịch thay thế.
GET invoice detail trả đủ signatures có quyền đọc của mọi buổi trên hóa đơn chung, phân trang như trước; serviceItems/PDF có từng dòng gói 0đ. Không thêm endpoint/import hoặc thay chính sách tiền.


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
PROPOSED kỹ thuật: updateInvoice nhận issuedOn? YYYY-MM-DD, kiểm ngày thực,
không tương lai và cả ngày cũ/ngày mới chưa CLOSED. Đổi ngày cập nhật Invoice.createdAt
về 12:00 Việt Nam; nếu chọn lại cùng ngày giữ giờ cũ. recordedAt giữ thời điểm nhập
thật (chứng từ cũ thiếu trường này dùng createdAt trước sửa). Không đổi ngày thanh
toán, hoa hồng, thực hiện hay ngày bắt đầu/hết hạn liệu trình chỉ vì sửa ngày hóa đơn;
các trường liệu trình vẫn theo form sửa riêng. Giữ transaction, kiểm phiên active,
cùng spa, OWNER, expectedUpdatedAt, idempotency và audit trước/sau. Không backfill
hoặc sửa dữ liệu thật; không schema/index mới.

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
Chỉ cập nhật createdAt/recordedAt/updatedAt, không ghi Payment/CashEntry, không đổi
performedAt, chữ ký/snapshot/digest TreatmentUse, quyền lợi Treatment, Commission,
ngày bắt đầu/hết hạn gói hay lịch hẹn. Vì thế số liệu hóa đơn theo ngày đổi theo
ngày mới, còn sổ tiền/hoa hồng/thực hiện vẫn theo thời điểm ghi nhận riêng.
Control transaction, idempotency fingerprint và audit metadata trước/sau cùng lý
do được giữ. UI có nút Sửa ngày hóa đơn tại danh sách/chi tiết; Sửa hóa đơn trên
buổi liệu trình/đã thanh toán mở form chỉ gồm ngày và lý do. Không schema/index hay
migration mới, không xóa/tạo lại hóa đơn hoặc bút toán để thay ngày.


## Một điểm vào sửa hóa đơn — 26/10/2026
Theo yêu cầu mới nhất, bỏ nút Sửa ngày hóa đơn riêng ở danh sách/chi tiết. Chỉ dùng Sửa hóa đơn; ngày nằm trong form sửa. Với hóa đơn đã thực hiện/đã thanh toán hoặc có buổi liệu trình/sản phẩm, form chỉ cho đổi ngày và nhập lý do qua correctInvoiceDate. Hóa đơn còn đủ điều kiện sửa nội dung/giá dùng updateInvoice như trước. Giữ nguyên phân quyền, kiểm sổ, transaction, idempotency và audit của cả hai action.


### Điều chỉnh ngày thu khi nhập hóa đơn muộn (2026-10-26)

CONFIRMED trước đây: `correctInvoiceDate.adjustPaymentDates: true` là ý định tường minh, độc lập để chuyển ngày giao dịch của các khoản thu trực tiếp CASH/BANK_TRANSFER còn hiệu lực khi người dùng xác nhận chúng thực tế được thu vào ngày đó. Không được suy ra từ `issuedOn` hoặc tự gửi trong luồng Sửa hóa đơn hiện tại; luồng này không hiển thị/gửi cờ. Không chuyển ngày tiền cọc/thẻ; giữ số tiền, công nợ, thời gian ghi nhận Payment.createdAt/CashEntry.createdAt, buổi dùng, chữ ký và hoa hồng.

Ngày thu cũ và mới phải có sổ OPEN; ngày hóa đơn cũ/mới không được CLOSED. Backend kiểm tra cùng spa, phiên/quyền, phiên bản hóa đơn, liên kết Payment–CashEntry; chặn khoản đảo/dùng chung và hóa đơn đã hoàn tiền. Ghi tuần tự trong transaction, tăng Day.revision cho các ngày thay đổi, giữ idempotency và Audit.details gồm adjustPaymentDates, receiptChanges (receiptId, paymentId, amount, method, before, after), lý do và ngày hóa đơn trước/sau. Không tạo khoản thu mới; tổng toàn kỳ không đổi, thực thu theo ngày chuyển theo CashEntry.day.


## Một lần mua nhiều gói dùng chung hóa đơn — 26/10/2026

CONFIRMED theo yêu cầu mới nhất: các gói mới trong cùng lần mua của một khách gộp thành một hóa đơn PACKAGE, nhiều dòng giá và nhiều hồ sơ Treatment độc lập; thu tiền/công nợ trên tổng hóa đơn. Thay thế mô tả checkout trước đây mỗi gói có hóa đơn riêng. Không tự gộp chứng từ lịch sử. Phần dịch vụ đã làm/sản phẩm trong giỏ vẫn theo chứng từ vận hành hiện có; yêu cầu này áp dụng các gói mua mới.

checkout giữ payload actions sellPackage hiện tại; nếu có nhiều dòng sellPackage thì cùng invoiceId, invoiceIds/invoices trả danh sách không trùng, total không đếm lặp. Backend kiểm cùng khách/spa, gói/dịch vụ active, cùng tư vấn/hạn trả; tuần tự trong một Control transaction, idempotency và audit từng gói. Notification chỉ xếp sau khi toàn giỏ hoàn thành để có tổng cuối. GET invoice thêm treatments[] và packageItems; treatment cũ vẫn giữ tương thích. PDF/UI hiện từng dòng gói. Nếu còn index unique cũ trả lỗi 503 hướng dẫn cập nhật index trước, không tự migrate trong request.


## Ẩn liệu trình đã hủy khỏi vận hành — 26/10/2026

CONFIRMED theo phản hồi người dùng: gói đã hủy do hóa đơn nhập nhầm không còn xuất hiện trong Gói của khách hoặc tab liệu trình của hồ sơ khách. Lọc tại backend trước đếm/phân trang, kể cả khi tìm theo khách hoặc lọc quà tặng. Giữ bản ghi nội bộ và audit để đối chiếu điều chỉnh tài chính; không xóa lịch sử liên quan hoặc khôi phục quyền lợi đã hủy. Công cụ bổ sung Hương Lan KL chỉ kiểm trùng các gói chưa CANCELLED, nên gói nhập nhầm đã hủy không chặn việc thêm quyền lợi lịch sử đúng; không sửa hoặc xóa gói đã hủy. Gói còn ACTIVE/PAUSED/COMPLETED khác ngày vẫn chặn để đối soát. Không migration hay sửa dữ liệu thật.

## Chính sách phát hành bảo vệ quyền STAFF — 28/10/2026

CONFIRMED theo chính sách đã chốt trong phiên release: OWNER và STAFF cashier được openDay; chỉ OWNER được closeDay/reopenDay và xem Reports hoặc tổng tài chính toàn spa. Ca trong release này là ngày Việt Nam; không xây hệ thống ca mới. Cashier phải thu được nợ hóa đơn cũ hợp lệ cùng spa.

PROPOSED kỹ thuật thực hiện chính sách: cashier đọc hóa đơn còn nợ chưa CANCELLED không giới hạn ngày tạo, hóa đơn tạo trong ngày, hóa đơn có Payment còn hiệu lực trong ngày và hóa đơn được phân công. Hóa đơn vừa tất toán vẫn tra được trong ngày thu; lịch sử đã tất toán không thuộc các phạm vi này không được mở rộng. Tìm khách cho OWNER/cashier giữ nguyên để phục vụ thu ngân; lịch sử hóa đơn áp dụng invoiceScope theo customerId cùng spa. Payment tiếp tục kiểm tài khoản active/cashier từ DB, cùng spa, hóa đơn chưa CANCELLED, số tiền không vượt nợ, sổ hôm nay OPEN, transaction/idempotency/audit. Không thay quyền allocate theo phân công.

STAFF thường: phạm vi khách lấy từ lịch đã giao hoặc buổi mình ghi/thực hiện; phạm vi Treatment lấy từ treatmentId/treatmentIds của lịch đã giao và buổi mình ghi/thực hiện; TreatmentUse chỉ actorId/staffId của mình. Áp dụng trước count/pagination, tìm trực tiếp ID, lịch sử khách, dữ liệu tham chiếu workspace và thống kê buổi; query customer/search không mở rộng quyền. Không thêm phân công nhân viên theo từng dịch vụ. Không schema/index/migration/backfill. Phần này thay thế mô tả cũ cho rằng phạm vi theo ca chưa đổi.
## Tính toàn vẹn tài chính mức P0 — 30/10/2026

- `approvePayroll`: snapshot gồm `invoiceLineCommissionIds`; cùng transaction gắn `payrollId` cho bốn commission ledgers và trả 409 nếu bất kỳ ID nào thuộc payroll khác hoặc không còn trong snapshot. Ledger đã gắn đúng chính payroll đích được giữ nguyên khi retry/cập nhật nháp rồi duyệt tiếp; `savePayroll` chỉ nạp lại các ledger chưa gắn hoặc đang gắn chính draft đó. Retry cùng idempotency key không ghi lại. Pending lookup loại line ID đã nằm trong snapshot APPROVED/PAID cũ để tương thích dữ liệu trước bản vá mà không backfill.
- `updateInvoice`/`cancelInvoice`: đọc cả `InvoiceLineCommission`; có `payrollId` thì trả 409 vì adjustment chưa được phê duyệt. Hủy đặt amount=0/cancelledAt cho line ledger. Sửa giá nhiều dòng giữ lineId/performerId; đổi tập dịch vụ khi có line ledger trả 409.
- `deleteInvoice`: giữ payload/tên action để tương thích nhưng semantics là vô hiệu hóa có audit, không hard-delete. Đảo các phát sinh đủ điều kiện, giữ Invoice ở CANCELLED và trả cùng invoice ID. Audit transaction lưu snapshot before/after đầy đủ bốn commission ledgers; payroll APPROVED/PAID hiện hành hoặc legacy đều trả 409 và rollback toàn transaction.
- `updateInvoice`, `cancelInvoice` và `deleteInvoice` cùng coi line commission nằm trong payroll APPROVED/PAID legacy cùng spa là đã settled, kể cả khi ledger chưa có `payrollId`; trường hợp này trả 409. `deleteInvoice` cũng trả 409 cho invoice đã CANCELLED. Retry cùng Idempotency-Key trả kết quả cũ, key mới không chạy reversal lần hai.

### Trường lập hóa đơn và thanh toán theo từng dòng
`updateInvoice` giữ nguyên trạng thái chưa phân công KTV trên hóa đơn có định danh từng dòng, kể cả dịch vụ vừa thêm. Trường `performedBy` ở cấp hóa đơn không được dùng thay cho KTV của các dòng đó. Lịch sử hoa hồng theo dòng hiện có vẫn chặn thao tác sửa này với mã 409.
`serviceInvoice.items[]`, `invoice.additionalServices[]` và `invoice.treatments[]` nhận `performerId` tùy chọn. `payment` và `allocate` nhận `lineAllocations[] = {lineId, amount}[]`. Thanh toán một phần trên nhiều dòng còn nợ phải phân bổ tường minh (nếu không trả mã 409). Khi tất toán toàn bộ hoặc chỉ còn một dòng nợ, máy chủ xác định phân bổ duy nhất và lưu vào sổ. Tổng các phân bổ gửi lên phải bằng số tiền nguồn và tham chiếu các dòng riêng biệt của hóa đơn đó.

`redeemCashCard` và `cashCard` nhập trực tiếp nhận `lineAllocations` cho khoản trừ thẻ và `additionalLineAllocations` cho `additionalAmount`. Phân bổ khoản thu thêm được lưu trên Payment riêng, tuyệt đối không lưu trong CashCardUse. Hai nguồn được xác minh và ghi nhận nguyên tử. Từ chối phân bổ khoản thu thêm nếu số tiền thu thêm bằng 0. Đảo Payment chỉ đảo các phân bổ ban đầu của khoản đó và giữ nguyên số dư thẻ/`cardPaid`. Giao diện Thu ngân nhiều dịch vụ lưu hóa đơn trước, sau đó mở luồng thanh toán thẻ để chọn ID dòng ổn định; thanh toán thẻ trực tiếp cho một dịch vụ vẫn nguyên tử.

ĐỀ XUẤT tương thích: hóa đơn hoàn toàn không có ID dòng tiếp tục dùng thanh toán tổng hợp và từ chối phân bổ tường minh. Nếu chỉ một phần dòng có ID hoặc tổng tiền/đã trả của các dòng không khớp tổng tiền/đã trả của hóa đơn, khoản thu mới bị từ chối với mã 409; không phân bổ lại hoặc bổ sung dữ liệu lịch sử. Đảo giao dịch cũ không có phân bổ tiếp tục giữ sổ tổng hợp. Các kiểm tra hiện có về phạm vi, tài khoản hoạt động, quyền OWNER khi đảo, ngày, idempotency và giao dịch vẫn áp dụng.

## Cải tiến API nghiệp vụ — 01/11/2026

### 1. Action `use` — Ghi nhận lượt dùng theo chủ gói

Payload hiện hành theo BR-TRT-OWNER-USE-001

```json
{
  "action": "use",
  "data": {
    "treatmentId": "OBJECT_ID",
    "staffId": "STAFF_OBJECT_ID",
    "remainingBefore": 5
  }
}
```

Mảng sessions[] vẫn nhận nhiều lượt tường minh với staffId/signature/remainingBefore/appointmentId tùy chọn theo schema hiện có. Mỗi phần tử trừ một buổi và lưu TreatmentUse độc lập cho cùng chủ gói; tổng không vượt quota. Chữ ký tùy chọn. Trường người nhận riêng không thuộc payload. Toàn bộ lượt chạy tuần tự trong một transaction, lỗi rollback và retry không trừ buổi hai lần.

### 2. Action `completeTreatmentAppointment` — Hoàn thành lịch theo chủ gói

Mỗi phần tử treatments[] nhận treatmentId, remainingBefore?, signature?. Khách lịch hẹn phải khớp chủ gói; KTV theo lịch/chọn hợp lệ. Ghi nhận từng lượt cho chủ gói, chữ ký chung tùy chọn theo luồng hiện có. Dữ liệu người nhận và chữ ký lịch sử giữ nguyên.

### 3. Action `updateInvoice` — Bảo toàn hạn thanh toán (`dueDate`) khi form bị ẩn
- Khi hóa đơn đã thanh toán đủ (`total - paid <= 0`), giao diện thu ngân và sửa hóa đơn ẩn trường `dueDate`.
- Client không gửi trường `dueDate` trong payload sửa hóa đơn.
- Backend kiểm tra `if (d.dueDate !== undefined) target.dueDate = d.dueDate;` để bảo toàn giá trị `dueDate` ban đầu trong database, không bị xóa hay ghi đè thành `undefined`.

### 4. Action `checkout` — Bán nhiều gói cùng mẫu trong một hóa đơn
- Giỏ hàng cashier chấp nhận nhiều gói cùng hoặc khác loại mẫu (`templateId`), gắn `cartId` duy nhất cho từng dòng gói.
- Tạo một hóa đơn bán gói `PACKAGE` chứa nhiều dòng `packageItems`, gán đầy đủ `packageType`, `totalSessions`, `durationMonths`, `startsOn`, `sellerId`, `sellerName`.
- Khởi tạo số lượng bản ghi `Treatment` tương ứng cho từng dòng gói.
- Giữ vững tính bất biến Idempotency: retry cùng `Idempotency-Key` trả về đúng hóa đơn ban đầu và không nhân đôi số lượng `Treatment` hay hoa hồng tư vấn 5%.

02/11/2026: `sellPackage.dueDate` là tùy chọn. Giá trị trống được chuẩn hóa thành undefined; không tự gán hạn mặc định. Ngày được gửi lên vẫn phải hợp lệ và không trước ngày bán. Quy tắc này cũng áp dụng trong checkout.


### Kiểm chứng đảo khác ngày và sổ CLOSED — 02/11/2026
PROPOSED kỹ thuật, không phải xác nhận chính sách mới: báo cáo và CSV dùng ledger hiện tại theo CashEntry.day, nên khoản gốc đã đảo bị loại cả khi ngày gốc đã CLOSED; bút toán REVERSAL liên kết ở ngày sau cũng bị loại. Ngày chỉ còn các dòng bị loại có thể không xuất hiện trong báo cáo/CSV (không tự thêm hàng 0). Snapshot Day CLOSED (expected, bankNet, counted, difference) giữ nguyên; có thể khác báo cáo tính lại. Xem dữ liệu hoặc export không ghi lại snapshot. Khi OWNER mở lại rồi chốt, preview và backend cùng tính lại theo bộ lọc mới; expectedPreview cũ bị từ chối 409. Không tự mở lại, backfill hoặc tạo khoản cân sổ.
BR-OPEN-005 vẫn PARTIALLY ANSWERED: spa chưa chốt quy trình xử lý sai sót ở ngày đã chốt, lựa chọn mở lại ngày cũ hay điều chỉnh ngày hiện tại, và cách đối soát chênh giữa snapshot với báo cáo tính lại. Test cash-flow-cross-day dùng định danh giả và model doubles để ghi nhận hành vi kỹ thuật hiện có của reversal, readReport, CSV và closeDay/reopenDay; không thay thế kiểm thử MongoDB thực hoặc nghiệm thu chính sách.


## Giá dòng hóa đơn mới (03/11/2026)
ĐÃ XÁC NHẬN: các thao tác tạo qua `POST /api/operations` chấp nhận số nguyên VNĐ không âm (tối đa MAX_MONEY) ở các trường `invoice.total`, `serviceInvoice.items[].total`, `invoice.additionalServices[].total`, `sellPackage.total`, `sellProduct.unitPrice`, `productInvoice.items[].unitPrice` và `additionalProducts[].unitPrice`. Nếu không gửi giá dịch vụ/gói/sellProduct thì vẫn lấy giá mặc định trong danh mục; Thu ngân khởi tạo mọi giá có thể sửa từ danh mục tương ứng. `completeAppointment.total` chấp nhận 0 khi tạo hóa đơn dịch vụ lẻ mới; lượt dùng gói đã mua vẫn có giá 0. Giá âm/thập phân/vượt giới hạn trả 400; khoản thanh toán/cọc/thẻ vẫn phải dương. Tổng và công nợ dùng giá thực tế; hoa hồng cố định dịch vụ và hoa hồng gói theo khoản thu không đổi. Lưu giao dịch bán giá 0 không tạo khoản thu. Các chốt sửa/quyền/giao dịch/idempotency hiện có vẫn giữ nguyên.


## Lương nháp và quản lý ngày nghỉ — 04/11/2026 (ưu tiên mới nhất)
CONFIRMED theo yêu cầu người dùng: chỉ ghi nghỉ, không chấm công hằng ngày hoặc xác nhận đủ công tháng. Lương tháng giữ nguyên khi không nghỉ không lương; nghỉ hưởng lương không tự giảm lương. Giữ lịch sử Workday và snapshot APPROVED/PAID; không migration/backfill hoặc sửa dữ liệu vận hành. Yêu cầu này thay thế phần bắt buộc ghi/xác nhận công trong luồng DAILY trước đây, không xác nhận một công thức giảm lương mới.
OPEN: DAILY trước đây tính theo công thực tế + phép trong hạn mức, không định nghĩa cách giảm lương chỉ từ nghỉ không lương. Chưa chốt mẫu số, ngày lịch/ngày làm, hạn mức và làm tròn của mô hình chỉ ghi nghỉ. Để an toàn, nháp mới/cập nhật giữ nguyên lương cơ bản; có nghỉ không lương phải hiển thị cảnh báo để OWNER đối soát và nhập deductions có lý do nếu cần. Không tự dùng base/26 hay chuyển công thức công thực tế thành công thức nghỉ. Thưởng/phụ cấp thêm tách riêng hoa hồng.
PROPOSED kỹ thuật đang áp dụng: GET payroll chỉ đọc, không âm thầm ghi tài chính qua GET. So sánh snapshot nháp với các ledger hiện tại theo staff/spa/đúng tháng Việt Nam, hiển thị số cũ và mới, yêu cầu Cập nhật nháp cuối kỳ trước duyệt. Không bắt cập nhật sau từng khách. savePayroll thay thế toàn bộ bốn danh sách ID và tổng từng loại trong transaction/idempotency/audit hiện có; không cộng snapshot cũ. Duyệt kiểm tập ID, tiền từng loại và expectedTotal; chặn 409 nếu nguồn đã đổi. APPROVED/PAID không đổi theo phát sinh mới.
Chỉ nghỉ đã duyệt (hoặc legacy đã ghi thiếu status) được thống kê; chặn duyệt lương nếu có nghỉ PENDING trong kỳ. Fingerprint nghỉ/chính sách được đối chiếu trước duyệt, không còn phụ thuộc Workday. Nháp trước phiên bản chỉ ghi nghỉ phải được cập nhật trước khi duyệt nếu digest cũ khác. Dữ liệu đã duyệt/đã chi không tính lại.

- GET /api/payroll salary: rows DRAFT thêm latestServiceCommission/latestSaleCommission/latestCommissionTotal và needsRecalculation dựa trên tập ID cùng tổng từng loại (kể cả thay ID mà tổng giữ nguyên). Trường tổng đã lưu vẫn phản ánh snapshot, không bị ghi đè. IDs nội bộ không trả ra rows. Workday payload cũ tiếp tục chỉ đọc để tương thích.
- GET commission: rows thêm inDraft khi ID có trong snapshot DRAFT đúng nhân viên/tháng; khoản chưa gắn payrollId hiển thị rõ đã có trong nháp hay chưa có snapshot. summary.unsettled giữ nghĩa chưa CHỐT lương và được ghi nhãn “Chưa chốt lương (gồm nháp)”, không đồng nghĩa chưa có snapshot.
- savePayroll không yêu cầu attendanceConfirmed, client cũ gửi vẫn nhận nhưng không dùng tính lương. reviewStaffLeave và recordStaffLeave giữ quyền/trạng thái/phạm vi; Workday cũ không cản ghi nghỉ mới. recordWorkday ngừng ghi, trả 409 “SpaCare chỉ ghi nhận nghỉ phép; luồng ghi ngày công đã ngừng.”; không xóa lịch sử.
- approvePayroll còn nghỉ PENDING: 409 yêu cầu duyệt/từ chối nghỉ rồi cập nhật nháp; nghỉ/chính sách hoặc hoa hồng đổi: 409 yêu cầu cập nhật nháp cuối kỳ. UI quản lý nghỉ có nhân viên, khoảng ngày, số ngày (FULL=1, AM/PM=0.5 mỗi ngày), loại, hưởng lương, trạng thái, lý do và thao tác sửa/duyệt theo quyền.


### Sửa payload tạo/cập nhật Payroll — 04/11/2026
PROPOSED kỹ thuật: savePayroll chỉ lấy rõ salaryPolicy, leaveStats, workdays và attendanceDigest từ kết quả tải nghỉ để lưu snapshot. pendingLeaves là dữ liệu tạm chỉ dùng cho kiểm tra approvePayroll, không thuộc payload tạo/cập nhật và không thêm vào schema. Giữ strict:'throw', kiểm nghỉ PENDING/fingerprint trước duyệt, transaction/idempotency/audit và các quy tắc lương hiện hành. Không migration/backfill hay thay đổi bảng đã duyệt/đã chi.

## GET chi tiết hóa đơn: kỹ thuật viên và khoản thu — 05/11/2026

PROPOSED kỹ thuật: GET /api/invoices/:id giữ invoiceScope và quyền chữ ký hiện có; bổ sung invoice.serviceItems[].performerName (string|null, tra User cùng spa theo performerId từng dòng) và payments:[{_id,amount,method}] từ Payment chưa đảo của đúng hóa đơn/cùng spa, thứ tự createdAt/_id tăng dần. Mỗi Payment là một dòng, không gộp theo phương thức. method là CASH/BANK_TRANSFER từ CashEntry liên kết cùng spa, kind PAYMENT/direction IN/chưa đảo, hoặc null khi thiếu liên kết hợp lệ; UI báo thiếu phương thức và cần đối chiếu, không đoán. Không trả actor/phiếu thu của hóa đơn khác; không đổi API ghi, schema, quyền, lịch sử, tổng tiền/paid hay công nợ. Không có khoản thu trực tiếp thì hiển thị đúng trạng thái đó; không suy cọc/thẻ thành tiền mặt/chuyển khoản.

## POST operations: splitPayment — 05/11/2026

PROPOSED kỹ thuật: action splitPayment, data strict {invoiceId,payments:[{method,amount,receivedConfirmation:true,note?,transferReference?,lineAllocations?}]}. payments có 1–2 khoản dương nguyên VNĐ, phương thức CASH/BANK_TRANSFER không trùng, tổng trong giới hạn tiền và không vượt công nợ. Giao diện bỏ các phương thức có số tiền 0; gửi mảng trống, khoản 0/âm/lẻ, thiếu xác nhận hoặc trùng phương thức bị từ chối. Response {id:invoiceId,invoiceId,paymentIds,message}. Từng phần dùng lại payment hiện có, ghi tuần tự trong một transaction snapshot/majority, cùng Control guard và một Idempotency-Key/fingerprint. Retry cùng khóa/nội dung trả kết quả cũ; đổi payload/actor cùng khóa 409; gửi cạnh tranh khác khóa vẫn kiểm nợ mới nhất.

Quyền/tham chiếu active/cùng spa, OWNER/cashier hoặc STAFF được phân công, invoice chưa CANCELLED/chưa thay thế, sổ ngày thu OPEN, xác nhận thực nhận và hoa hồng nguồn giữ nguyên. lineAllocations thuộc từng phần tử: tổng bằng amount khoản đó; các nguồn được áp dụng tuần tự nên không thể thanh toán trùng dư một dòng. Một nguồn thu một phần trên nhiều dòng còn nợ cần phân bổ tường minh, dù tổng cả lần bằng công nợ. Bất kỳ lỗi phiếu thu/Payment/phân bổ/hoa hồng/audit/idempotency rollback toàn bộ. payment đơn cũ giữ payload và semantics. Không sửa lịch sử hay schema/index.

## Payload từ biểu mẫu thanh toán rút gọn — 05/11/2026

Không đổi action splitPayment hoặc validation backend. Client tự gửi lineAllocations riêng cho mỗi phần tử payments khi chỉ một dòng còn nợ hoặc trả hết nợ; mỗi nguồn vẫn có amount/method/xác nhận riêng. Trả hết bằng hai phương thức không có nghĩa API tự chấp nhận thiếu phân bổ: biểu mẫu tạo các phân bổ rõ ràng, backend kiểm tra như cũ trong cùng transaction. Khi nhiều dòng nợ và trả một phần, biểu mẫu chỉ gửi sau khi phân bổ qua resolve/apply hiện có; phần nhập nằm trong mục thu gọn, có thể mở khi thiếu/sai. Client không ghi invoice hoặc ledger trực tiếp, không đổi endpoint/quyền/schema/index/migration.

## Thu tiền không phân bổ dòng — 05/11/2026 (ưu tiên mới nhất)

Thay thế yêu cầu lineAllocations trong các mục trước: payment {invoiceId,amount,method,receivedConfirmation:true,note?,transferReference?}; splitPayment {invoiceId,payments:[{amount,method,receivedConfirmation:true,note?,transferReference?}]} không yêu cầu và không tạo phân bổ dòng. allocate áp cọc và redeemCashCard/inline cashCard/thu thêm cũng theo tổng nợ. Kiểm tổng không vượt Invoice.total-Invoice.paid tại backend; không kiểm paid/lineId của từng dòng để cho phép thu mới. Mỗi phương thức tạo Payment/CashEntry riêng, transaction/Control/idempotency/audit/phân quyền/sổ ngày giữ nguyên.

Client cũ còn gửi lineAllocations hoặc additionalLineAllocations: field đã deprecated, được bỏ qua trong xử lý, không lưu vào ledger hay audit như một phân bổ đã áp dụng. Payload lịch sử hợp lệ vẫn được chuẩn hóa như trước để giữ fingerprint/idempotency; field lỗi định dạng bị bỏ qua, không trở thành điều kiện bắt nhập lại phân bổ. Amount/method/xác nhận và mọi kiểm tra nghiệp vụ khác vẫn bắt buộc. Không đổi schema đọc lịch sử: dữ liệu phân bổ cũ giữ nguyên. reverseCash/reverseAllocation dùng phân bổ gốc nếu có, không yêu cầu paid từng dòng khớp tổng sau khi có khoản thu mới; thiếu phân bổ ở khoản mới không dẫn đến việc tự tạo phân bổ khi đảo.

## Dịch vụ lặp khi tạo hóa đơn thu ngân — 05/11/2026

serviceInvoice.items[] (1–30 lượt) và invoice.additionalServices[] (tối đa 30 lượt thêm khi ghi buổi) nhận nhiều phần tử cùng serviceId. Mỗi phần tử vẫn kiểm service/performer active/cùng spa, giá nguyên không âm và tổng trong giới hạn. Backend tạo serviceItems/lineId/hoa hồng riêng; không deduplicate serviceId. checkout gọi các action này trong transaction hiện có, một Idempotency-Key, lỗi bất kỳ rollback toàn giỏ. Không đổi payload hoặc buộc client gửi lineId; ID dòng lưu do server cấp. Cùng key/nội dung trả kết quả cũ; nội dung khác cùng key 409. Thanh toán một phần/hai phương thức tiếp tục kiểm tổng nợ hóa đơn, không lineAllocations. Không mở quyền chỉnh lịch sử hoặc thay đổi quy tắc chọn dịch vụ khi đặt lịch công khai/nội bộ.


## KTV bắt buộc theo ngữ cảnh thực hiện — 05/11/2026

PROPOSED kỹ thuật: serviceInvoice.items[].performerId và invoice.additionalServices[].performerId khi ghi buổi bắt buộc ở backend với lỗi 400 chỉ rõ số dòng/tên dịch vụ. invoice.treatments[].performerId bắt buộc từng lượt, kể cả có staffId chung; use dùng staffId đã chọn hoặc staffId từng sessions[]/staffId chung tường minh. Không fallback actorId/createdBy. Legacy invoice {treatmentId,staffId} dùng KTV tường minh cho một buổi. Không đổi shape để giữ idempotency payload cũ: replay key/nội dung đã thành công vẫn trả kết quả đã lưu trước guard mới. Lỗi mới không lưu hóa đơn/buổi/ledger/audit/idempotency dở dang.

invoice {customerId,serviceId,...} không staffId và không liệu trình vẫn cho lập trước thực hiện; sellPackage/productInvoice/sellProduct không bắt KTV. invoice đơn có staffId chọn tường minh giữ luồng ghi thực hiện. Phân công lịch đã lưu là nguồn KTV hợp lệ khi hoàn thành lịch, không phải mặc định từ người tạo. Mọi tham chiếu vẫn cùng spa, tài khoản active/vai trò hợp lệ và quyền hiện có; không đổi khoản thu, hoa hồng, lịch sử, schema/index.


## updateCustomerTreatment — 06/11/2026

POST /api/operations với Idempotency-Key, action updateCustomerTreatment; data strict: `{id,expectedUpdatedAt,expectedUseCount,name,serviceId,totalSessions?,durationMonths?,startsOn?,expiresOn?,notes,reason}`. id là Treatment; expectedUpdatedAt và expectedUseCount lấy từ hồ sơ đã tải mới. CONFIRMED: OWNER sửa cả gói đã dùng/đã thu đủ, bắt lý do/audit trước sau, không sửa tiền hoặc buổi cũ. PROPOSED kỹ thuật: backend kiểm active OWNER, spa/khách mọi tham chiếu, phiên bản và số TreatmentUse thật trong transaction Control; số đếm thay đổi thì trả 409 để xem trước lại, không lưu kết quả khác preview. Chỉ SESSIONS nhận totalSessions (1–10000); TIME nhận durationMonths (1–120), bắt ngày đầu/cuối. Ngày lịch thực, đầu <= cuối. notes tối đa 2000; name/reason không rỗng, tối đa 500. Bỏ ngày tùy chọn của gói buổi có nghĩa xóa ngày đó. Không nhận giá/paid/packageType/customerId/invoiceId. Số dùng/chuyển sổ/trạng thái theo BR-TRT-EDIT-001; không chặn vì PAID/COMPLETED/PAUSED. Gói/chứng từ CANCELLED bị chặn trừ quyền lợi retainedAfterVoid còn hiệu lực; dịch vụ mới active/cùng spa hoặc giữ dịch vụ cũ đã ngừng.

Sai quyền 403; tham chiếu ngoài spa/không tồn tại 404; dữ liệu sai 400; xung đột phiên bản/quyền lợi 409. Kết quả `{id,message}`. Cùng khóa/nội dung trả kết quả cũ, không thêm audit; cùng khóa đổi nội dung trả 409. Lưu thất bại rollback gói/audit/idempotency. GET /api/customers/:id/history?kind=treatments giữ scope/phân trang, thêm canEditTreatments (OWNER), editableServices (chỉ OWNER tại tab liệu trình), rows[].adjustments gồm người sửa, thời gian, lý do, before/after các trường quyền lợi. Không trả toàn bộ audit/nét ký. Lượt dùng tiếp theo đọc Treatment hiện hành; hóa đơn mua/packageItems và TreatmentUse cũ giữ snapshot gốc. updateInvoice không thay đổi.
