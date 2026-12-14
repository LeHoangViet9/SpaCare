# SpaCare — Mô hình dữ liệu

## Điều chỉnh tiền đầu ngày — 14/12/2026

Không thêm field, collection, index hay migration. `Day.opening` hiện có được cập nhật riêng bởi action OWNER `adjustDayOpening`, chỉ khi cùng spa/ngày còn `OPEN`. Client gửi `id`, `day`, `expectedOpening`, số `opening` mới và `reason`; backend xác minh active OWNER, phạm vi tenant, ngày không ở tương lai, số tiền hợp lệ và opening chưa đổi. Transaction hiện hữu tuần tự hóa theo spa; retry cùng Idempotency-Key trả kết quả cũ, request cạnh tranh dùng opening stale trả 409.

Audit append-only dùng `action=adjustDayOpening`, `targetId=Day._id`, `actorId` và timestamps chuẩn; `details` giữ `dayId`, `before.opening`, `after.opening`, `reason` và `adjustedAt`. Chỉ ghi `Day.opening`; không thay đổi CashEntry hoặc snapshot ngày CLOSED. Tổng quan không thêm dữ liệu: Chi là projection OUT từ CashEntry theo ngày Việt Nam, dùng chung `cashFlowMatch`.

## Adjustment hoàn bù lượt liệu trình và chuyển khách an toàn — 08/12/2026

CONFIRMED theo `BR-INV-CORRECT-VOID-002`. Thêm collection append-only `TreatmentUseAdjustment`:

Action `treatment` tạo gói có `totalSessions` và lưu `packageType: SESSIONS`; hồ sơ lịch sử thiếu loại gói không được tự bổ sung.

- `spaId`, `treatmentUseId`, `treatmentId`, `invoiceId`, `actorId`, `reason`, `kind: SESSION_RESTORATION`, `effectiveUseDelta: -1`, `before`, `after`, timestamps. Các projection chỉ trừ lượt khi toàn bộ liên kết nguồn và actor cùng spa hợp lệ, không trùng; dữ liệu thiếu/sai giữ nguyên lượt đã dùng và khóa thao tác nhạy cảm để OWNER đối soát.
- Unique index `{spaId:1,treatmentUseId:1}` chống hoàn cùng lượt kể cả idempotency key khác; index đọc `{spaId,treatmentId,createdAt:-1}` và `{spaId,invoiceId,createdAt:-1}`.
- Không update/delete `TreatmentUse` gốc. `Treatment.remaining`/`usedSessions` được điều chỉnh cùng adjustment trong transaction sau khi recheck quota nền, counter và toàn bộ lượt/adjustment của liệu trình. Số lượt hiệu lực là lượt gốc trừ adjustment hợp lệ; số thứ tự lịch sử vẫn tăng theo lượt gốc để không trùng sau hoàn.
- Fail-closed: SESSIONS cần quota ban đầu xác định, counter hợp lệ và khớp số lượt hiệu lực; opening balance chỉ qua khi `openingRemaining`, `remaining`, `usedSessions` và lịch sử liên tục chứng minh cùng counter. TIME cần duration/start/end/usedSessions hợp lệ và lịch sử số thứ tự liên tục. Mọi adjustment phải liên kết đúng lượt/liệu trình/hóa đơn nguồn. Appointment được kiểm tra theo ID trực tiếp và tham chiếu cùng spa qua `treatmentId`/`treatmentIds`; thiếu bằng chứng lịch hẹn hoặc gặp lịch chưa hủy chặn hoàn buổi. Thiếu hoặc lệch dữ liệu trả 409, không ghi adjustment/counter. Chữ ký, bằng chứng, hóa đơn SESSION đã thực hiện, ảnh hưởng tài chính hoặc ledger hoa hồng chặn luồng thông thường; hóa đơn SESSION phải cùng spa, khớp lượt và đã CANCELLED.
- `InvoiceAdjustment.reconciliation.returnedTreatmentUses[]` lưu ID lượt, tên gói để hiển thị lịch sử, snapshot counter hiệu lực trước/sau; `returnUseEvidence[]` lưu bằng chứng hóa đơn liên kết để preview/apply phát hiện dữ liệu stale. `packageName` chỉ ở reconciliation, không thuộc schema `TreatmentUseAdjustment`. `Audit.details.reconciliation` giữ cùng bằng chứng. InvoiceAdjustment và Audit giữ lý do, actor, thời điểm và invoice trước/sau.
- Báo cáo buổi nhân viên trừ adjustment đúng một lần khi cùng `spaId`, actor còn tham chiếu trong spa, lượt/liệu trình/hóa đơn nguồn khớp và delta là `-1`; adjustment thiếu/sai/trùng không làm giảm tổng. Không thay đổi TreatmentUse gốc.

J1 — theo OWNER: luồng ghi TreatmentUse hiện tại luôn ghi lượt đã xác nhận thực hiện và không có schema/evidence được xác nhận cho lượt chưa thực hiện. Vì vậy restoration bị khóa cho mọi TreatmentUse hiện có; không sửa TreatmentUse hoặc counter để ép khớp. Appointment validation yêu cầu liên kết trực tiếp/cùng treatment khớp spa, customer và service, trạng thái CANCELLED cùng lý do khớp Audit hủy. Chỉ mở lại restoration sau khi OWNER xác nhận một nguồn evidence chưa thực hiện và luồng tạo/audit tương ứng.

CORRECT đổi khách chỉ khi không còn tham chiếu phụ thuộc cần chuyển/đối soát (khoản thu/cọc/thẻ, lịch, lượt, hoa hồng, quà, kho, chuyển sổ hoặc chuỗi chứng từ). Khi hợp lệ, cập nhật `Invoice.customerId` và mọi `Treatment.customerId` chưa dùng cùng transaction; snapshot before/after giữ khách cũ/mới. Mọi tham chiếu được kiểm tra lại cùng spa.

## Ngày nghiệp vụ và nguồn lương — 01/12/2026 (cập nhật 02/12/2026)

Không thêm collection/field/index hoặc migration. Contract hiện có: Invoice.createdAt là ngày hóa đơn (issuedOn chuẩn hóa 12:00 Việt Nam), recordedAt là thời điểm nhập, performedAt là thực hiện. Commission/InvoiceLineCommission/SaleCommission/SharedSaleCommission.earnedAt quyết định kỳ lương; khoản mới và điều chỉnh chưa gắn snapshot chốt lương luôn bám theo ngày nghiệp vụ hóa đơn, không tự đẩy sang tháng kế tiếp chỉ vì có bản ghi Payroll APPROVED/PAID. Chỉ khi ledger gốc của hóa đơn thực sự thuộc snapshot đã chốt (`payrollId` trỏ về payroll không phải `DRAFT`, hoặc ID nằm trong `commissionIds`/`invoiceLineCommissionIds`/`saleCommissionIds`/`sharedSaleCommissionIds` của payroll `APPROVED`/`PAID`) thì mới khóa chuyển kỳ và đẩy bút toán bù sang sau các kỳ đã có snapshot thực tế (`isSettledPayrollSnapshot` / `settledPayrollIdsIn`). Reperiod chỉ đổi earnedAt/updatedAt của ledger chưa chốt trong transaction Control; giữ _id/createdAt/amount/source và tất cả dấu thời gian nghiệp vụ khác. Payroll `DRAFT` và các bản ghi `APPROVED`/`PAID` cũ không có bằng chứng ledger snapshot giữ nguyên dữ liệu lưu trữ trong DB; khi đọc GET (`readPayroll` / `salaryOverviewRows`), bảng lương dự kiến/động được tính trực tiếp từ ledger theo `earnedAt`, còn snapshot đã chốt thực sự được bảo toàn nguyên vẹn. Chi tiết [INVOICE_BUSINESS_DATE.md](INVOICE_BUSINESS_DATE.md).

## PlatformImportBatch — 01/12/2026

PROPOSED kỹ thuật: model nền tảng riêng, actorId/targetSpaId từ backend; kind CUSTOMERS/SERVICES/PRODUCTS, policy SKIP/ERROR, state PREVIEWED/COMMITTED, digest SHA-256, counts, expiresAt, timestamps; rows và createdIds select:false. Rows chỉ chứa trường đã ghép/chuẩn hóa, bị xóa sau commit; createdIds giữ ID bản ghi mới phục vụ đối chiếu, không cấp khả năng rollback. Index targetSpaId + createdAt giảm dần; TTL expiresAt=0 chỉ cho PREVIEWED. Giữ metadata COMMITTED. PlatformAudit thêm action importData, details chỉ batchId/kind/counts. Không thay schema dữ liệu tenant, credentials hoặc timestamps. Setup index qua script quản trị hiện có, API không tự tạo index. Xem [luồng và giới hạn](PLATFORM_DATA_IMPORT.md).

## Người bán/KTV từng dòng — 30/11/2026

Invoice.productItems bổ sung productSellerId/productSellerName, snapshot tên nhân sự từ backend. serviceItems (và snapshot dòng chứng từ) bổ sung performerIds[]/performerNames[], theo thứ tự chọn; performerId vẫn là người đầu để tương thích ledger hoa hồng một người. Reader/PDF dùng đủ tên, fallback về người cũ nếu chưa có mảng. productSellerId/productSellerName cấp Invoice giữ tương thích nguồn một người cũ, không dùng để ghi đè người bán của từng dòng. sellProduct mới cũng có snapshot productItems, vẫn giữ field gốc.

SaleCommission PRODUCT_SALE có một delta mỗi người/nguồn, productItems chỉ snapshot phần người đó bán. Giữ nguyên unique index `(spaId,sourceType,sourceId)`: sourceId mới là 24 ký tự hex đầu SHA-256 của sourceType/ID nguồn/staffId; paymentId giữ ID khoản thu khi có. Điều chỉnh giữ adjustmentId và originalLedgerIds. Không đổi index vận hành/collection hay backfill dữ liệu. Invoice.productCommissionVersion=1/productCommissionAccrued tiếp tục là tổng quỹ; legacy không có seller ở dòng dùng snapshot cấp hóa đơn như trước.

## Điện thoại khách và lương nháp — 30/11/2026

Customer.phone tiếp tục optional String; setter trim và chuyển rỗng thành undefined. Không đổi index `{spaId,phone}` hiện có, không thêm unique index và không backfill dữ liệu. Các tham chiếu hóa đơn/lịch hẹn vẫn dùng customerId. Payroll giữ nguyên schema và bốn danh sách ID ledger; mutation tài chính tự tính lại các snapshot DRAFT cùng spa trong transaction, không cập nhật APPROVED/PAID. Audit `recalculateDraftPayroll` ghi trigger và snapshot trước/sau, không chứa thông tin đăng nhập.

Payroll auto-refresh không gán lại `_id`/`spaId`/`createdAt` hoặc timestamp từ `toObject()`. Chỉ cập nhật các field tính toán đã khai báo; createdAt giữ nguyên và updatedAt do Mongoose save quản lý. Không sửa schema hoặc tắt strict/immutable/timestamps để né validation; lỗi sau save vẫn rollback cùng khoản thu/ledger/audit/idempotency.

## Quản trị nền tảng — 30/11/2026

PROPOSED kỹ thuật bổ sung sau review: PlatformRequest.fingerprintVersion=2 bắt buộc trên bản ghi mới; fingerprint chỉ chứa digest metadata không có password. credentialHash optional/select:false giữ hash scrypt có salt của lần tạo OWNER, không có verifier SHA-256 của credential. Không đọc field này qua list/audit hoặc trả API. Bản ghi cũ không được tự nâng version/backfill. OWNER DTO thêm updatedAt; updateOwner/setOwnerStatus đối chiếu thời điểm rồi lưu updatedAt tăng đơn điệu. PlatformAudit.action thêm setOwnerStatus, vẫn dùng whitelist không chứa secret/hash.

Notification/ActivityNotification.pushState thêm SKIPPED cho event bị bỏ qua vì spa ngưng. Suspend cập nhật PENDING thành SKIPPED, không xóa event/thiết bị/lịch sử; index hiện có không đổi. Không hồi sinh event SKIPPED sau kích hoạt lại. Product.imageUrl cũ giữ nguyên khi chỉ đọc; DTO và ba nơi render ảnh chuyển URL managed sang /api/product-images/v2/:id. Upload/cập nhật mới dùng v2, cùng GridFS ID/binary; không migration dữ liệu ảnh lịch sử.

PROPOSED kỹ thuật cho BR-PLATFORM-SPA-001: Spa bổ sung slug (unique partial string, tên index spa_slug_present), active=true và publicEnabled=false, timestamps/strict. Không đổi User.role hoặc tham chiếu spaId tenant. PlatformAdmin riêng có name/email unique/passwordHash select:false/role=PLATFORM_ADMIN/active/revision; PlatformSession có adminId/tokenHash select:false/expiresAt, tokenHash unique và TTL. Cookie riêng, không dùng Session của tenant.

PlatformAdmin.bootstrapKey optional có unique partial string index; CLI dùng giá trị initial để chống tạo hai quản trị đầu tiên đồng thời. PlatformAudit append-only: actorId, targetSpaId, targetOwnerId tùy chọn, action whitelist, details before/after whitelist và timestamps. PlatformRequest: actorId/key unique, fingerprint SHA-256 của lệnh để so retry, result chỉ ID; không lưu payload hoặc mật khẩu. Control của spa dùng chung để tuần tự hóa tạo phiên/đổi OWNER/tạm ngưng với nghiệp vụ đang có. Không xóa dữ liệu nghiệp vụ khi tạm ngưng, chỉ thu hồi Session. Các model mới thuộc allModels; autoIndex vẫn false, phải chuẩn bị index tường minh theo runbook; không tự drop index hoặc backfill.

## Kỳ ghi nhận ledger bán hàng mới — 29/11/2026

PROPOSED kỹ thuật: helper commission-period dùng Payroll cùng spa/staff để tìm kỳ chưa APPROVED/PAID cho earnedAt của SaleCommission/SharedSaleCommission mới. Không đổi schema/index hoặc payroll snapshot; không cập nhật earnedAt bút toán cũ. CashEntry.day/Payment và ngày hóa đơn giữ nguyên.

## Cờ revision khi chuẩn hóa số đã trả — 29/11/2026

PROPOSED kỹ thuật: dùng Invoice.financialRevision đã có để đánh dấu cả thay đổi paid/adjustmentCredit trong CORRECT chỉ sửa metadata sau hoàn tiền. Không thêm field/index hoặc backfill. paid của hóa đơn có revision đã loại khoản hoàn trước; không tiếp tục trừ refunded lịch sử khi tính hoa hồng/nguồn tiền.

## Người thao tác và người bán sản phẩm — 29/11/2026

PROPOSED kỹ thuật thực hiện BR-PRODUCT-SELLER-001 CONFIRMED: tái sử dụng Invoice.productSellerId/productSellerName để lưu User được chọn đã xác thực active/role/cùng spa. Invoice.createdBy/creatorName, StockMovement.actorId/actorName và Audit.actorId tiếp tục lấy phiên backend, có thể khác người bán. SaleCommission PRODUCT_SALE.staffId/staffName lấy snapshot người bán trên Invoice, không lấy người thu khoản tiếp theo. Không thêm schema/index/collection hoặc migration/backfill; lịch sử và version tính 5% hiện có giữ nguyên.

## Snapshot hoa hồng sản phẩm — 29/11/2026

PROPOSED kỹ thuật cho BR-PRODUCT-COMMISSION-001 CONFIRMED: Invoice thêm productSellerId/productSellerName, productCommissionVersion=1 và productCommissionAccrued. Chỉ khởi tạo khi bán mới qua sellProduct/addProducts; không backfill. Product snapshots dùng productItems hoặc các field productId/productName/productUnit/quantity/unitPrice đã có cho bán đơn.

SaleCommission.category mở rộng PRODUCT_SALE (mặc định PACKAGE_SALE giữ nguyên). serviceId vẫn bắt buộc với bán gói, được bỏ với PRODUCT_SALE. Thêm productItems[] {productId,name,unit,quantity,unitPrice,total}, productReceived (thực thu sản phẩm cộng dồn tại bút toán), rate=5, adjustmentId?, originalLedgerIds?. staffId/staffName là snapshot người bán, không tra tên danh mục để thay lịch sử. sourceType PRODUCT_PAYMENT/PRODUCT_ALLOCATION/PRODUCT_REVERSE_PAYMENT/PRODUCT_REVERSE_ALLOCATION hoặc PRODUCT_INVOICE_ADJUSTMENT; sourceId trỏ nguồn/thao tác điều chỉnh. amount hỗ trợ âm; unique (spaId,sourceType,sourceId) hiện có chống trùng và không đổi index/collection.

Payroll.saleCommissionIds và saleCommissionTotal hiện có bao gồm cả bán sản phẩm và bán gói; không thêm danh sách ID song song, không thay snapshot APPROVED/PAID. Các truy vấn ledger, audit, preview và báo cáo tiếp tục cùng spaId. Không chạy setup/migration vào database vận hành.

## Ghi nhận dùng gói theo khách đứng tên — 13/11/2026 (ưu tiên mới nhất)

PROPOSED kỹ thuật theo BR-TRT-OWNER-USE-001, TreatmentUse mới chỉ lưu danh tính chủ gói qua customerId/ownerCustomerId; snapshot giữ customerId/customerName/ownerCustomerId/ownerCustomerName từ khách đã xác minh. Không sinh recipientCustomerId/recipientName/recipientPhone/isShared trên lượt mới hoặc snapshot mới. isShared bỏ default=false để không tự ghi field lịch sử vào dữ liệu mới.

Giữ các field recipientCustomerId/recipientName/recipientPhone/isShared optional trong schema cho dữ liệu cũ. Reader lịch sử, snapshot/digest/chữ ký cũ tiếp tục đọc nguyên trạng. Không migration/backfill/xóa dữ liệu hoặc thay đổi indexes. Các quan hệ TreatmentUse.treatmentId/checkoutInvoiceId, số buổi, thời điểm/KTV, thanh toán và ledger giữ nguyên.

## Projection số buổi khi in — 13/11/2026

PROPOSED kỹ thuật cho BR-INV-PACKAGE-PRINT-001, dùng Treatment.invoiceId/_id/customerId/packageType/totalSessions và TreatmentUse.treatmentId/sessionNumber/snapshot/checkoutInvoiceId. Invoice.packageItems[].treatmentId, treatmentSessions[].treatmentId/treatmentUseId/lineId và treatmentId/treatmentUseId legacy xác định đúng dòng. Projection InvoicePackageProgress chỉ tồn tại khi đọc để xuất, gồm treatmentId, treatmentUseId tùy chọn để ghép từng lượt TIME trên SESSION, cùng totalSessions/sessionNumber/remaining tùy chọn. packageName lấy từ TreatmentUse.snapshot.name hoặc Treatment.name; recipientName chỉ để giữ thông tin người nhận lịch sử đã có. treatmentUseId dùng ghép đúng dòng cho cả TIME và SESSIONS. TIME không có quota hợp lệ chỉ có sessionNumber khi đã dùng; không sinh remaining. Không đổi dữ liệu lưu. Không đổi schemas, indexes hoặc dữ liệu đã lưu.

## Gỡ chương trình giảm giá theo ngày — 11/11/2026 (ưu tiên mới nhất)

CONFIRMED: giữ model DiscountProgram, collection discountprograms và toàn bộ indexes/bản ghi hiện có để bảo toàn dữ liệu. Invoice.discount.programId/programCode/programName cùng type/value/amount và subtotal giữ nguyên để đọc lịch sử. Không migration/backfill/xóa dữ liệu hoặc viết lại hóa đơn, Payment, CashEntry hay audit.

PROPOSED kỹ thuật: bỏ reader cấu hình và logic quản lý/tự áp dụng khỏi runtime. Hóa đơn mới lưu snapshot giảm thủ công theo model hiện hành, không thêm tham chiếu chương trình. Schema cũ vẫn hiện diện trong allModels cho kiểm tra tương thích; điều này không cấp lại API ghi chương trình.

## [Lịch sử — đã được thay thế] DiscountProgram và snapshot — 11/11/2026

PROPOSED kỹ thuật cho BR-DISCOUNT-PROGRAM-001: collection discountprograms qua model DiscountProgram {spaId,code,name,startsOn,endsOn,percent,enabled,scope:ALL_NEW_SALES,createdAt,updatedAt}. Mã ổn định GG + ObjectId in hoa; API không cho sửa code/spaId/scope. Index unique {spaId,code} và lookup {spaId,enabled,startsOn,endsOn}; chồng khoảng được kiểm bởi operations trong Control transaction (unique index đơn không đủ kiểm overlap). Model thêm vào allModels để setup/preflight test biết schema; không tự chạy setup/migration lên production.

Invoice.discount giữ type/value/amount hiện có, thêm optional programId:ObjectId/programCode:String/programName:String. value là phần trăm snapshot, amount là số giảm thực tế; Invoice.subtotal/total/paid vẫn là nguồn tiền cũ. Không join cấu hình hiện tại để hiển thị lịch sử, không backfill invoice cũ. Audit saveDiscountProgram/setDiscountProgramStatus giữ yêu cầu, before/after, actor/thời điểm; audit invoiceDiscount chứa snapshot chương trình trong transaction tạo. Chỉ được xóa cứng chương trình chưa dùng theo yêu cầu mới; không xóa chương trình đã áp dụng hoặc lịch sử tài chính. Không đổi index hóa đơn, Payment, CashEntry, Treatment hoặc hoa hồng.

PROPOSED kỹ thuật bổ sung: deleteDiscountProgram lưu bản cấu hình đầy đủ vào Audit.details.before và after=null trong cùng transaction. Guard kiểm programId dạng ObjectId/string trong Invoice.discount, documentHistory.snapshot.discount/documentHistory.discount, InvoiceAdjustment.before/after.discount và Audit invoiceDiscount.details.discount. Không thêm schema/index hoặc migration cho thao tác xóa; không xóa các tham chiếu để cho phép xóa cấu hình.

## Hạn thanh toán tùy chọn — 11/11/2026

PROPOSED kỹ thuật thực hiện BR-INV-DEADLINE-001 CONFIRMED: tái dùng Invoice.dueDate?: String YYYY-MM-DD hiện có, không schema/index/migration/backfill mới. Input tạo rỗng được chuẩn hóa thành undefined; ngày được kiểm hợp lệ trước lưu, không gán mặc định. Nhánh invoice dùng buổi gói kèm bán thêm cũng lưu hạn đã gửi trên chứng từ mới. Gộp gói giữ hạn chung đã chọn; không mất hạn khi dòng gói đầu thiếu hạn và dòng sau có hạn hợp lệ. Reader trả dueDate đã lưu kể cả đã tất toán; UI/PDF ẩn theo total−paid <= 0. Không thay đổi dữ liệu lịch sử hoặc số dư; chỉnh hạn tiếp tục qua InvoiceAdjustment hiện có.

## Snapshot giảm giá hóa đơn mới — 11/11/2026

PROPOSED kỹ thuật cho BR-INV-DISCOUNT-001: Invoice thêm subtotal?: integer VND 0–MAX_MONEY và discount?: {type: AMOUNT|PERCENT, value: number, amount: integer VND}. Input chỉ nhận type/value; backend tính amount và total=subtotal−amount, lưu cùng transaction hiện có. Không nhận subtotal/amount/tổng sau giảm do client tính. Dòng serviceItems/packageItems/productItems giữ nguyên giá bán trước giảm; paid/debt ở cấp Invoice dùng total sau giảm. Không index/collection/migration/backfill mới. Hóa đơn cũ thiếu field được đọc là không giảm giá, subtotal=total.

Audit invoiceDiscount lưu invoiceId/subtotal/discount/total cùng actorId/thời điểm trong transaction tạo, idempotency bao cả giảm giá và thu tiền. Snapshot giảm giá giữ nguyên qua các luồng chỉnh nội dung/tổng/VOID hiện có; UI/PDF thêm delta Điều chỉnh sau lập = total hiện hành − (subtotal gốc − discount.amount) khi khác 0. Không tạo chức năng cập nhật discount; InvoiceAdjustment trước/sau vẫn giữ đầy đủ snapshot. performerName đã được reader resolve cùng spa theo performerId từng dòng; PDF dùng đúng projection này, không dùng performer chung thay dòng trống.

## Nhận diện dòng trong form sửa thống nhất — 10/11/2026

PROPOSED kỹ thuật cho BR-INV-UNIFIED-EDIT-001 CONFIRMED: không đổi schema/collection/index hoặc migration. reconciliation.content.serviceCorrections[] bổ sung lineNumber (sourceIndex + 1 tại lần sửa) cạnh lineId, serviceName, before/after. Preview, InvoiceAdjustment và audit lưu số dòng cùng lịch sử hiện có; số dòng chỉ để hiển thị, không làm khóa liên kết. Lịch sử cũ thiếu lineNumber vẫn đọc được. Bút toán hoa hồng giữ originalLedgerIds/adjustmentId; không sửa nguồn thu hay snapshot payroll đã chốt khi đổi KTV. canCorrectPerformedServices trong GET giữ tương thích nhưng giao diện không dùng để dựng nút riêng.

## Projection tổng thu/chi theo phương thức — 09/11/2026

PROPOSED kỹ thuật cho BR-CASH-METHOD-001 CONFIRMED: không đổi schema/index/collection hoặc migration. GET reports bổ sung cashIn/cashOut/bankIn/bankOut từ aggregation methods của CashEntry đã lọc spa/ngày và loại giao dịch đảo. GET days chỉ bổ sung bankIn/bankOut cho OPEN từ cùng aggregation với cashIn/cashOut; các tổng là projection, không lưu vào Day. expectedFlowPreview {opening,cashIn,cashOut,bankIn,bankOut} là input đối chiếu tạm thời của closeDay, không được gán vào schema. Day chỉ lưu expected/bankNet/counted/difference theo cơ chế cũ; snapshot CLOSED và lịch sử audit giữ nguyên.

## Tên KTV trong lịch sử đính chính — 08/11/2026

PROPOSED kỹ thuật theo BR-INV-TECH-UI-001 CONFIRMED: không đổi schema/index/migration. reconciliation.content.serviceCorrections[].before/after bổ sung performerName snapshot cạnh performerId có sẵn để hiển thị cũ → mới rõ ràng. InvoiceAdjustment/Audit vẫn lưu các field nguồn, actor, lý do, thời điểm và liên kết commission originalLedgerIds/adjustmentId như trước. Không ghi lại TreatmentUse.signature/performedAt hay Payment/CashEntry khi đính chính KTV độc lập. editContext chỉ phục vụ UI điền sẵn; backend vẫn đối soát lại nguồn và payroll trong transaction.

## Phạm vi nội dung form sửa — 08/11/2026

Lịch sử triển khai theo BR-INV-EDIT-SCOPE-001: trước đây không chuyển khách. Quy tắc này được mở có điều kiện bởi `BR-INV-CORRECT-VOID-002`; xem thiết kế dữ liệu và guard hiện hành ở phần đầu tài liệu. Các giới hạn loại dòng/nguồn lịch sử vẫn giữ nguyên.

## Liên kết đảo khoản thu khi hủy — 08/11/2026

PROPOSED kỹ thuật theo BR-INV-VOID-RECEIPTS-001 CONFIRMED, không đổi schema/index/migration. Payment.reversed và CashEntry.reversed đánh dấu nguồn; giữ amount/day/createdAt/receiptId gốc. CashEntry mới kind REVERSAL, direction OUT, originalId = nguồn PAYMENT, cùng amount/method/customerId/spa, actorId từ phiên, day ngày thao tác và note chứa mã InvoiceAdjustment/lý do. Unique {spaId,originalId} hiện có chống ghi trùng; liên kết invoice qua Payment.receiptId và history điều chỉnh.

InvoiceAdjustment mode VOID được dùng cả cho hủy lần đầu và hoàn tất đảo ở invoice đã CANCELLED. previousAdjustmentId nối chuỗi; before/after và actorId/reason/createdAt giữ bằng chứng. reconciliation.mistakenReceipts có rows/paymentId/receiptId/amount/method/originalDay/reversalDay, total, books snapshot OPEN đã đối chiếu; createdReceiptReversals thêm reversalId thực tế. changedFields gồm reversedReceipts. Audit.details.mistakenReceiptsConfirmed ghi xác nhận, reconciliation lưu liên kết. Invoice CANCELLED vẫn total/paid=0; giảm adjustmentCredit theo nguồn thực bị đảo. cancelledAt/cancelledTotal/cancelReason ban đầu không ghi đè khi xử lý tiếp.

Day.revision tăng ở ngày gốc/ngày thao tác; snapshot CLOSED không đổi. Hủy có tiền thật nhưng không chọn nguồn nhập nhầm giữ Payment/CashEntry nguyên trạng và tiền chờ xử lý theo cơ chế đã có. Không tạo Deposit, CashCard hoặc REFUND để che phần lệch.

## Snapshot điều chỉnh nội dung hóa đơn — 08/11/2026

PROPOSED kỹ thuật thực hiện BR-INV-CONTENT-001 CONFIRMED; không thêm collection/index/schema hay migration. Invoice giữ nội dung hiện hành; InvoiceAdjustment.before/after giữ chứng từ đầy đủ trước/sau, previousAdjustmentId nối chuỗi, actorId/reason/createdAt ghi người/lý do/thời điểm. lastAdjustmentId dùng cả chỉnh metadata không thay financialRevision; read history kiểm cả hai. financialRevision chỉ tăng cho vô hiệu hóa, đổi tổng hoặc sửa khoản thu như trước, không tăng chỉ vì sửa mô tả/cấu trúc cùng tổng.

reconciliation.changedFields ghi field thực sự khác. reconciliation.content có patch, before/after dữ liệu form, displayBefore/displayAfter (tên khách/KTV và snapshot dòng), lineTotal/totalAdjustment, stockChanges/planChanges và dependencyToken. Không lưu toàn bộ danh mục/người dùng/payroll vào bản chỉnh nội dung; hash bảo vệ dependency qua preview/apply. Trước/sau đầy đủ và đối soát nguồn tiền hiện có giữ nguyên. Nội dung không đổi không ghi InvoiceAdjustment/Audit nghiệp vụ; Idempotency/Control vẫn do operate quản lý.

Dòng thêm có lineId ổn định theo invoice/phiên bản/key request; sourceIndex xác định dòng gốc trong phiên bản được khóa, không cho trỏ sang hóa đơn khác. Treatment thay/bỏ giữ ID và lịch sử, bỏ dùng status CANCELLED; TreatmentUse/chữ ký không ghi lại. StockMovement bù dùng checkoutInvoiceId, actor, before/after/quantity và reason chứa mã chứng từ điều chỉnh để lần nguồn; các phiếu cũ giữ nguyên. paid theo dòng, phân bổ lịch sử và payroll chốt không được bỏ qua bằng payload.

## Ngày thực nhận ban đầu của Payment — 08/11/2026

PROPOSED kỹ thuật, không schema/index/migration: receivedOn là input nghiệp vụ, được lưu vào CashEntry.day của khoản PAYMENT mới. Payment.receiptId liên kết đúng khoản thu; Payment.createdAt/CashEntry.createdAt giữ thời điểm ghi dữ liệu, không bị thay bằng ngày hồi tố. Không lưu receivedOn vào Invoice hoặc dùng Invoice.createdAt để sửa CashEntry sau này.

payments? ở payload tạo hóa đơn chỉ là lệnh thu nguyên tử, không lưu vào schema Invoice. Tạo trước chứng từ rồi ghi từng Payment/CashEntry/audit tuần tự trong cùng transaction; lỗi bất kỳ rollback tất cả. Audit payment có receivedOn; audit splitPayment nối paymentIds, idempotency ngoài cùng giữ một lần ghi. Day.revision tăng đúng ngày thu được kiểm OPEN; snapshot CLOSED giữ nguyên. Các báo cáo/tổng quan/sổ/chốt đã dùng CashEntry.day nên phản ánh đúng ngày ngay sau tạo, không cần điều chỉnh sau.

## Danh mục nguồn của Sửa gói — 08/11/2026

PROPOSED kỹ thuật theo yêu cầu CONFIRMED mới nhất: tái dùng PackageTemplate và optional Treatment.templateId sẵn có, không thêm schema/index/phân loại/migration. Danh mục hợp lệ là mẫu active có Service liên kết active cùng spa. Service/Product không phải lựa chọn thay thế cho PackageTemplate.

Khi chọn gói, name/serviceId lấy từ mẫu ở backend, templateId trỏ mẫu hiện hành; totalSessions/durationMonths là quyền lợi hiện hành được đối chiếu với số đã dùng. Đây là cập nhật quyền lợi, không sửa snapshot mua trong Invoice.packageItems hoặc lịch sử TreatmentUse. Audit before/after giữ cả templateId, tên/dịch vụ/quyền lợi trước sau. Phần mô tả trước đây templateId luôn bất biến được thay bằng quy tắc chọn mẫu tường minh này. Legacy không liên kết mẫu giữ nguyên dữ liệu khi không chọn mẫu mới, không backfill theo tên.

## Projection khoản thu và lịch sử đính chính — 08/11/2026

PROPOSED kỹ thuật theo BR-INV-RECEIPT-001, không thêm schema/index: Payment.amount và CashEntry.amount/day là projection hiện hành sau xác nhận đính chính. Giữ nguyên _id, receiptId, invoiceId, createdAt và phương thức. InvoiceAdjustment.reconciliation giữ payments/receipts trước sửa, bổ sung receiptChanges[] = {paymentId,receiptId,method,before:{amount,day},after:{amount,day}}. Cùng dữ liệu nằm ở Audit.details.reconciliation; actorId/createdAt/reason, invoiceId và previousAdjustmentId giữ chuỗi đối chiếu đầy đủ. Không cập nhật/xóa chứng từ điều chỉnh cũ.

Invoice.paid/status tính lại từ nguồn sau sửa; thay khoản thu kể cả chỉ ngày thu cũng tăng financialRevision để giữ guard đảo lịch sử hiện có. Day.revision tăng một lần trên mỗi ngày bị ảnh hưởng; chỉ OPEN được sửa nguồn, không thay snapshot expected/bankNet/counted/difference của CLOSED. Báo cáo/tổng quan/sổ/chốt đọc projection CashEntry.day/amount bằng cashFlowMatch, không cộng InvoiceAdjustment.delta.

reconciliation.cashImpact={incoming:0,outgoing:0,directReceived: tổng Payment chưa đảo sau sửa}; 0 là không tạo giao dịch thu/chi mới, không có nghĩa báo cáo lịch sử không đổi. receiptChanges mô tả ngày/số thay đổi báo cáo. directReceived trước trừ hoàn, không gồm cọc/thẻ và không phải Invoice.paid. Không migration/backfill hoặc ghi dữ liệu thật.

## Phân tách ngày chứng từ và ngày giao dịch — 08/11/2026

PROPOSED kỹ thuật theo nghiệp vụ CONFIRMED mới nhất: `Invoice.createdAt` là ngày hóa đơn; `Invoice.recordedAt` giữ mốc ghi nhận ban đầu. `CashEntry.day` là ngày giao dịch thu/chi và là nguồn duy nhất cho thực thu theo ngày. Sửa ngày hóa đơn chỉ cập nhật Invoice cùng snapshot trước/sau trong InvoiceAdjustment/Audit; Payment, CashEntry và các bút toán đảo không bị tạo/sửa/xóa. Điều chỉnh ngày không tự đổi snapshot Day đã chốt.

Chỉnh ngày không phải sửa tài chính: vẫn nối `lastAdjustmentId` để giữ lịch sử nhưng không tăng `financialRevision` nếu tổng/trạng thái tài chính không đổi. Chỉ thay đổi tổng tiền hoặc VOID mới đánh dấu financial revision và áp guard điều chỉnh tài chính tương ứng. Vì vậy thao tác đảo giao dịch gốc vẫn hoạt động sau một lần sửa ngày đơn thuần.

## Snapshot ngày và projection hiển thị — 06/11/2026

PROPOSED kỹ thuật: không thêm schema/index trong vòng bổ sung này. CORRECT chỉ nhận total/issuedOn/reason; description và các dòng, số lượng, performer, quyền lợi gốc chỉ đọc và được giữ nguyên. Strict schema từ chối các trường này nếu client gửi thêm. issuedOn cập nhật Invoice.createdAt bằng updateOne overwriteImmutable theo pattern sửa ngày có sẵn, trong cùng transaction với InvoiceAdjustment/Audit/idempotency. Invoice.recordedAt giữ mốc nguồn; before/after giữ createdAt/recordedAt trước sau, reader/PDF thể hiện ngày thay đổi. Không sửa ngày CashEntry/Payment, buổi hoặc ledger hoa hồng.

adjustmentContext là projection chỉ đọc, không lưu vào schema và không tin từ client để bỏ kiểm tra ghi. Phân biệt Treatment.invoiceId là hóa đơn mua trực tiếp với hóa đơn quà: chỉ gói bán trực tiếp yêu cầu entitlementHandling; gói thuộc quà dùng giftHandling. Không đổi các trường lưu lịch sử quyền lợi, khoản thu hoặc payroll.


## Chứng từ điều chỉnh tài chính — 06/11/2026 (ưu tiên mới nhất)

PROPOSED kỹ thuật, nghiệp vụ CONFIRMED tại BR-INV-ADJ-001:
- InvoiceAdjustment mới: spaId, invoiceId/customerId/actorId, mode CORRECT|VOID|REFUND, reason, before/after Mixed, delta, reconciliation Mixed, receiptId?, previousAdjustmentId?, timestamps. Index đọc `{spaId,invoiceId,createdAt:-1}`. Append-only qua operations; invoiceId luôn trỏ Invoice vận hành gốc, before giữ snapshot chứng từ trước điều chỉnh (bao gồm documentHistory cũ nếu có). previousAdjustmentId nối chuỗi; REFUND liên kết CashEntry thực chi. Không cộng InvoiceAdjustment như hóa đơn bán mới.
- Invoice thêm financialRevision?, adjustmentCredit? (tiền trực tiếp còn giữ chờ xử lý, >=0), lastAdjustmentId?. Projection total/paid/status hiện hành thay đổi cùng chứng từ điều chỉnh; dòng dịch vụ/sản phẩm, Payment/CashEntry gốc không thay. Snapshot gốc không bị mất dù projection đã CANCELLED. Invoice.refunded tiếp tục cộng mọi khoản hoàn thực tế; sau revision, paid là tiền đang áp vào hóa đơn đã trừ các khoản hoàn trước đó, không trừ refunded lần hai khi tính hoa hồng.
- Allocation/CashCardUse thêm adjustmentReturned?:number >=0, giữ amount/lineAllocations gốc. Khôi phục balance Deposit/CashCard cùng transaction, chứng từ adjustment lưu nguồn và số trả về. Các thao tác đảo lịch sử cũ bị chặn trên hóa đơn đã revision để tránh trả lại hai lần.
- InvoiceLineCommission thêm sourceType INVOICE_ADJUSTMENT, adjustmentId?, originalLedgerIds?; mỗi bút toán dịch vụ dùng sourceId/lineId mới riêng để giữ unique index production. SharedSaleCommission dùng sourceType INVOICE_ADJUSTMENT/sourceId=InvoiceAdjustment._id và staffId theo unique index sẵn có; reconciliation giữ IDs ledger gốc và thay đổi từng người. Không sửa ledger gốc; các delta được tổng hợp bởi payroll reader/pendingCommissions sẵn có. Payroll APPROVED/PAID và legacy snapshot đã chốt giữ nguyên; DRAFT tự cập nhật tổng và tập ID trong transaction theo BR-PAYROLL-AUTO-DRAFT mới hơn, xóa dấu khi tính thành công.
- Treatment thêm retainedAfterVoid?:boolean cho quyết định giữ quyền lợi sau vô hiệu hóa chứng từ mua. Không sửa TreatmentUse, chữ ký hoặc sessionNumber. updateCustomerTreatment audit thêm rightsImpact: requestedTotalSessions/appliedTotalSessions/remainingBefore/remainingAfter/historicalUsesPreserved/moneyChange=0. Nếu confirmUsedFloor, số yêu cầu chỉ trong audit, tổng hiệu lực không thấp hơn đã dùng.
- StockMovement nhập bù chỉ khi OWNER chọn RETURN, dùng reversalOf trỏ phiếu xuất gốc; giữ phiếu xuất. Quà/thẻ bị thu hồi chỉ phần chưa dùng và có snapshot trước trong adjustment.

Thêm model vào allModels để setup/test schema hiện có biết collection/index; không chạy setup, migration, backfill hoặc kết nối dữ liệu thật trong phiên triển khai. Index/model thay đổi cần chuẩn bị theo quy trình triển khai riêng trước vận hành; không có lệnh tự chạy migration khi mở form.


## Chứng từ thay tư vấn bán gói — 02/11/2026

CONFIRMED về mô hình nghiệp vụ — nguồn: xác nhận chủ spa do người dùng cung cấp ngày 02/11/2026. Duy trì một hóa đơn vận hành, giữ lịch sử bản cũ và mã riêng cho chứng từ thay thế; mọi giao dịch phát sinh sau thay thế phải gắn với chứng từ hiện hành. Bản cũ chỉ để tra cứu, không cộng trùng doanh thu/hoa hồng. Phạm vi V1 đã CONFIRMED: thu đủ bằng một khoản trực tiếp, chưa hoàn/đảo; chặn cọc, thẻ, nhiều khoản thu và hóa đơn hỗn hợp. Các schemas/field và cách lưu trữ cụ thể bên dưới vẫn là PROPOSED kỹ thuật, không được xác nhận chỉ vì đã có code.

Khắc phục P2 (PROPOSED kỹ thuật): SaleCommission/SharedSaleCommission.paymentId?: ObjectId lưu khoản thu nguồn cho ledger REPLACEMENT/REPLACEMENT_REVERSAL. PAYMENT cũ vẫn xác định nguồn bằng sourceId; không backfill. Ledger thay thế thiếu/sai paymentId bị chặn để đối soát, không suy nguồn từ ngày. earnedAt giữ riêng theo từng người/ledger. Audit.details.affectedPayrollPeriods ghi các cặp staffId/month thực sự có ledger đảo/tạo; chỉ draft ở các cặp đó được đánh dấu.

Chứng từ legacy thiếu code: documentHistory lưu legacyInvoiceId (ObjectId gốc), không lưu mã fallback vào code. Hàm historicalInvoiceCode tạo nhãn tra cứu khi đọc; snapshot gốc và liên kết documentId/replacedById giữ nguyên cả sau cấp code cho Invoice vận hành. Migration chỉ phục hồi sequence từ mã được cấp; nhận diện và bỏ qua fallback lịch sử do bản cũ tạo khi snapshot thiếu code/effectiveCode và documentId đúng ID gốc, không sửa/xóa lịch sử. backfillInvoiceCodes nhận onlySpaId? nội bộ để kiểm thử cô lập; CLI không truyền vẫn giữ phạm vi hiện có. Không đổi index hoặc tự chạy migration production.

PROPOSED kỹ thuật additive: Invoice.activeDocumentId?: ObjectId, effectiveCode?: String, documentHistory?: Mixed[]. Giữ một Invoice làm định danh vận hành, code gốc và các liên kết Payment/Treatment/Use/SESSION/Appointment không đổi. Mỗi phần tử lịch sử có documentId/code, status=REPLACED, replacedById/replacedByCode, replacedAt/actorId/reason và snapshot Invoice trước thay (loại documentHistory để tránh lồng chuỗi). Snapshot bất biến, chỉ append; bản cuối trỏ activeDocumentId. Invoice.status vẫn phản ánh thanh toán, không đặt CANCELLED vì thay thế. invoiceCode ưu tiên effectiveCode, còn báo cáo/count chỉ tính Invoice vận hành một lần.

SaleCommission/SharedSaleCommission thêm bản ghi với sourceType REPLACEMENT_REVERSAL, sourceId=ledger gốc bị đảo, amount âm; REPLACEMENT, sourceId=documentId mới, amount dương. Giữ earnedAt gốc, ledger cũ và accrued. Payroll.needsRecalculation?: Boolean đánh dấu draft liên quan trong helper; operate tự tính tổng/bốn tập ID và xóa dấu trước commit nếu tổng hợp lệ, true còn giữ khi tổng âm cần đối soát. savePayroll vẫn tính lại/xóa dấu khi chủ spa chỉnh nháp; approvePayroll chặn dấu còn tồn tại và kiểm số tiền/tập ledger/attendance. Giữ createdAt của DRAFT, timestamps quản lý updatedAt; không đổi schema hoặc APPROVED/PAID. Audit.details giữ Invoice before/after, ledgerBefore/ledgerAfter/ledgerIds, previousDocumentId/documentId, paymentId/receiptId/treatmentIds và lý do; recalculateDraftPayroll ghi snapshot lương trước/sau cùng transaction. Không sao chép nét ký vào audit.

Không thêm collection/index/migration/backfill. Dùng Control.invoiceSequence chung cấp mã mới, đối chiếu mã gốc/hiện hành/lịch sử để chống trùng; code migration cũng xét mã chứng từ thay thế. Không chạy setup hoặc ghi dữ liệu vận hành trong phiên triển khai. Chi tiết: [INVOICE_REPLACEMENT.md](INVOICE_REPLACEMENT.md).

Khắc phục phân bổ 29/10/2026: Payment.lineAllocations lưu riêng tiền thu trực tiếp/thu thêm sau thẻ; Allocation.lineAllocations lưu tiền cọc; CashCardUse.lineAllocations chỉ lưu tiền trừ thẻ. Backend cập nhật Invoice.*Items[].paid và ledger cùng transaction, kiểm tổng paid cấp dòng so với hóa đơn trước thu mới. Chỉ tham chiếu treatmentSessions 0đ trùng lineId với serviceItems được bỏ khỏi phép cộng; vẫn giữ snapshot liên kết. Các sub-schema lineAllocations đặt versionKey:false như schema cha để Mongoose rollback không lỗi __v. Không thêm index, migration hoặc backfill dữ liệu vận hành.

Kiểm toán 29/10/2026: sửa hóa đơn có mã dòng giữ `performerId` trống nếu chưa chọn; không lấy `performedBy` cấp hóa đơn cho dòng mới hoặc dòng cũ. Dòng không có performer giữ commission bằng 0. Không thay schema/index hoặc backfill.

Cập nhật: 20/10/2026. Mô tả code `src/lib/models.ts` và `src/lib/operations.ts` hiện tại; không phải bằng chứng chính sách đã được spa duyệt.

## Quy ước

- MongoDB/Mongoose; `_id` là ObjectId. Tham chiếu cũng là ObjectId, không có foreign key tự động.
- Ngoại trừ Spa, LoginAttempt, Migration, các model bên dưới có `spaId: ObjectId` bắt buộc, `createdAt/updatedAt: Date`; strict schema, không có versionKey.
- Tiền: Number nguyên an toàn, không âm, tối đa 1.000.000.000.000 VNĐ. API yêu cầu khoản thu/chi/phân bổ lớn hơn 0.
- Number thời lượng tính phút; ngày sổ là chuỗi YYYY-MM-DD theo UTC+7; thời điểm là Date.
- Bảng ghi tên model; Mongoose tự suy tên collection. Nguồn chính xác cho trường/default/index là models.ts; không tự đặt index dựa trên tài liệu.

## Các mô hình dữ liệu

| Model | Trường chính và kiểu | Index khai báo ngoài _id |
|---|---|---|
| Spa | name: String; timezone: String, mặc định Asia/Ho_Chi_Minh | Không |
| User | name, email, passwordHash: String; role: OWNER/STAFF; cashier: Boolean=false; active: Boolean=true | email unique toàn hệ thống |
| Session | userId: ObjectId; tokenHash: String; expiresAt: Date | tokenHash unique; expiresAt TTL 0 |
| LoginAttempt | key: String; count: Number; expiresAt: Date; không có spaId/timestamps chung | key unique; expiresAt TTL 0; phải được setup/kiểm tra tường minh trước khi dùng throttle đăng nhập |
| Control | revision: Number=0 | spaId unique |
| Customer | name: String bắt buộc; phone, notes: String | spaId + phone, **không unique** |
| Service | name: String; price: tiền; duration: Number; active: Boolean=true | Không |
| Appointment | customerId, serviceId, staffId: ObjectId; startAt/endAt: Date; notes: String; status: CONFIRMED/COMPLETED/CANCELLED | spaId + staffId + startAt + endAt |
| Invoice | customerId: ObjectId; serviceId: ObjectId tùy chọn; description: String; total/paid: tiền; dueDate: String; status: OPEN/PARTIALLY_PAID/PAID | Không |
| Deposit | customerId: ObjectId; amount/balance: tiền; note: String; receiptId: ObjectId tùy chọn | Không |
| Allocation | depositId, invoiceId, approvedBy: ObjectId; amount: tiền; reason: String; reversed: Boolean=false | Không |
| Payment | invoiceId, receiptId: ObjectId; amount: tiền; reversed: Boolean=false | Không |
| CashEntry | amount: tiền; direction: IN/OUT; method: CASH/BANK_TRANSFER; kind: DEPOSIT/PAYMENT/INCOME/EXPENSE/REVERSAL; day/note: String; actorId: ObjectId; customerId/originalId: ObjectId tùy chọn; reversed: Boolean=false | spaId + day + method; spaId + originalId unique khi originalId tồn tại |
| Treatment | customerId, invoiceId: ObjectId; name: String; totalSessions/remaining: Number; status: ACTIVE/COMPLETED | spaId + invoiceId unique |
| TreatmentUse | treatmentId, actorId: ObjectId; method/reason/evidenceReference/snapshot/digest: String; performedAt: Date | Không |
| Day | day: String; opening: tiền; revision: Number=0; status: OPEN/CLOSED; expected/counted/difference/bankNet: Number; note: String; closedBy: ObjectId tùy chọn; closedAt: Date | spaId + day unique |
| Audit | actorId: ObjectId; action: String; targetId: ObjectId tùy chọn; details: Mixed | Không |
| Idempotency | userId: ObjectId; key/fingerprint: String; result: Mixed | spaId + key unique |
| Migration | version: Number; appliedAt: Date; không có spaId/timestamps chung | version unique |

## Quan hệ và snapshot

`readInvoice.handling` là projection chỉ đọc cho giao diện xử lý sai sót, không
thêm field lưu trữ/index. Đọc Payment/Allocation/CashCardUse, gói/quà/lượt dùng,
lịch hẹn, ledger/payroll và sổ ngày trong cùng spa để giải thích các chặn đã biết.
Các snapshot và lịch sử gốc không bị thay đổi khi mở menu.

- Customer có nhiều Appointment, Invoice, Deposit, Treatment.
- Appointment tham chiếu Service và User (staff); giữ endAt tính khi đặt, sửa duration không tự đổi lịch cũ.
- Invoice giữ description/total từ Service lúc tạo; sửa danh mục không đổi snapshot hóa đơn.
- Deposit và Invoice liên kết nhiều-nhiều qua Allocation. Allocation tăng paid, giảm balance, không tạo khoản thu mới.
- Nhận Deposit tạo CashEntry; mỗi Payment tham chiếu CashEntry nhận tiền. CashEntry đảo tham chiếu originalId, giữ bản ghi gốc. Tổng thu/chi thực tế loại gốc `reversed=true` và bút toán `REVERSAL` có `originalId`; dữ liệu vẫn tra cứu được, còn `REFUND` thật không bị loại.
- Invoice có tối đa một Treatment qua unique index; Treatment có nhiều TreatmentUse.
- Use lưu snapshot JSON và digest cùng tham chiếu xác nhận; API chưa cho sửa/xóa. Digest không được coi là chữ ký số.
- Audit ghi actor/action/target/details, có snapshot chốt/mở lại; không lưu password trong details.

## Bất biến và giới hạn

`0 <= paid <= total`, `0 <= balance <= amount`, số buổi không âm. Operations kiểm tra tham chiếu cùng spa và quyền, cập nhật projection/sự kiện/audit/idempotency trong transaction có Control write guard. Cần MongoDB replica set/Atlas.

Email được trim/lowercase trong operations; unique index không tự chuẩn hóa dữ liệu nhập trực tiếp. Phone chuẩn hóa và kiểm tra trùng ở operations theo spa, **chưa có unique index**. Dữ liệu cũ trùng không được tự xóa/gộp; muốn thêm unique index phải đối chiếu, làm sạch và migration riêng.

Ngừng Service/User đặt active=false, không xóa document; lịch sử còn tham chiếu và hiển thị. Chặn ngừng nếu còn lịch CONFIRMED. Không có thao tác xóa Customer hiện tại.

Session TTL chỉ dọn dữ liệu; auth vẫn kiểm tra hạn và User.active. Không dựa riêng vào TTL để cấp quyền.

## Khởi tạo và thay đổi schema

`scripts/setup.ts` tạo collections/indexes, seed owner và ghi Migration. Không phải Flyway và không nhập SQL cũ. Thay index phải xét dữ liệu đang tồn tại; không tự chạy syncIndexes/xóa dữ liệu vận hành. Thay schema, validation hoặc quyền cần cập nhật tài liệu và kiểm thử liên quan.

## Cập nhật đổi lịch — 20/10/2026

Appointment.status bổ sung POSTPONED; changeReason: String lưu lý do thay đổi gần nhất. startAt/endAt ở lịch hoãn là giờ cũ để tham khảo, không giữ slot. Index hiện tại giữ nguyên, không cần migration dữ liệu cũ; khởi động lại app để nạp schema mới nếu Mongoose đang cache model.

Audit của appointmentStatus/rescheduleAppointment có details.before và details.after gồm giờ, nhân viên, trạng thái trước/sau. Giữ lịch sử nhiều lần đổi trong Audit; changeReason chỉ là giá trị gần nhất. Reschedule giữ độ dài khoảng endAt-startAt cũ. Tổng lịch hôm nay chỉ tính CONFIRMED/COMPLETED, không tính POSTPONED/CANCELLED.

## Liên kết Invoice–Appointment — 20/10/2026

Invoice bổ sung appointmentId: ObjectId tùy chọn. Index {spaId:1, appointmentId:1}, unique=true, partialFilterExpression={appointmentId:{$exists:true}}. Một lịch tối đa một hóa đơn liên kết; hóa đơn không có lịch vẫn hợp lệ. Không thêm appointment.invoiceId để tránh hai nguồn liên kết khác nhau; UI tra Invoice.appointmentId.

completeAppointment ghi Invoice và Appointment.COMPLETED trong transaction cùng Audit/Idempotency. Kết quả có invoiceId; audit có before/after của lịch và invoiceId. Invoice giữ snapshot giá/tên lúc tạo; liên kết hóa đơn cũ giữ total/paid/status. Không tạo CashEntry/Payment/Allocation/TreatmentUse.

Triển khai trên database có sẵn: khởi động lại app để nạp model mới, chạy npm run db:setup để tạo index bổ sung. Setup không đặt lại mật khẩu hay xóa lịch sử; giữ đúng SEED_OWNER_EMAIL cũ tránh seed thêm spa ngoài ý muốn. Chưa chạy setup trên database vận hành trong phiên này. Các invoice cũ không có appointmentId không cần sửa; không tự backfill. Nếu đã có appointmentId trùng hoặc null do nhập tay, đối chiếu trước khi tạo index; không tự xóa dữ liệu.

## Lịch gói và trạng thái thanh toán — 20/10/2026

- Appointment.treatmentId: ObjectId tùy chọn; không có nghĩa là một buổi đã được sử dụng. Lịch không có treatmentId là dịch vụ lẻ.
- Treatment.serviceId: ObjectId tùy chọn cho dữ liệu cũ; khi tạo mới lấy từ invoice. Workspace bổ sung serviceId của gói cũ bằng truy vấn hóa đơn cùng spa nhưng không trả dữ liệu tài chính cho STAFF.
- TreatmentUse.appointmentId: ObjectId tùy chọn; unique partial index {spaId:1,appointmentId:1} khi trường tồn tại. Một lịch chỉ có tối đa một Use; Use thủ công không liên kết lịch vẫn được giữ cho lượt ghi độc lập.
- completeTreatmentAppointment dùng cùng logic xác nhận, snapshot/digest như action use; transaction ghi Use, giảm remaining và hoàn thành Appointment, audit chỉ giữ mã Use và snapshot lịch, không lặp nội dung bằng chứng.
- Invoice.status bổ sung PARTIALLY_PAID; invoiceState(total,paid) là nguồn tính trạng thái cho cập nhật tiền và response workspace. Invoice cũ status=OPEN nhưng paid>0 được hiển thị PARTIALLY_PAID, không tự sửa database khi GET.
- Biến BANK_NAME/BANK_ACCOUNT_NUMBER/BANK_ACCOUNT_NAME/BANK_QR_IMAGE_PATH chỉ là thông tin nhận tiền, không lưu khóa ngân hàng. Ảnh QR đặt dưới public, đường dẫn cùng website (không URL bên thứ ba); QR tĩnh không tự điền số tiền hoặc nội dung hóa đơn.
- Khởi động lại app và chạy db:setup với seed cũ để tạo index bổ sung; không cần xóa/backfill dữ liệu cũ. Không tự gắn gói cho các lịch cũ vì không biết ý định mua lẻ hay dùng gói.

## Dữ liệu demo

scripts/seed-demo.ts tạo fixture tổng hợp chỉ trong spacare_demo, toàn bộ fixture trong một transaction, có marker Idempotency để bỏ qua khi chạy lại. Không có reset/drop/delete hay ghi đè mật khẩu; ngày mẫu neo vào lần seed thành công đầu tiên. Dữ liệu tổng hợp không thay nghiệm thu operations. scripts/dev-demo.ts đặt env demo trước khi Next đọc .env.local, cố định port 3000. Xem DEMO_DATABASE.md.

## Thay đổi kế hoạch — 21/10/2026

Các trường và action dưới đây **chưa có trong code**; được ghi để theo dõi yêu cầu đã xác nhận và thiết kế kế hoạch.

### Treatment — trường bổ sung dự kiến
- `expiresAt: Date` (ngày hết hạn gói) — đã biết khoảng thời hạn theo loại dịch vụ (mặt 1–2 năm, triệt lông 2–5 năm theo BR-PKG-003); cần xác định thời hạn cụ thể từng gói (BR-OPEN-002) và thời điểm bắt đầu tính từ ngày mua hay ngày dùng đầu tiên (BR-OPEN-009).
- `paymentDueDate: String YYYY-MM-DD` (hạn thanh toán gói) — đã biết khách có thể dùng gói trước và trả trong 1–2 tuần (BR-PKG-002); cần xác định số ngày chính xác và thời điểm bắt đầu tính (BR-OPEN-010).
- `pausedUntil: Date` (bảo lưu đến ngày) — spa có thể cho bảo lưu nếu có lý do hợp lý (BR-PKG-004); cần tiêu chí lý do hợp lý và người có quyền duyệt bảo lưu (BR-OPEN-002).
- Khi bổ sung cần cập nhật schema, index nếu có, và chạy db:setup. Dữ liệu gói cũ không tự backfill.

### Action `sellPackage` — dự kiến (chưa thiết kế chính thức)
Tạo Invoice và Treatment trong cùng transaction; không yêu cầu tạo hóa đơn trước. Tên action, payload và phân quyền chưa chốt (BR-PKG-001). Action hiện tại `invoice` rồi `treatment` riêng vẫn giữ cho dữ liệu cũ. Việc nhân viên có được lập hóa đơn dịch vụ độc lập không gắn với lịch hẹn hay không vẫn đang mở (BR-OPEN-001).

### Phân quyền `payment` và `allocate` — mở rộng dự kiến
Theo BR-ACCESS-002: nhân viên phục vụ (được phân công trên lịch hẹn) sẽ được gọi `payment` và `allocate` cho hóa đơn liên quan. Cách xác định “nhân viên phụ trách” trong code (tra lịch hẹn có cùng customerId, sói kiểm tra phạm vi) chưa thiết kế. Code hiện tại: `payment` yêu cầu OWNER/cashier; `allocate` chỉ OWNER.

### Lịch hẹn — luồng xếp lại sau hoãn
Theo BR-TECH-008 cập nhật: khi xếp lại lịch hoãn cần tạo Appointment mới (CONFIRMED) thay vì cập nhận bản ghi POSTPONED cũ. Bản ghi POSTPONED giữ nguyên làm lịch sử. Không thêm trường liên kết giữa POSTPONED và lịch mới nếu chưa có yêu cầu tra cứu chéo.

### Xác nhận buổi liệu trình (TreatmentUse)
Nhân viên cho khách xác nhận buổi liệu trình trên app (BR-TRT-001). Khi không thể xác nhận trên app, phương án thay thế còn mở (BR-OPEN-003); chưa được tự kết luận ảnh chụp gửi nhóm chat là đủ điều kiện làm bằng chứng thay thế.


## Cập nhật ưu tiên theo yêu cầu mới nhất — 21/10/2026

Menu phân cấp có thể thu gọn/mở rộng, dùng chung cấu hình cây trên desktop và mobile. Tổng quan tại `/`; mỗi mục hoạt động mở trang riêng `/workspace/{section}`, hỗ trợ tải lại và Back/Forward. Server kiểm tra phiên và quyền: services/staff/audit chỉ OWNER, days/reports OWNER hoặc thu ngân. Không thay đổi quyền ghi tài chính hay phạm vi dữ liệu API workspace.

Yêu cầu này thay thế mô tả trước về trang Lương/Hoa hồng hiển thị sản lượng: chỉ tạo trang hoạt động khi nghiệp vụ được xác định. Hiện hai mục chỉ ghi “Chưa triển khai”, không liên kết, không có trang hoạt động, schema hoặc API lương/hoa hồng. Không tạo kỳ lương giả hay suy ra hoa hồng từ người ghi buổi. Khi triển khai: backend lấy spaId/actorId từ phiên, STAFF chỉ xem của mình, OWNER xem toàn spa. BR-OPEN-011 (công thức/thời điểm hoa hồng), BR-OPEN-012 (quyền quản lý xem nhân viên khác), BR-OPEN-013 (quy chế và kỳ lương) giữ OPEN. Cấu hình route là thiết kế kỹ thuật; không chốt thêm chính sách tài chính.


## Schema và phạm vi dữ liệu vận hành — 21/10/2026
- Appointment.rescheduledFromId: ObjectId tùy chọn, chỉ gắn cho lịch mới được xếp lại từ POSTPONED. Unique partial index {spaId:1,rescheduledFromId:1} khi trường tồn tại ngăn một lịch hoãn tạo nhiều lịch kế tiếp. Giữ customerId/serviceId/treatmentId/notes và thời lượng lịch cũ; không sửa startAt/endAt/status của lịch cũ khi xếp lại. Lịch CONFIRMED dời giờ vẫn cập nhật tại chỗ như trước.
- sellPackage tạo Invoice (description snapshot tên gói và dịch vụ, total giá bán toàn gói, paid=0, dueDate bắt buộc) và Treatment (invoiceId, customerId, serviceId, name, totalSessions, remaining=totalSessions) cùng transaction. Không thêm hạn trùng lặp trên Treatment: nguồn duy nhất là Invoice.dueDate.
- Payment.transferReference: String tùy chọn, receivedConfirmation: Boolean cho giao dịch mới. CashEntry.transferReference: String tùy chọn để tra sổ. BANK_TRANSFER yêu cầu ghi chú hoặc tham chiếu ảnh đã gửi nhóm; không tải ảnh/base64 hoặc tự xác minh ngân hàng. Audit lưu actor, dữ liệu yêu cầu và liên kết; receivedConfirmation luôn true cho payment mới.
- Allocation.approvedBy giờ có thể là nhân viên được phân công đã thực hiện; không còn hàm ý luôn OWNER. Số dư chỉ giảm đúng số phân bổ; không tạo CashEntry.
- Workspace STAFF thông thường trả các hóa đơn gắn lịch CONFIRMED/COMPLETED của mình (bao gồm hóa đơn gói), cọc của khách các hóa đơn đó và phân bổ cho các hóa đơn đó. Truy vấn quyền không phụ thuộc giới hạn hiển thị 500. canAllocate được server tính cho từng invoice; backend vẫn kiểm tra lại khi ghi. OWNER/thu ngân giữ phạm vi đọc tài chính hiện có. Gói trả thêm paymentDueDate/paymentOverdue từ Invoice, không tự đổi dữ liệu.
Triển khai: khởi động lại app để nạp schema; chạy db:setup trên đúng database cấu hình để tạo index bổ sung sau khi đối chiếu dữ liệu. Không chạy setup lên dữ liệu vận hành trong phiên sửa code. Không xóa/backfill lịch cũ, không ghi đè hạn thanh toán gói cũ.

Sổ thu chi của STAFF thông thường chỉ trả CashEntry có actorId là user phiên hiện tại; không trả dòng tiền toàn spa.


## Schema ký buổi và bảo lưu — 21/10/2026
- Treatment.status thêm PAUSED. holdUntil YYYY-MM-DD, holdReason, heldAt/heldBy ghi lần duyệt/gia hạn gần nhất; resumedAt/resumedBy ghi mở lại; expiresOn tùy chọn lưu ngày sử dụng mới do OWNER duyệt khi mở lại. remaining không đổi bởi các action này. Audit giữ before/after và lý do cho toàn lịch sử các lần bảo lưu/mở lại. Không backfill hạn cho gói cũ; không tự đổi trạng thái theo thời gian.
- TreatmentUse mới: method=DRAWN_SIGNATURE; signature={version:1,strokes:Array<Array<[x,y]>>}, tọa độ chuẩn hóa0..1, tối đa30nét/1000điểm, ít nhất3điểm và có độ dài nét. signature mặc định select:false. signatureDigest SHA-256; sessionNumber; customerId/staffId; snapshot gồm tên khách/gói/người thực hiện, actor, số buổi trước khi ghi, số thứ tự buổi, performedAt và signatureDigest; digest băm snapshot. appointmentId giữ unique partial index cũ.
- Ghi Use, giảm remaining, cập nhật lịch nếu có, Audit và Idempotency cùng transaction. Không ghi bản sao nét ký vào audit/list response. Bản ghi cũ giữ method/reference/snapshot cũ; không migration dữ liệu, không giả tạo chữ ký. Khởi động lại app để nạp schema mới; không cần index mới cho thay đổi này.


## Đọc khách hàng theo trang - 22/10/2026

Không đổi Customer schema/index hay dữ liệu. Endpoint đọc phân trang dùng spaId từ session, sắp createdAt/_id giảm dần để thứ tự ổn định khi cùng thời điểm tạo. Tìm kiếm regex đã escape từ chuỗi literal tối đa 100 ký tự. Count đếm toàn bộ kết quả cùng scope, không đếm trên preview 500 khách. Thiết kế kỹ thuật PROPOSED; đánh giá thêm index theo truy vấn thực tế khi số khách tăng.


## Đọc workspace theo trang - 22/10/2026

Không đổi schema/index. Thay các truy vấn history limit 500 bằng count + skip/limit theo trang; mỗi truy vấn giữ spaId từ session, kèm phạm vi người dùng khi cần. Sắp createdAt/_id giảm dần, lịch sắp startAt/_id. Nạp tham chiếu của trang và các lựa chọn danh mục, hóa đơn còn nợ, cọc còn dư, gói còn dùng được; không nạp toàn bộ lịch sử để phân trang trên điện thoại. Phạm vi cọc/phân bổ STAFF dựa trên toàn bộ hóa đơn được phép, không dựa trên trang hiện tại. Báo cáo group CashEntry theo ngày ở DB trên toàn khoảng lọc; tổng quan/metric không phụ thuộc trang. Audit loại chữ ký, snapshot/digest buổi khỏi list uses. Thiết kế đọc là PROPOSED kỹ thuật.


## Schema thương mại — 22/10/2026
- PackageTemplate (mới, cùng spa/timestamps): name, serviceId, totalSessions 1..1000, price, active. OWNER tạo/sửa/ngừng bán; không xóa cứng hay sửa gói đã gán.
- Customer.consultantId tùy chọn tham chiếu User cùng spa, active khi gán.
- Service.commission: tiền cố định không âm, default0. Invoice.commission tùy chọn snapshot cấu hình, không phải khoản hoa hồng đã được hưởng/trả.
- Invoice thêm createdBy/creatorName, consultantId/consultantName, kind SERVICE/PACKAGE/SESSION/GIFT, promotion, giftOfInvoiceId, treatmentId/treatmentUseId. Các trường mới tùy chọn để giữ hóa đơn cũ. Unique partial {spaId,treatmentUseId} khi treatmentUseId tồn tại; giữ unique appointmentId. Không backfill người tạo/chữ ký hay tạo hóa đơn 0đ cho lịch sử cũ tự động.
- Treatment thêm templateId, giftOfInvoiceId, promotion; giữ một hóa đơn mua riêng mỗi gói qua unique invoiceId hiện có. SESSION invoice tham chiếu Treatment/Use, không tạo Treatment thứ hai.
- Một sale transaction ghi hóa đơn mua + gói chính + từng hóa đơn/gói tặng + audit/idempotency. Mỗi buổi mới ghi Use + invoice0 + trừ buổi + lịch nếu có trong transaction. Không Promise.all ghi trong transaction.
- GET chi tiết mới không trả nét ký nếu không có quyền; không ghi signature vào audit. Lịch sử khách phân trang10, scope từ phiên.
Triển khai: khởi động lại ứng dụng để nạp schema. Chạy db:setup để tạo collection/index bổ sung trên database được cấu hình sau khi đối chiếu; không syncIndexes/drop/backfill, không chạy trên dữ liệu vận hành trong phiên này. Giữ đúng cấu hình seed owner cũ. Chưa thực thi migration trên production.


## Nhóm dịch vụ và dữ liệu tra cứu — 22/10/2026
Service.category: String tùy chọn, backend trim/max100; dữ liệu cũ không nhóm vẫn giữ, không backfill. Không thêm indexes trong thay đổi này; khởi động lại để nạp schema mới. Nhóm gói là nhóm Service liên kết, không thêm nguồn category thứ hai vào PackageTemplate.
Các bộ lọc workspace và số liệu hồ sơ không ghi thêm document. CashEntry.aggregate đếm toàn bộ tập đã lọc cùng scope; ép ObjectId qua cast model trước aggregate. Customer listing tra lastVisit COMPLETED và nextVisit CONFIRMED theo lô trên khách của trang và quyền lịch. Hồ sơ nhân viên không trả password/session. Không xóa hoặc cập nhật lịch sử khi đổi bố cục.


## Schema lương và hoa hồng — 22/10/2026
- User.baseSalary tùy chọn, tiền nguyên không âm, select:false. Chỉ endpoint payroll riêng được select thêm, owner toàn spa/staff chính mình. Workspace/staff/auth không trả lương cơ bản.
- Commission mới: spaId, staffId/staffName, serviceId/serviceName, customerId, invoiceId; sourceType APPOINTMENT|TREATMENT_USE|INVOICE và sourceId; amount snapshot, earnedAt; payrollId tùy chọn chỉ gắn khi duyệt. Unique {spaId,sourceType,sourceId}; unique {spaId,invoiceId}; index {spaId,staffId,earnedAt:-1}. Snapshot tiền không sửa; không xóa, không tự backfill.
- Payroll mới: staffId/staffName, month YYYY-MM, baseSalary, commissionTotal/count, carryoverCount, commissionIds; bonus,deductions,total,note; status DRAFT|APPROVED|PAID; approvedBy/At,paidBy/At,receiptId. Unique {spaId,staffId,month}. Danh sách API không trả commissionIds. Các lần đổi/duyệt/chi có before/after tài chính trong Audit, nguồn Commission giữ liên kết payrollId.
- Phân bổ hoa hồng vào Payroll lọc theo earnedAt trong đúng tháng Payroll.month theo giờ Việt Nam; khoản tháng trước chưa chốt không được chuyển sang Payroll tháng sau. carryoverCount chỉ được giữ để tương thích dữ liệu bảng lương cũ.
- Invoice.performedBy/performedAt cho thực hiện dịch vụ, không phải người tạo hoặc tư vấn. Ca lịch gói Commission lấy Use làm source duy nhất, các invoice SESSION vẫn0đ. Ghi Commission, snapshot người thực hiện, Use/lịch, Audit và Idempotency cùng transaction.
- CashEntry.kind thêm PAYROLL, payrollId/employeeId tùy chọn. Unique partial {spaId,payrollId} khi payrollId tồn tại. Payroll.receiptId trỏ phiếu OUT thực chi. Không tự chuyển khoản ngân hàng hoặc dùng payment khách để trả lương.
- Duyệt chọn/gắn Commission và khóa Payroll cùng transaction/Control guard; ghi chi cập nhật Payroll + CashEntry + Audit/Idempotency cùng transaction, không ghi song song. Đọc aggregate cast ObjectId đúng spa/người dùng.
Triển khai: khởi động lại để nạp schema, chạy db:setup đúng database để tạo collections/indexes mới sau khi đối chiếu, giữ seed owner cũ. Không syncIndexes/drop/backfill hay chạy setup lên database vận hành trong phiên này.


## Cài hoa hồng theo dịch vụ — 22/10/2026
Không thêm schema. Nút Tạo hoa hồng cập nhật Service.commission hiện có; mỗi dịch vụ một mức, không tạo bản ghi Commission thu nhập trước khi thực hiện. Commission.amount và Invoice.commission đã snapshot không bị cập nhật theo cấu hình.

## Dung tích sản phẩm - 22/10/2026
Product thêm `sizeMl: Number` (số nguyên 1..100000) để lưu dung tích một sản phẩm. Form danh mục bắt buộc nhập dung tích ml; `unit` vẫn giữ trong Product/Invoice/StockMovement cho các bản ghi cũ và phiếu kho, sản phẩm mới dùng đơn vị tồn mặc định `Sản phẩm`. Không đổi stock, giá, lịch sử hóa đơn hay phiếu kho. Dữ liệu Product cũ có thể chưa có sizeMl; không backfill giá trị suy đoán.

## Cổng thông tin công khai và tài khoản khách hàng - 22/10/2026
- `User.role` mở rộng enum: `['OWNER', 'STAFF', 'CUSTOMER']`.
- `User.customerId: optionalId` liên kết tùy chọn với tài liệu `Customer` cùng spa.
- Tách bạch dữ liệu công khai: API và Server Component công khai chỉ chiếu các trường `_id`, `name`, `category`, `price`, `duration` của `Service`, tuyệt đối không trả trường nội bộ `commission`.
- Luồng đặt lịch công khai: tạo `Customer` (nếu chưa có) và ghi nhận `Appointment` trạng thái `CONFIRMED` gán nhân viên phục vụ không bị trùng ca.
- Tài khoản CUSTOMER chỉ được xem dữ liệu của chính mình (lịch hẹn, gói liệu trình, hóa đơn) theo `customerId` gắn với tài khoản. Không có quyền truy cập không gian làm việc hoặc các API quản trị nội bộ.

## Đặt lịch web chống trùng - 23/10/2026
Không thêm schema. Public booking dùng Control.revision cùng spa để tuần tự hóa với operations. Customer, Appointment, Audit, Idempotency được ghi tuần tự cùng transaction. Idempotency.key dùng UUID, fingerprint gồm payload chuẩn hóa và ID phiên nếu có. PROPOSED: với khách chưa đăng nhập, Audit.actorId/Idempotency.userId tham chiếu Customer; Audit.details.actorKind=GUEST_CUSTOMER phân biệt với USER. Không suy ra khách vãng lai là nhân viên. Tài khoản đăng nhập được nạp lại active và kiểm tra Customer cùng spa.

## Đơn giản phiếu kho - 23/10/2026
StockMovement.reason giữ kiểu String và lịch sử cũ; phiếu thủ công mới có thể lưu chuỗi rỗng khi không gửi lý do. Không thêm schema hay thay đổi số lượng, snapshot hoặc audit hiện có.

## Ảnh và danh mục sản phẩm công khai - 23/10/2026
PROPOSED kỹ thuật: GridFS bucket product_images gồm product_images.files/chunks, metadata {kind:PRODUCT_IMAGE,spaId,uploadedBy,contentType}. Product.imageUrl dùng /api/product-images/{ObjectId}; backend kiểm tra file cùng spa khi tạo/sửa sản phẩm trong transaction hiện có. Không lưu blob vào Product, không dùng filesystem tạm. Ảnh cũ và ảnh đã tải nhưng chưa gắn vẫn giữ; chưa có cơ chế tự dọn ảnh. Xóa ảnh khỏi form chỉ bỏ tham chiếu khi lưu sản phẩm, không xóa file lịch sử.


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

Schema: User.salaryPolicy select:false; Invoice.sellerId/sellerName/saleCommissionVersion/saleCommissionAccrued/refunded; SaleCommission(spaId,staffId,staffName,serviceId,serviceName,invoiceId,customerId,sourceType,sourceId,amount có thể âm,earnedAt,payrollId); Workday(spaId,staffId,day,period,note,actorId), unique spa/staff/day. StaffLeave giữ day cũ và thêm startDay/endDay/period/paid/status/reviewedBy/reviewedAt. Payroll thêm earnedBase/leaveDeduction/workdays/leaveStats/salaryPolicy/attendanceDigest/attendanceConfirmed/advance/serviceCommissionTotal/saleCommissionTotal/saleCommissionIds, commissionTotal cho phép âm còn total không âm.
Chạy db:setup có kiểm soát khi triển khai để tạo collections/indexes mới. Nó tạo index nghỉ spa/staff/day/period rồi chỉ bỏ unique index cũ chính xác spa/staff/day, không xóa/chỉnh document. Interval uniqueness do Control transaction bảo vệ, để vẫn nộp lại bản từng bị từ chối. Không tự chạy migration lên dữ liệu vận hành trong phiên phát triển. Commission unique invoice cũ giữ nguyên; không có backfill tiền hoặc nhân sự.


## Thông báo — 23/10/2026 (PROPOSED kỹ thuật)
Notification: spaId, userId, appointmentId, title/body/url, readAt, pushState PENDING|SENT, nextAttemptAt, attempts, timestamps. Unique (spaId,userId,appointmentId); index (spaId,userId,createdAt desc) và (pushState,nextAttemptAt). Lưu cùng transaction booking. PushDevice: spaId/userId, endpoint, keys.p256dh/auth, timestamps; endpoint unique, index (spaId,userId). Endpoint/keys là dữ liệu nhạy cảm, không trả trong danh sách/log. allModels bổ sung hai collections/indexes, không reset/backfill. Xem PUSH_NOTIFICATIONS.md.


## Số điện thoại của User — 23/10/2026
User thêm phone tùy chọn ở schema để giữ tài khoản legacy; actions tạo/sửa STAFF bắt buộc phone đã chuẩn hóa. Email ở schema trở thành tùy chọn; OWNER seed và CUSTOMER register vẫn yêu cầu email như cũ. Unique partial indexes user_phone_present {phone:1} với phone kiểu string và user_email_present {email:1} với email kiểu string. Chạy npm run db:staff-phone trước dùng bản mới trên DB cũ: tạo indexes thay thế thành công rồi mới gỡ unique email toàn bộ tài liệu cũ; không sửa/xóa tài khoản. Script chưa chạy trong phiên này; không dùng syncIndexes/dropDatabase. setup.ts cũng gọi migration này. Nếu tạo index lỗi, giữ index cũ và dừng, xử lý trùng thủ công có đối chiếu.


## Bỏ ô tham chiếu ảnh chuyển khoản — 23/10/2026
CONFIRMED theo yêu cầu mới nhất: bỏ trường nhập tham chiếu ảnh chuyển khoản trong form thu tiền hóa đơn; không bắt ghi chú thay thế. Quy tắc này thay yêu cầu ghi tham chiếu/ghi chú ảnh khi thu chuyển khoản trước đây. Vẫn bắt xác nhận đã kiểm tra tài khoản và thực nhận tiền, giữ quyền, trạng thái ngày, transaction, idempotency và audit. PROPOSED kỹ thuật: paymentEvidence dùng chung chỉ kiểm tra receivedConfirmation; transferReference vẫn là trường tùy chọn trong API/schema và giữ toàn bộ dữ liệu lịch sử. Không thay quy trình xác nhận buổi liệu trình/chữ ký; tham chiếu chi lương riêng không thuộc thay đổi này.


## Trạng thái sổ hôm nay và mở sổ lặp — 23/10/2026
PROPOSED kỹ thuật theo yêu cầu sửa lỗi danh sách trống nhưng mở sổ báo đã tồn tại: GET workspace thêm todayDay cho OWNER/thu ngân, query trực tiếp cùng spa/ngày Việt Nam và độc lập bộ lọc/phân trang. Trang days không áp dụng từ khóa search vì không có ô tìm kiếm; vẫn giữ lọc trạng thái/khoảng ngày. UI hiển thị rõ hôm nay chưa mở/đang mở/đã chốt; đã mở không hiện nút tạo thêm, đã chốt chỉ OWNER có Mở lại với lý do. openDay trên sổ OPEN trả sổ hiện có, không đổi tiền đầu ngày, không tạo sổ thứ hai; sổ CLOSED trả 409 và không tự mở lại. Giữ transaction, idempotency và audit snapshot thực tế. Không thay chính sách ai được mở/chốt/mở lại hoặc ghi đè dữ liệu lịch sử.


## Xuất PDF hóa đơn và hoa hồng - 23/10/2026
CONFIRMED: PDF để tải, in hoặc chia sẻ hóa đơn khách hàng và bảng kê hoa hồng theo nhân viên/tháng trên máy tính và điện thoại.
PROPOSED kỹ thuật: API chỉ đọc từ phiên active và cùng spa. OWNER xem phạm vi spa; STAFF giữ quyền đọc hóa đơn hiện có, chỉ xuất hoa hồng của mình. Không ghi tài chính hoặc xác nhận thu tiền/chi lương. Bảng kê lấy toàn bộ tháng theo giờ Việt Nam, tách dịch vụ/bán gói, giữ điều chỉnh âm.
Không thêm schema/index; ExportDocument là DTO tạm thời, không lưu PDF vào database.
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


## BR-CARD-001 — Thẻ tiền mặt khách hàng — 24/10/2026
CONFIRMED theo yêu cầu người dùng: khách mua riêng thẻ (ví dụ 800.000đ), phải thực trả đủ mới phát hành/dùng; dùng cho dịch vụ lẻ (ví dụ 400.000đ còn 400.000đ), không dùng mua gói hoặc sản phẩm. Thiếu số dư được thu thêm tiền mặt/chuyển khoản. Cả thẻ mua và thẻ tặng không hết hạn, không hoàn hoặc đổi tiền mặt. Khi bán gói có thể tặng thẻ với mệnh giá nhập riêng (ví dụ gói 3.000.000đ tặng thẻ 800.000đ); thẻ tặng không làm tăng tiền thực thu. Không đồng nhất thẻ với tiền cọc.
PROPOSED kỹ thuật: OWNER/STAFF có cashier được bán thẻ và phát hành quà cùng sellPackage; nhập đợt khuyến mãi khi tặng. Quà phát hành ngay trong transaction bán gói; chưa chốt quy chế riêng cho gói chưa thu đủ hoặc ngừng/hoàn gói có quà thẻ, nên không tự suy cách thu hồi/đổi giá trị. Bản đầu chặn refundPackage và updateInvoice khi đã phát hành thẻ tặng, để tránh mất đối chiếu; cần spa quyết định workflow xử lý ngoại lệ trước khi hỗ trợ. Bán thẻ chưa sinh hoa hồng bán gói 5%; hoa hồng dịch vụ giữ quy tắc thực hiện hiện hành. Không tự chốt doanh thu kế toán BR-OPEN-006.
PROPOSED kỹ thuật: dùng thẻ theo quyền thu tiền hóa đơn hiện có (OWNER/thu ngân hoặc STAFF phụ trách lịch); cùng spa và cùng khách, chỉ SERVICE hoặc hóa đơn legacy có serviceId và không có liên kết liệu trình. Nhân viên chọn thẻ, số tiền trừ và phần thu thêm, xác nhận trước lưu; không tự trừ chỉ vì mở hóa đơn. Mỗi lần dùng yêu cầu sổ hôm nay đang mở, transaction snapshot/majority với Control guard + Idempotency + Audit. Không âm số dư, không trả vượt công nợ, không dùng thẻ người khác, không ghi CashEntry cho phần trừ thẻ. Quy trình chuyển thẻ, nạp thêm, đảo sử dụng và sửa sai tiền mua thẻ còn OPEN; không triển khai hoàn bằng reverseCash.

PROPOSED schemas bổ sung: CashCard {spaId,customerId,amount,balance,origin PURCHASE|GIFT,receiptId?,sourceInvoiceId?,promotion?,actorId,timestamps}; unique partial (spaId,receiptId), (spaId,sourceInvoiceId), index (spaId,customerId,createdAt desc). CashCardUse {spaId,cardId,customerId,invoiceId,amount,balanceBefore,balanceAfter,actorId,timestamps}, indexes (spaId,customerId,createdAt desc), (spaId,invoiceId), (spaId,cardId,createdAt desc). Ledger không sửa/xóa; không có expires/refund fields. Invoice.cardPaid là phần thanh toán bằng thẻ đã bao gồm trong paid; Invoice.giftCashCardAmount là snapshot mệnh giá quà trên lần bán gói. CashEntry.kind thêm CARD_SALE cho thu mua thẻ; Payment chỉ ghi phần tiền mới thực thu. Không backfill dữ liệu cũ.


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


## Nhiều liệu trình cùng lịch/hóa đơn — 25/10/2026
PROPOSED kỹ thuật, bổ sung tương thích dữ liệu cũ:
- Appointment.treatmentIds?: ObjectId[]; treatmentId giữ gói đầu để tương thích. requestedServices giữ serviceId/tên từng liệu trình đã chọn cho danh sách, lịch và nhắc hẹn. Hoãn/xếp lại sao chép toàn bộ danh sách; dời lịch kiểm tra mọi gói. Kiểm tra sửa/xóa hóa đơn mua gói tra cả treatmentId và treatmentIds.
- Invoice.treatmentSessions?: [{treatmentId,treatmentUseId,name}] liên kết đủ các lần xác nhận. treatmentId/treatmentUseId giữ lần đầu; serviceItems có từng dòng gói 0đ và dịch vụ lẻ. productItems/tổng/hoa hồng theo luồng hỗn hợp hiện có.
- TreatmentUse.checkoutInvoiceId?: ObjectId liên kết từng buổi với hóa đơn chung. Chỉ lượt đầu giữ appointmentId để không thay unique index cũ; snapshot của mỗi lượt vẫn ghi appointmentId. Đọc chữ ký theo checkoutInvoiceId kèm quyền OWNER/người ghi/người thực hiện hiện có.
Không đổi indexes, không backfill/migration hoặc sửa dữ liệu vận hành. Dữ liệu lịch/hóa đơn/buổi cũ vẫn đọc bằng các trường đơn cũ.


## Dự phòng nhắc chốt sổ khi mở ứng dụng — 25/10/2026
Không thêm schema/index. Tiếp tục dùng ActivityNotification.kind=DAY_CLOSE, day, eventKey và unique (spaId,userId,eventKey). Kiểm tra từ polling OWNER chỉ lấy spaId đã xác thực, dùng cùng Control transaction guard với cron/chốt sổ; cùng một ngày/người chỉ một sự kiện dù cron và polling chạy đồng thời. Không tạo hoặc thay đổi Day/CashEntry khi nhắc. Quyền đọc/đánh dấu đã đọc và điều kiện bỏ gửi sau khi CLOSED giữ nguyên.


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


### Điều chỉnh ngày thu khi nhập hóa đơn muộn (2026-10-26)

CONFIRMED trước đây: `correctInvoiceDate.adjustPaymentDates: true` là ý định tường minh, độc lập để chuyển ngày giao dịch của các khoản thu trực tiếp CASH/BANK_TRANSFER còn hiệu lực khi người dùng xác nhận chúng thực tế được thu vào ngày đó. Không được suy ra từ `issuedOn` hoặc tự gửi trong luồng Sửa hóa đơn hiện tại; luồng này không hiển thị/gửi cờ. Không chuyển ngày tiền cọc/thẻ; giữ số tiền, công nợ, thời gian ghi nhận Payment.createdAt/CashEntry.createdAt, buổi dùng, chữ ký và hoa hồng.

Ngày thu cũ và mới phải có sổ OPEN; ngày hóa đơn cũ/mới không được CLOSED. Backend kiểm tra cùng spa, phiên/quyền, phiên bản hóa đơn, liên kết Payment–CashEntry; chặn khoản đảo/dùng chung và hóa đơn đã hoàn tiền. Ghi tuần tự trong transaction, tăng Day.revision cho các ngày thay đổi, giữ idempotency và Audit.details gồm adjustPaymentDates, receiptChanges (receiptId, paymentId, amount, method, before, after), lý do và ngày hóa đơn trước/sau. Không tạo khoản thu mới; tổng toàn kỳ không đổi, thực thu theo ngày chuyển theo CashEntry.day.


## Một lần mua nhiều gói dùng chung hóa đơn — 26/10/2026

CONFIRMED theo yêu cầu mới nhất: các gói mới trong cùng lần mua của một khách gộp thành một hóa đơn PACKAGE, nhiều dòng giá và nhiều hồ sơ Treatment độc lập; thu tiền/công nợ trên tổng hóa đơn. Thay thế mô tả checkout trước đây mỗi gói có hóa đơn riêng. Không tự gộp chứng từ lịch sử. Phần dịch vụ đã làm/sản phẩm trong giỏ vẫn theo chứng từ vận hành hiện có; yêu cầu này áp dụng các gói mua mới.

Invoice.packageItems?: [{templateId?,treatmentId,serviceId,name,total,promotion,giftCashCardAmount}] là snapshot từng gói; tổng total bằng tổng dòng. Treatment.invoiceId trở thành nhiều-một; giữ nguyên tham chiếu cũ. Migration chỉ tạo index nonunique (spaId,invoiceId) tên treatment_invoice_lookup trước, rồi bỏ đúng index unique cũ cùng key. Không xóa/sửa documents; không dùng syncIndexes. Invoice.serviceId giữ dòng đầu để tương thích ledger 5% cũ; description gom tên các gói. Chưa di chuyển hóa đơn lịch sử.

## Chính sách phát hành bảo vệ quyền STAFF — 28/10/2026

CONFIRMED theo chính sách đã chốt trong phiên release: OWNER và STAFF cashier được openDay; chỉ OWNER được closeDay/reopenDay và xem Reports hoặc tổng tài chính toàn spa. Ca trong release này là ngày Việt Nam; không xây hệ thống ca mới. Cashier phải thu được nợ hóa đơn cũ hợp lệ cùng spa.

PROPOSED kỹ thuật thực hiện chính sách: cashier đọc hóa đơn còn nợ chưa CANCELLED không giới hạn ngày tạo, hóa đơn tạo trong ngày, hóa đơn có Payment còn hiệu lực trong ngày và hóa đơn được phân công. Hóa đơn vừa tất toán vẫn tra được trong ngày thu; lịch sử đã tất toán không thuộc các phạm vi này không được mở rộng. Tìm khách cho OWNER/cashier giữ nguyên để phục vụ thu ngân; lịch sử hóa đơn áp dụng invoiceScope theo customerId cùng spa. Payment tiếp tục kiểm tài khoản active/cashier từ DB, cùng spa, hóa đơn chưa CANCELLED, số tiền không vượt nợ, sổ hôm nay OPEN, transaction/idempotency/audit. Không thay quyền allocate theo phân công.

STAFF thường: phạm vi khách lấy từ lịch đã giao hoặc buổi mình ghi/thực hiện; phạm vi Treatment lấy từ treatmentId/treatmentIds của lịch đã giao và buổi mình ghi/thực hiện; TreatmentUse chỉ actorId/staffId của mình. Áp dụng trước count/pagination, tìm trực tiếp ID, lịch sử khách, dữ liệu tham chiếu workspace và thống kê buổi; query customer/search không mở rộng quyền. Không thêm phân công nhân viên theo từng dịch vụ. Không schema/index/migration/backfill. Phần này thay thế mô tả cũ cho rằng phạm vi theo ca chưa đổi.
## P0 payroll và bảo toàn hóa đơn — 30/10/2026

`Payroll.invoiceLineCommissionIds: ObjectId[]` lưu snapshot riêng của ledger `InvoiceLineCommission`; không đổi unique indexes hiện tại. Khi duyệt, backend gắn `payrollId` cho Commission, InvoiceLineCommission, SaleCommission và SharedSaleCommission tuần tự trong cùng transaction, kiểm `matchedCount` bằng số ID snapshot. Draft cũ có line IDs trong `commissionIds` được phân loại lại khi duyệt. APPROVED/PAID lịch sử không tự backfill; line ID đã có trong snapshot khóa cũ được loại khỏi pending để không tính lại ở kỳ sau.

`deleteInvoice` không còn xóa document. Invoice được giữ với `status=CANCELLED`, `cancelledTotal`, `cancelledAt`, `cancelledBy`, `cancelReason`, `total=0`, `paid=0`; audit lưu before/after đủ bốn ledger `Commission`, `InvoiceLineCommission`, `SaleCommission`, `SharedSaleCommission`, gồm ID ledger, spa, invoice, người hưởng, amount, trạng thái và liên kết nguồn. Các ledger được hủy giữ amount=0/cancelledAt; field `cancelledAt` bổ sung cho sale/shared là additive, không đổi index. Hoa hồng đã thuộc payroll APPROVED/PAID, kể cả legacy snapshot chưa gắn payrollId, chặn toàn transaction. Audit chỉ lưu ID khách để liên kết, không sao chép tên/điện thoại. Không thêm/xóa index và không tự migration dữ liệu vận hành.

Payroll APPROVED/PAID cùng spa có line ID trong `commissionIds` hoặc `invoiceLineCommissionIds` cũng là quan hệ settled dù ledger cũ chưa có `payrollId`. `StockMovement.reversalOf?: ObjectId` liên kết movement hoàn kho với movement xuất gốc. Đây là field additive, không có index mới và không cần backfill; chống đảo lặp dựa trên Control transaction, idempotency và `Invoice.status=CANCELLED`.

Thông báo tạo lịch nội bộ tiếp tục dùng collection `notifications` và index unique hiện có `{spaId,userId,appointmentId}`; recipient là OWNER đang hoạt động cùng spa và STAFF đang hoạt động được phân công. Bản ghi được tạo cùng transaction với Appointment, không thêm field/index hoặc migration. `activitynotifications` giữ riêng reminder `APPOINTMENT_REMINDER` được sinh trong cửa sổ 10 phút.

### KTV thực hiện và phân bổ thanh toán theo dòng (ĐÃ XÁC NHẬN)
Các tài liệu con của dòng hóa đơn có thể chứa `lineId`, `performerId` (dòng dịch vụ/liệu trình) và `paid`. Payment và Allocation có thể chứa `lineAllocations[]` với `{lineId, amount}`. Tài liệu cũ không có ID dòng vẫn đọc được; khoản thanh toán phân bổ theo dòng mới sẽ bị từ chối cho đến khi hóa đơn có ID dòng tường minh. Không hàm ý sẽ bổ sung dữ liệu trên Production.

## Cải tiến TreatmentUse và Invoice.packageItems — 01/11/2026

### Cấu trúc TreatmentUse chia sẻ và nhiều lượt dùng (field người nhận chỉ còn phục vụ lịch sử)
- `TreatmentUse.ownerCustomerId?: ObjectId`: Lưu ID khách hàng chủ sở hữu gói liệu trình.
- `TreatmentUse.recipientCustomerId?: ObjectId`: Lưu ID khách hàng thực nhận dịch vụ nếu người nhận đã có hồ sơ trong spa.
- `TreatmentUse.recipientName?: string`: Tên của người thực nhận dịch vụ trong buổi trị liệu.
- `TreatmentUse.recipientPhone?: string`: Số điện thoại liên hệ của người thực nhận dịch vụ.
- `TreatmentUse.isShared?: boolean`: Cờ đánh dấu lượt dùng này là chia sẻ cho người thân/bạn bè (`true`) hay do chính chủ gói sử dụng (`false` hoặc không có).
- Snapshot và digest lịch sử trước BR-TRT-OWNER-USE-001 ghi nhận đầy đủ `ownerCustomerId`, `ownerCustomerName`, `recipientCustomerId`, `recipientName`, `recipientPhone`, `isShared`, cùng thông tin nhân viên thực hiện và chữ ký vector độc lập.
- Tính tương thích: Toàn bộ trường mới là additive (tùy chọn), không phá vỡ schema cũ hay yêu cầu migration database production.

### Mở rộng Invoice.packageItems cho bán nhiều gói
- `Invoice.packageItems[].packageType?: 'SESSIONS' | 'TIME'`: Phân loại gói theo số buổi hoặc thời gian.
- `Invoice.packageItems[].totalSessions?: number`: Số buổi của gói (đối với gói SESSIONS).
- `Invoice.packageItems[].durationMonths?: number`: Thời hạn hiệu lực theo tháng (đối với gói TIME).
- `Invoice.packageItems[].startsOn?: string`: Ngày bắt đầu áp dụng gói (YYYY-MM-DD).
- `Invoice.packageItems[].sellerId?: ObjectId`: Nhân viên tư vấn/bán gói tương ứng cho dòng này.
- `Invoice.packageItems[].sellerName?: string`: Tên nhân viên tư vấn/bán gói tương ứng cho dòng này.
- Cho phép lưu trữ độc lập từng dòng gói khi khách mua cùng lúc từ 2 gói trở lên (kể cả cùng một mẫu `templateId`) trên cùng một hóa đơn thanh toán.

02/11/2026: Hóa đơn PACKAGE được phép không có `dueDate`, tương tự các loại hóa đơn khác. Không migration hoặc thay đổi index; hạn hiện có được giữ nguyên. Bộ lọc quá hạn vẫn yêu cầu có ngày hạn thực và còn công nợ.


### Kiểm chứng đảo khác ngày và sổ CLOSED — 02/11/2026
PROPOSED kỹ thuật, không phải xác nhận chính sách mới: báo cáo và CSV dùng ledger hiện tại theo CashEntry.day, nên khoản gốc đã đảo bị loại cả khi ngày gốc đã CLOSED; bút toán REVERSAL liên kết ở ngày sau cũng bị loại. Ngày chỉ còn các dòng bị loại có thể không xuất hiện trong báo cáo/CSV (không tự thêm hàng 0). Snapshot Day CLOSED (expected, bankNet, counted, difference) giữ nguyên; có thể khác báo cáo tính lại. Xem dữ liệu hoặc export không ghi lại snapshot. Khi OWNER mở lại rồi chốt, preview và backend cùng tính lại theo bộ lọc mới; expectedPreview cũ bị từ chối 409. Không tự mở lại, backfill hoặc tạo khoản cân sổ.
BR-OPEN-005 vẫn PARTIALLY ANSWERED: spa chưa chốt quy trình xử lý sai sót ở ngày đã chốt, lựa chọn mở lại ngày cũ hay điều chỉnh ngày hiện tại, và cách đối soát chênh giữa snapshot với báo cáo tính lại. Test cash-flow-cross-day dùng định danh giả và model doubles để ghi nhận hành vi kỹ thuật hiện có của reversal, readReport, CSV và closeDay/reopenDay; không thay thế kiểm thử MongoDB thực hoặc nghiệm thu chính sách.


## Giá linh hoạt cho hóa đơn mới (03/11/2026)
Quy tắc giá thực tế ĐÃ XÁC NHẬN nằm tại BR-INV-PRICE-001. Các trường hiện có `Invoice.total`, `serviceItems.total`, `packageItems.total` và `productItems.unitPrice/total` lưu số tiền thực tế, kể cả 0; snapshot hoa hồng hiện có tiếp tục theo quy tắc danh mục. Không thêm schema, collection, index, migration hoặc backfill. ĐỀ XUẤT kỹ thuật: hóa đơn mới tổng 0/không nợ có trạng thái PAID (số dư 0); checkout gộp tính lại trạng thái sau khi thêm các dòng gói để dòng đầu giá 0 không khiến hóa đơn còn nợ bị đánh dấu đã thanh toán.


## Lương nháp và quản lý ngày nghỉ — 04/11/2026 (ưu tiên mới nhất)
CONFIRMED theo yêu cầu người dùng: chỉ ghi nghỉ, không chấm công hằng ngày hoặc xác nhận đủ công tháng. Lương tháng giữ nguyên khi không nghỉ không lương; nghỉ hưởng lương không tự giảm lương. Giữ lịch sử Workday và snapshot APPROVED/PAID; không migration/backfill hoặc sửa dữ liệu vận hành. Yêu cầu này thay thế phần bắt buộc ghi/xác nhận công trong luồng DAILY trước đây, không xác nhận một công thức giảm lương mới.
OPEN: DAILY trước đây tính theo công thực tế + phép trong hạn mức, không định nghĩa cách giảm lương chỉ từ nghỉ không lương. Chưa chốt mẫu số, ngày lịch/ngày làm, hạn mức và làm tròn của mô hình chỉ ghi nghỉ. Để an toàn, nháp mới/cập nhật giữ nguyên lương cơ bản; có nghỉ không lương phải hiển thị cảnh báo để OWNER đối soát và nhập deductions có lý do nếu cần. Không tự dùng base/26 hay chuyển công thức công thực tế thành công thức nghỉ. Thưởng/phụ cấp thêm tách riêng hoa hồng.
PROPOSED kỹ thuật đang áp dụng: GET payroll chỉ đọc, không âm thầm ghi tài chính qua GET. So sánh snapshot nháp với các ledger hiện tại theo staff/spa/đúng tháng Việt Nam, hiển thị số cũ và mới, yêu cầu Cập nhật nháp cuối kỳ trước duyệt. Không bắt cập nhật sau từng khách. savePayroll thay thế toàn bộ bốn danh sách ID và tổng từng loại trong transaction/idempotency/audit hiện có; không cộng snapshot cũ. Duyệt kiểm tập ID, tiền từng loại và expectedTotal; chặn 409 nếu nguồn đã đổi. APPROVED/PAID không đổi theo phát sinh mới.
Chỉ nghỉ đã duyệt (hoặc legacy đã ghi thiếu status) được thống kê; chặn duyệt lương nếu có nghỉ PENDING trong kỳ. Fingerprint nghỉ/chính sách được đối chiếu trước duyệt, không còn phụ thuộc Workday. Nháp trước phiên bản chỉ ghi nghỉ phải được cập nhật trước khi duyệt nếu digest cũ khác. Dữ liệu đã duyệt/đã chi không tính lại.

Không đổi schema/index. Workday giữ nguyên, chỉ đọc lịch sử; không tạo hoặc cập nhật từ luồng vận hành mới. Payroll.workdays/attendanceConfirmed giữ để tương thích lịch sử/client cũ, nhưng không quyết định lương mới. Snapshot mới workdays=null, earnedBase=baseSalary, leaveDeduction=0; deductions thủ công vẫn trừ đúng một lần. attendanceDigest chứa version LEAVE_ONLY_V1 cùng nghỉ/chính sách, không chứa Workday. pendingLeaves là giá trị kiểm tra trong transaction, không lưu thêm field.


### Sửa payload tạo/cập nhật Payroll — 04/11/2026
PROPOSED kỹ thuật: savePayroll chỉ lấy rõ salaryPolicy, leaveStats, workdays và attendanceDigest từ kết quả tải nghỉ để lưu snapshot. pendingLeaves là dữ liệu tạm chỉ dùng cho kiểm tra approvePayroll, không thuộc payload tạo/cập nhật và không thêm vào schema. Giữ strict:'throw', kiểm nghỉ PENDING/fingerprint trước duyệt, transaction/idempotency/audit và các quy tắc lương hiện hành. Không migration/backfill hay thay đổi bảng đã duyệt/đã chi.

## Dữ liệu đọc chi tiết hóa đơn — 05/11/2026

PROPOSED kỹ thuật: không đổi schema/index, không migration/backfill. GET chi tiết bổ sung serviceItems[].performerName từ User cùng spa theo performerId của đúng dòng (null khi thiếu); legacy một dịch vụ không có serviceItems vẫn dùng performedBy đã lưu. Payment lưu amount/receiptId; phương thức lấy CashEntry.method cùng spa, kind PAYMENT, direction IN và chưa đảo. payments[] là projection chỉ đọc, không cộng/chia lại Invoice.paid hoặc tự suy phương thức từ tổng tiền. Không có phiếu liên kết hợp lệ thì method=null, giao diện báo cần đối chiếu giao dịch gốc. Cọc/thẻ không biến thành khoản thu trực tiếp; cardPaid tiếp tục có chú thích riêng hiện tại.

## Thanh toán nhiều phương thức — 05/11/2026

PROPOSED kỹ thuật: không thêm schema/index. Mỗi khoản dương của splitPayment tạo Payment {invoiceId,amount,receiptId,lineAllocations?} và CashEntry {method:CASH|BANK_TRANSFER,kind:PAYMENT,direction:IN,amount,day,actorId} riêng. Tất cả tham chiếu cùng spa/hóa đơn; cập nhật Invoice.paid/status và paid từng dòng tuần tự. Audit payment giữ từng nguồn, Audit splitPayment giữ invoiceId/amount/paymentIds; một Idempotency lưu kết quả gồm invoiceId/paymentIds cho cả lần xác nhận. Không tự gộp hay thay đổi Payment/CashEntry cũ, không phân phối lại paid cũ và không migration dữ liệu vận hành.

## Phân bổ tự động từ form rút gọn — 05/11/2026

Không thêm field/schema/index hoặc backfill. Client đọc total/paid/lineId hiện có để tạo Payment.lineAllocations qua payload splitPayment, cho một dòng còn nợ hoặc trả hết công nợ. Thứ tự xử lý trùng các nhóm dòng backend (serviceItems, treatmentSessions không phản chiếu, packageItems, productItems). Các dòng đã trả đủ không được phân bổ thêm; không sửa paid cũ, amount khoản thu hay dữ liệu lịch sử. Backend tiếp tục kiểm tra tổng và số dư hiện hành; dữ liệu client cũ/lệch không vượt qua guard chỉ nhờ form ẩn ô nhập.

## Số dư thanh toán cấp hóa đơn — 05/11/2026 (ưu tiên mới nhất)

Không đổi schemas/indexes hoặc migration. Invoice.paid là tổng thanh toán được cập nhật từ các nghiệp vụ hiện có (Payment, áp cọc, dùng thẻ và các thao tác đảo tương ứng); nợ là Invoice.total-Invoice.paid. Không suy tổng đã trả/nợ từ serviceItems/packageItems/productItems/treatmentSessions.paid. Các field paid theo dòng và Payment/Allocation/CashCardUse.lineAllocations giữ để tra cứu tương thích, không backfill hoặc xóa dữ liệu cũ. Mọi khoản mới không lưu lineAllocations và không sửa paid theo dòng.

Khi OWNER đảo khoản lịch sử có lineAllocations, chỉ áp dụng mảng gốc để giảm số dư dòng lịch sử và giảm Invoice.paid bằng số tiền gốc; tổng các dòng không phải guard của tổng hóa đơn nữa. Khoản mới không có mảng chỉ điều chỉnh số dư hóa đơn. Mảng/amount/liên kết lịch sử được giữ lại cùng cờ reversed, bút toán đối ứng và audit như quy trình cũ. Không thay quyền hoặc dùng đảo sai sót như hoàn tiền.

## Invoice.serviceItems cho dịch vụ lặp — 05/11/2026

Không đổi schema/index/migration hoặc dữ liệu cũ. Invoice.serviceItems[].serviceId có thể trùng; lineId là định danh từng lượt, được backend cấp mới độc lập. Mỗi dòng giữ name/total/commission/performerId snapshot riêng. Invoice.total và commission là tổng các dòng, không tính theo tập serviceId duy nhất. InvoiceLineCommission.lineId/sourceId trỏ đúng lượt; unique source index hiện hành không đổi. Tiền thanh toán mới vẫn gắn invoiceId ở cấp hóa đơn, không gán cho từng lượt. Xóa khỏi giỏ dùng mã lượt phía client, không xóa dịch vụ danh mục hoặc lịch sử đã ghi.


## Bắt buộc KTV khi ghi nhận thực hiện — 05/11/2026

Không đổi schema/index hoặc backfill. performerId/staffId vẫn có thể vắng trong hóa đơn lập trước làm và dữ liệu lịch sử. Guard action mới bắt KTV từng dòng/lượt thực hiện ngay; lưu performerId trên serviceItems/treatmentSessions và staffId trên TreatmentUse, ledger riêng theo lineId. createdBy/creatorName/actorId giữ vai trò người tạo/ghi nhận, không được dùng làm KTV dự phòng. Bán gói dùng sau/sản phẩm không tạo dữ liệu thực hiện hoặc ledger thực hiện chỉ vì có người tạo.


## Điều chỉnh gói khách — 06/11/2026

Nghiệp vụ CONFIRMED tại BR-TRT-EDIT-001. PROPOSED kỹ thuật: Treatment thêm notes?: String. Action riêng sửa name/serviceId/totalSessions hoặc durationMonths/startsOn/expiresOn/notes và tính lại remaining theo buổi đã dùng. Không đổi loại gói/templateId/invoiceId/customerId/openingRemaining nguồn; invoice snapshots và TreatmentUse gốc giữ nguyên. Không collection/index/migration/backfill mới.

Audit hiện có: action=updateCustomerTreatment, targetId=Treatment._id; actorId/createdAt từ backend; details.reason, details.before/after là snapshot gói kèm serviceName tại thời điểm sửa. Không nét ký trong audit. Lịch sử hồ sơ chỉ trả các trường quyền lợi, lý do, tên người sửa/thời gian trong phạm vi đọc gói. Treatment, audit và Idempotency lưu cùng transaction Control tuần tự. Số thứ tự buổi tiếp theo theo tổng trừ dư hoặc usedSessions (TIME/chuyển sổ), không đánh số lại lịch sử.
