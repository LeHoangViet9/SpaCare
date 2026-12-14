# Thiết kế chuyển đổi SpaCare

## Điều chỉnh tiền đầu ngày và Tổng quan Chi — 14/12/2026

Trong mục Chốt sổ ngày, OWNER có sổ `OPEN` thấy thao tác **Điều chỉnh tiền đầu ngày** cạnh thao tác chốt. Form điền sẵn số hiện tại, yêu cầu số mới và lý do; phần mô tả nêu rõ hệ thống chỉ tính lại số dư, không sửa giao dịch. Nút xác nhận riêng trước khi gửi. Sau thành công tải lại workspace và báo rõ kết quả; lỗi stale/đã khóa tải lại dữ liệu, đóng form và hiển thị lỗi. Sổ `CLOSED` chỉ có luồng Mở lại hiện hữu.

Thẻ Tổng quan OWNER đổi từ **Cọc còn sử dụng** sang **Chi**, lấy `totals.outflow` của ngày hôm nay theo giờ Việt Nam và aggregation CashEntry dùng chung với báo cáo. Không đổi các thẻ khác, bộ lọc thời gian hoặc màn hình quản lý cọc.

## Giao diện CORRECT/VOID và hoàn buổi theo xác nhận OWNER — 08/12/2026

Giữ InvoiceAdjustmentDialog hiện tại. CORRECT hiển thị khách và các dòng trước/sau; đổi khách chỉ mở khi backend cung cấp nguồn trong cùng spa và không có phụ thuộc cần đối soát. VOID có danh sách từng TreatmentUse: lượt có chữ ký/bằng chứng/lịch COMPLETED bị khóa, lượt còn lại OWNER có thể chọn. Chọn lượt yêu cầu checkbox “Tôi xác nhận khách chưa thực hiện dịch vụ này” và lý do. Preview hiển thị số dùng hiệu lực và remaining/usedSessions trước/sau. Khi counter lệch/thiếu nền, hiển thị lỗi backend có số counter, lịch sử hiệu lực hoặc trường nền thiếu để OWNER đối soát.

J1 — theo OWNER: do `recordUse` luôn tạo TreatmentUse cùng evidence ghi nhận thực hiện và chưa có evidence source cho lượt bị ghi nhầm, toàn bộ candidate TreatmentUse hiện bị khóa để restoration. Appointment chỉ đủ bằng chứng liên kết khi khớp spa/treatment/customer/service và có trạng thái CANCELLED cùng lý do/Audit khớp; điều này không ghi đè evidence thực hiện của TreatmentUse.

Lịch sử chi tiết hóa đơn, lịch sử dùng gói và hồ sơ khách giữ dòng TreatmentUse gốc, kèm giao dịch hoàn bù, OWNER/lý do/thời gian và trạng thái đã hoàn; mọi số dư/tiến độ vận hành tính lượt gốc trừ adjustment hợp lệ. Không thiết kế lại module khác.

## Origin Preview — 01/12/2026

PROPOSED kỹ thuật: `request-origin.ts` tách allowlist thuần khỏi `auth.ts`; nguồn tin cậy là cấu hình server `APP_ORIGIN` và riêng Vercel Preview thêm `VERCEL_URL`/`VERCEL_BRANCH_URL` chính xác. Không suy từ request URL/header hoặc chấp nhận wildcard. Cấu hình sai bị bỏ qua, nguồn thiếu/null bị chặn. Không đổi schema, session, cookie hay xác thực mật khẩu. Kiểm thử thuần và handler login thật bao phủ domain deployment, nguồn ngoài/giả Host/Referer và Production.

## Giao diện quản trị nâng cấp — 01/12/2026

Sidebar SpaCare, tổng quan số liệu thật, danh sách spa tìm/lọc/phân trang/ngày tạo/public và liên kết chi tiết. Chi tiết có Tổng quan/Dữ liệu/Hoạt động, tái sử dụng các thao tác quản trị hiện có. CSS giới hạn trong platform-console, responsive desktop/mobile; không thay UI tenant hoặc route đăng nhập.

Nhập Excel nằm trong Dữ liệu của spa đã chọn, luôn hiển thị tên đích. Ba bước file/sheet/ghép cột → xem trước có phân trang và chọn xử lý trùng → xác nhận chính xác tên spa/số lượng. Đổi cấu hình hủy preview; khóa gửi lặp, bỏ response inspect cũ. Không có nút rollback hoặc cập nhật giả; thông báo rõ chưa hỗ trợ nhân viên/tài khoản/tài chính/tồn kho. Mẫu trống không chứa dữ liệu demo. [Chi tiết thiết kế an toàn](PLATFORM_DATA_IMPORT.md).

## Người tham gia từng dòng hóa đơn — 30/11/2026

CONFIRMED: người bán chọn riêng bên trong từng dòng sản phẩm, lưu và hiện tên cạnh đúng sản phẩm ở chi tiết/in. Dịch vụ hiển thị đủ KTV theo thứ tự chọn; người đầu là chính và hưởng hoa hồng cố định. Form sửa giữ người bán/danh sách KTV đã lưu; có lựa chọn KTV cùng thực hiện riêng, không thay giá hoặc chia đôi tiền vì thêm người. PROPOSED kỹ thuật: snapshot tên trong dòng, mảng performerIds/performerNames cùng performerId tương thích; preview trước/sau và audit giữ thay đổi. Hóa đơn lịch sử chỉ có một KTV tiếp tục hiển thị đúng dữ liệu đã lưu, không tự suy người thứ hai.

## Quản trị nền tảng — 30/11/2026

CONFIRMED theo yêu cầu review: form Sửa OWNER chỉ sửa thông tin, không có checkbox active; thẻ OWNER có nút Vô hiệu hóa/Kích hoạt riêng kèm xác nhận và expectedUpdatedAt. Form cũ báo 409, giữ nội dung để người dùng đối chiếu và yêu cầu tải lại. PROPOSED kỹ thuật: ảnh managed ở catalog, danh sách quản trị và picker đều render URL v2, không sửa dữ liệu ảnh khi đọc; DTO và upload đồng bộ cùng helper URL. Cổng UI fixture có thể tách bằng SPACARE_UI_PORT, chỉ loopback, không dùng server checkout khác.

PROPOSED kỹ thuật theo BR-PLATFORM-SPA-001: khu vực `/platform` độc lập Workspace tenant, danh sách có tìm kiếm/trạng thái/phân trang, thẻ spa và OWNER, form tạo/sửa inline. Mặc định tắt công khai; xác nhận trước suspend, đổi OWNER hoặc thu hồi session. Giao diện không hiển thị mật khẩu đã lưu; mật khẩu ban đầu chỉ có ở form tạo. Giữ Idempotency-Key khi thử lại cùng lệnh; không lưu thông tin đăng nhập trong localStorage/URL. CSS riêng platform-admin, xuống hàng mobile và nút tối thiểu 44px. Auth, validation và target scope kiểm lại ở API/service; fixture UI chỉ giả lập dữ liệu, không chứng minh transaction hoặc quyền DB.

## Người bán sản phẩm tại Thu ngân — 29/11/2026

PROPOSED kỹ thuật theo BR-PRODUCT-SELLER-001 CONFIRMED: giỏ có sản phẩm hiện select bắt buộc Nhân viên bán sản phẩm, chỉ liệt kê nhân sự active trong danh sách backend cùng spa. STAFF mặc định mình; OWNER/cashier thấy các lựa chọn khác, STAFF thường chỉ thấy mình nhưng không có thêm quyền lưu giao dịch. Không có sản phẩm thì ẩn và không gửi field. Đổi khách/reset giỏ đưa lựa chọn về mặc định. productSellerId gửi ở action chứa sản phẩm cho giỏ riêng/dịch vụ/lượt gói/hỗn hợp gói mới. Backend xác thực và lưu snapshot riêng với người thao tác; ledger/lương/báo cáo dùng snapshot hiện có, không đổi công thức hoặc lịch sử.

## Hoa hồng sản phẩm — 29/11/2026

PROPOSED kỹ thuật theo BR-PRODUCT-COMMISSION-001 CONFIRMED: dùng SaleCommission.category=PRODUCT_SALE và productItems riêng, tái sử dụng cơ chế payroll/settlement/ledger bù; không tạo tham chiếu serviceId giả. Các dòng hoa hồng hiện tên sản phẩm snapshot và nhãn “Bán sản phẩm · 5%”; dòng gói giữ nhãn riêng. Tổng trên Hoa hồng, Lương và Báo cáo đổi tên thành Hoa hồng bán hàng; bảng kê PDF tách dịch vụ/bán hàng và phân biệt loại ở chi tiết. Tổng không cộng sản phẩm thêm lần nữa vào thực nhận.

Phân bổ thực thu theo tỷ trọng giá trị dòng, tính delta trên tổng cộng dồn. Hóa đơn hỗn hợp mới có sản phẩm dùng phần tiền riêng cho gói/sản phẩm, không thay công thức 5% gói hoặc hoa hồng dịch vụ cố định. Chi tiết kỹ thuật và giới hạn tại [PRODUCT_COMMISSION.md](PRODUCT_COMMISSION.md).

## Ghi nhận dùng gói theo khách đứng tên — 13/11/2026 (ưu tiên mới nhất)

CONFIRMED, giỏ dùng gói bỏ hai ô Người nhận dịch vụ và Số điện thoại người nhận. Chi tiết nhóm giữ từng lượt, KTV và thao tác bỏ lượt; không hiện nhãn người nhận từ bản nháp cũ. Chữ ký tùy chọn hiện như các lượt ghi nhận theo chủ gói.

PROPOSED kỹ thuật, cashierActions xây payload theo danh sách field cho phép nên không phát lại thông tin người nhận từ object/bản nháp cũ. recordUse không tra khách nhận riêng, luôn dùng chủ gói đã xác minh. Các guard chữ ký chỉ phục vụ nhiều người nhận được gỡ. Giao diện đọc lịch sử invoice-content-fields và reader invoice-content vẫn hiển thị snapshot người nhận cũ. Giữ các đường tạo/ghi buổi, transaction, audit và idempotency hiện có.

## Số buổi dưới dòng gói khi in — 13/11/2026

PROPOSED kỹ thuật theo BR-INV-PACKAGE-PRINT-001, invoiceExport đọc projection qua readInvoicePackageProgress rồi truyền vào invoiceExportDocument. Dòng gói thêm tiến trình bằng ký tự xuống dòng ngay trong ô tên hiện có, dùng chung wrap/pagination của renderPdf trên giấy 80mm. Gói chưa sử dụng chỉ thêm dòng số dư. Dòng buổi gói ghép theo lineId và treatmentId, bản legacy dùng tham chiếu gói tường minh. Hóa đơn bán gói dùng lượt đã lưu gần nhất khi in, SESSION dùng lượt thuộc chính hóa đơn để lần in sau giữ đúng buổi của chứng từ đó.

PROPOSED kỹ thuật bổ sung cho TIME, readInvoicePackageProgress giữ các gói TIME dù thiếu tổng buổi. packageProgressText hiện “Buổi X” khi quota vắng, giữ bố cục xuống dòng hiện có khi có quota. Export ghép từng dòng SESSION với treatmentId/treatmentUseId, nên lượt TIME cũ không lấy nhầm lượt mới nhất hoặc số của dòng khác. Giữ renderer và khổ 80mm hiện có.

PROPOSED kỹ thuật sửa lặp, progress chứa packageName riêng từ snapshot.name/Treatment.name. serviceRow dựng lại tiêu đề SESSION từ tên riêng và đúng số thứ tự đã lưu, thay vì nối tiến trình vào tên dòng vốn đã ghép số buổi. TIME không quota đưa số lượt vào tiêu đề; gói có quota đưa số lượt/tổng/còn lại vào một dòng riêng. Ghép bằng treatmentUseId cho từng lượt TIME/SESSIONS. Không dùng regex cắt chữ “Buổi”. Dữ liệu thiếu cả hai nguồn tên giữ nguyên dòng cũ để tránh xóa nhầm; legacy recipient trong snapshot tiếp tục hiển thị.

## Gỡ chương trình giảm giá theo ngày — 11/11/2026 (ưu tiên mới nhất)

Gỡ panel DiscountPrograms và menu Quản trị tương ứng, hook useInvoiceProgram/InvoiceProgramDiscount và endpoint cấu hình. Cashier/CommercialFields dùng trực tiếp InvoiceDiscountFields: preview tổng sau giảm theo tiền/% nhập thủ công; không chặn lưu vì tải chương trình. Form completeAppointment không có preview chương trình.

PROPOSED kỹ thuật: backend không đọc DiscountProgram trong bất kỳ luồng lập hóa đơn/checkout/hoàn thành lịch; chỉ áp data.discount lên hóa đơn mới trước thanh toán theo transaction/idempotency/audit cũ. Giữ nguyên reader/render snapshot ở chi tiết/PDF/báo cáo và nhãn audit lịch sử. Không thay schema/index hoặc chạy migration.

## [Lịch sử — đã được thay thế] Chương trình giảm giá theo ngày — 11/11/2026

Giao diện quản lý bổ sung: mỗi thẻ có công tắc role=switch/aria-checked, bật xanh nút bên phải, tắt xám bên trái; đổi trạng thái lưu ngay, lỗi giữ trạng thái server. Nút SVG bút chì và thùng rác riêng có aria-label. Form gọn hai cột desktop/một cột mobile; thẻ và thao tác xuống hàng khi màn hình hẹp. Công tắc của bản nháp mới chỉ là trạng thái tạo; bản đã có lưu ngay và giữ các trường chưa lưu cùng version vừa nhận. Dialog native xác nhận tắt chương trình đang chạy hoặc xóa, có Cancel mặc định, hỗ trợ Escape và khóa khi đang lưu; xóa bị chặn hiển thị hướng dẫn tắt. Form sửa chương trình đang chạy vẫn yêu cầu xác nhận. Đây là yêu cầu UI đã xác nhận; cách triển khai dialog/CSS là PROPOSED kỹ thuật.

PROPOSED kỹ thuật: DiscountPrograms là panel riêng trong Quản trị, danh sách phân trang hiển thị phase ngày và trạng thái bật/tắt; form bắt đủ trường và xác nhận dựa source đang chạy. Các action save/status dùng Control trong operate nên quản lý và tạo hóa đơn không đua nhau qua khoảng trùng. Tài khoản active/spa/OWNER/version kiểm ở backend; không dựa việc ẩn menu.

useInvoiceProgram tải preview no-store theo ngày hóa đơn, chặn submit khi đang tải/lỗi. InvoiceProgramDiscount hiện tên/%/số giảm và ẩn giảm thủ công; ngày đổi tải lại, card preview được reset theo chương trình/tỷ lệ. Cashier, CommercialFields và form completeAppointment mới dùng cùng preview; form hoàn thành lịch không mở giảm thủ công. Backend tái chọn theo Invoice.createdAt ngày Việt Nam, kiểm id/version preview, chặn cộng dồn và lưu snapshot trong transaction trước tiền. Retry không đổi snapshot theo cấu hình mới. Detail/PDF/reports chỉ dùng invoice.discount; không đọc cấu hình để tính lại hóa đơn cũ. Schema/index mới cần chuẩn bị riêng theo quy trình triển khai, không chạy migration production trong phiên này.

## Giảm giá và bill dọc — 11/11/2026

PROPOSED kỹ thuật cho BR-INV-DISCOUNT-001: dùng helper invoiceDiscount chung phía client/backend; InvoiceDiscountFields chỉ đặt trong form tạo (Cashier/CommercialFields), không đưa vào form sửa. Giỏ giữ giá bán gốc từng dòng, preview tổng sau giảm cho thu tiền/thẻ; backend tính lại từ dữ liệu đã xác minh trong transaction. Checkout giảm một lần ở hóa đơn chung sau ráp gói/dòng và trước splitPayment; inline cashCard áp giảm trước redeemCard. Notification hóa đơn phát sau hoàn tất tổng để không gửi số trước giảm. Không ghi song song trong transaction.

invoiceSummary đọc snapshot gốc hoặc fallback legacy, hiển thị delta điều chỉnh riêng để không sửa discount khi OWNER chỉnh tổng qua luồng cũ. Export giữ canvas 680px/80mm và bảng hai cột, thêm KTV xuống dòng trong cùng ô dịch vụ; dòng gói/sản phẩm và dịch vụ đều được giữ trong hóa đơn hỗn hợp. Chỉ PDF hóa đơn bỏ Xuất lúc; header Ngày in và lời cảm ơn giữ nguyên. Không có ảnh tham chiếu đính kèm nên đối chiếu bố cục bill đang có.

## Điểm sửa chi tiết thống nhất — 10/11/2026

CONFIRMED: InvoiceDetail bỏ nút Đính chính dịch vụ / kỹ thuật viên riêng; InvoiceHandlingMenu dùng nhóm/nút Sửa hóa đơn. Cùng callback Workspace tải editContext đầy đủ và mở InvoiceAdjustmentDialog. Không có lựa chọn luồng thứ hai hoặc chuỗi ghi nội dung rồi ghi KTV. Các trường bị khóa tiếp tục theo nguồn backend hiện hành.

PROPOSED kỹ thuật: preview bổ sung hàng công nợ trước/sau, luôn hiện delta và trường hợp hoa hồng không đổi. Đối chiếu KTV gắn số dòng/serviceName để phân biệt hai lượt cùng dịch vụ, giữ fallback cho lịch sử thiếu số dòng. Lý do, xác nhận, chống gửi lặp và API điều chỉnh cũ được tái sử dụng. Không sửa schemas, nguồn thu, chữ ký hoặc quy tắc lương.

Kiểm thử production Workspace với transport local/model doubles: mở từ danh sách và Xử lý hóa đơn tại chi tiết trên desktop/mobile; không còn nút riêng; hai dòng trùng dịch vụ chỉ đổi KTV dòng thứ hai; đối chiếu hoa hồng âm/dương và nguồn thu giữ nguyên; đổi dịch vụ/giá chưa thực hiện tính lại nợ, không ghi tiền/hoa hồng. Fixture nghiệp vụ bổ sung retry/rollback audit và kiểm đúng ledger dòng gốc. MongoDB integration bổ sung trường hợp nhiều dòng, khoản thu ngày CLOSED giữ nguyên, nháp cần tính lại và audit; chỉ chạy spacare_test qua safety runner, không coi model doubles là MongoDB integration.

## Preview nội dung legacy — 08/11/2026

PROPOSED kỹ thuật: `displayBefore` và nền của `displayAfter` dùng `invoiceContentContext.source`, cùng các dòng canonical điền sẵn form (dịch vụ từ `serviceId`, sản phẩm từ nguồn đơn dòng, gói legacy đủ nguồn). Áp dụng `patch` sau nền canonical để mảng rỗng tường minh phía sau vẫn thể hiện việc xóa dòng. Chỉ thay dữ liệu trình bày preview/chứng từ điều chỉnh mới; giữ snapshot thô trước/sau, không chuẩn hóa ngầm dữ liệu đã lưu, không ghi lại lịch sử cũ hoặc đổi tiền, ngày thu, chữ ký, thời điểm thực hiện, quyền và guard hiện có.

## Nối KTV vào form Workspace thực tế — 08/11/2026

Nguyên nhân có thể tái hiện trong code: InvoiceAdjustmentDialog nhận invoice.editContext rỗng thì bỏ InvoiceContentFields, vẫn dựng ngày/tổng/khoản thu/lý do. Vì vậy fixture truyền sẵn context không chứng minh đường mở form thực tế có KTV. Workspace trước đây có edit=1 nhưng không kiểm context trả về.

PROPOSED sửa: shared loadInvoiceAdjustment kiểm response đúng ID/có context đầy đủ; Workspace chỉ mở khi đã nạp. Dialog có thể tự tải nguồn nếu caller còn truyền DTO cũ, hiển thị loading/error/retry thay vì form thiếu nội dung. Tên dialog giữ Sửa hóa đơn cho cả chỉnh thường/đính chính; KTV correctionOnly điền sẵn và bắt chọn, preview/history có dòng KTV cũ → mới. Không đổi backend tính tiền hay cơ chế bù hoa hồng đã có.

Kiểm thử ngoài dialog fixture: mount nguyên production Workspace ở đường /workspace/invoices bằng local transport, browser fetch thật đến readInvoice/operate thật trên model doubles dùng schema Mongoose và rollback. Seed HD000021 dịch vụ Gội đầu dưỡng sinh, thử từ danh sách lẫn chi tiết, kiểm phiếu thu/thời điểm/bút toán nháp; thử gói thiếu liên kết và payroll chốt; thử response bị mất editContext. Không kết nối MongoDB hoặc dữ liệu khách thật trong transport này; integration database chỉ chạy spacare_test qua safety runner khi môi trường sẵn sàng.

## Sửa hóa đơn chỉ hiển thị phần liên quan — 08/11/2026

CONFIRMED: bỏ CustomerPicker và mục Khách hàng trong form sửa; chỉ giữ nhận diện khách bất biến ở thông tin hóa đơn. InvoiceContentFields dùng invoiceContentKinds(context.source), chỉ dựng section/tiêu đề/trường/nút thêm cho loại thực có, không tái dùng toàn form tạo. invoiceContentPatch bỏ customerId và loại vắng ở original, backend kiểm độc lập từ nguồn. Không dựa vào Invoice.kind hay tên danh mục; phần gốc còn tồn tại trong lần sửa khi bỏ dòng cuối để thêm thay thế cùng loại.

PROPOSED UI: dòng bị khóa hiển thị tên, giá/thông tin buổi/KTV và lý do ngắn, không dựng input hay nút bỏ; người tư vấn gói có ràng buộc cũng chỉ xem. Ẩn metadata tùy chọn chưa có nguồn (khuyến mãi/người tư vấn khách), giữ các trường chung cần thiết và dữ liệu cũ. Bỏ bản mô tả gốc lặp lại ở đầu khi có form nội dung điền sẵn, vẫn đối chiếu snapshot trước/sau khi preview; lịch sử cũ vẫn hiển thị khách trước/sau, còn preview mới bỏ dòng khách không đổi. Thu gọn khoảng đệm tiêu đề nhóm; không đổi footer/cơ chế cuộn hay tính tiền.

## Hủy và đảo khoản thu trong một lần — 08/11/2026

CONFIRMED: yêu cầu mới cho phép VOID kèm đảo các nguồn thực sự nhập nhầm; tiền đã nhận thật không tự đảo. Nguyên nhân cũ: VOID giữ nguồn ở adjustmentCredit nhưng reverseCash bị khóa sau financialRevision, còn CANCELLED không có lối xử lý tiếp tại chi tiết.

PROPOSED kỹ thuật: InvoiceAdjustmentDialog liệt kê payments với checkbox mặc định bỏ chọn, phương thức/số tiền/ngày, tổng sẽ đảo. Preview trình bày các khoản đã chọn và tiền còn chờ xử lý; một nút xác nhận Hủy và đảo [số tiền] nhập nhầm gửi ACK rõ ràng. Không có lựa chọn thì hủy theo luồng giữ tiền thật cũ. Mất kết nối/lỗi 5xx sau apply giữ preview và request key để retry; lỗi stale/validation quay về đối soát lại. InvoiceMistakenReceiptResolution chỉ OWNER trên chi tiết CANCELLED có nguồn chưa đảo, mở cùng dialog, không hiện lại lựa chọn kho/gói/quà. Lịch sử hiển thị ID nguồn và bút toán đảo cùng ngày/số tiền.

prepareMistakenReceipts xác minh nguồn và sổ OPEN; applyMistakenReceipts tăng revision, tạo REVERSAL liên kết rồi đánh dấu Payment/CashEntry reversed tuần tự trong transaction adjustInvoice. Cùng transaction còn có hủy, bù nguồn, commission, kho, quyền lợi, audit, idempotency; bất kỳ lỗi nào rollback. Với CANCELLED bỏ qua phần xử lý lại kho/gói/quà, không ghi đè thông tin hủy ban đầu; chỉ đối soát nguồn và phần bù còn thiếu theo ledger net. cashFlowMatch hiện có đã loại nguồn đảo và REVERSAL liên kết, không cộng trừ thêm lần hai theo InvoiceAdjustment. Ngày gốc CLOSED phải chặn, không sửa snapshot hoặc lách sang ngày khác.

## Form Sửa hóa đơn đầy đủ nội dung — 08/11/2026

PROPOSED kỹ thuật theo BR-INV-CONTENT-001 CONFIRMED: workspace mở chi tiết với edit=1 rồi dựng InvoiceContentFields trong InvoiceAdjustmentDialog. Khách/thông tin chung → dịch vụ/sản phẩm/gói → ngày hóa đơn/tổng/nguồn thanh toán → lý do → đối chiếu/xác nhận. Ngày hóa đơn luôn lấy từ Invoice.createdAt theo ngày Việt Nam và vẫn hiện khi `correctionOnly` khóa tổng/thu; ngày được chỉnh độc lập, không gộp với một service correction thực sự. Hạn thanh toán là field riêng trong nội dung. Nguồn từ invoice đã lưu, legacy một dòng được chiếu từ reference có sẵn; không suy đoán các gói legacy không có giá từng dòng. Form tạo không có giảm giá riêng; chênh lệch tổng cũ so với tổng dòng được giữ khi sửa dòng và hiện rõ ở preview, không đặt chính sách giảm giá mới.

Dùng lại CustomerPicker, SaleParticipants, danh mục saleablePackageTemplates. Dịch vụ có giá và KTV, sản phẩm có số lượng/đơn giá, gói có mẫu/giá/quyền lợi/ngày/khuyến mãi. Nút bỏ/thêm và từng trường khóa theo backend; giải thích ngắn cạnh nhóm. Các lượt đã xác nhận/người nhận, quà/thẻ/chữ ký là lịch sử giữ nguyên; không cấp buổi/quà/chữ ký mới từ sửa chứng từ. Nhận tiền mới dùng Thanh toán. Giữ phần sửa sai giao dịch đã có và ngày thực nhận độc lập.

invoiceContentPatch chỉ gửi field thực sự khác; đổi dòng cập nhật tổng theo chênh lệch, có thể đối chiếu tổng điều chỉnh riêng. Hai cột trước/sau trên desktop, xếp dọc trên mobile; footer xác nhận cố định và phần thân cuộn. Nội dung hiện hành hiển thị trong chi tiết; không còn mô tả nhầm rằng các dòng hiện hành luôn là snapshot gốc. InvoiceAdjustment chứa snapshot gốc và lịch sử sửa để xem lại.

prepareInvoiceContent kiểm nguồn/locks và lập patch/bù kho/quyền lợi; applyInvoiceContent thực hiện tuần tự trong transaction adjustInvoice hiện có. Preview hash gồm dependencies nguồn/danh mục/quyền lợi/kho/payroll; apply kiểm lại. Mọi cập nhật liên quan hoặc audit lỗi đều rollback. Chưa có cơ chế đổi phân bổ dòng của hóa đơn hỗn hợp có tiền an toàn: chặn thay vì tự suy ra.

Điểm hoàn thành dịch vụ nhận được hóa đơn nhiều dòng sau sửa: readInvoice mở hành động theo serviceItems, completeInvoiceService không cắt về phần tử đầu. KTV/hoa hồng từng dòng lấy snapshot và chỉ ghi ledger sau xác nhận thực hiện. Treatment bị bỏ giữ lịch sử CANCELLED; trước xác nhận dịch vụ thay thế phải kiểm cả quota và TreatmentUse bằng backend. Không thay đổi bộ lọc thẻ tiền/lịch hẹn vốn bảo vệ nguồn gói.

## Thu tiền đúng ngày ngay khi tạo hóa đơn — 08/11/2026

Nguyên nhân: receipt trước đây luôn ghi day=today, trong khi issuedOn chỉ thay Invoice.createdAt. Luồng tạo thông thường chưa có trường ngày khoản thu; thu thêm qua InvoiceCardPayment cũng mặc định hôm nay. Thêm CreationPayments dùng chung cho Cashier/CommercialFields/FormModal: từng phương thức dương có Ngày thực nhận và xác nhận thực nhận. Ngày mặc định theo issuedOn hoặc hôm nay khi bỏ trống; lựa chọn ngày riêng không bị thay khi đổi issuedOn. Không có khoản dương thì bỏ payments khỏi payload. Khi dùng thẻ, dùng form thu thêm hiện có với ngày riêng, không nhập trùng hai form thu.

Backend validate creation payments ngoài cùng, thực thi splitPayment tuần tự sau khi chứng từ đã gộp trong cùng transaction Control hiện có. receipt(values,receivedOn) kiểm đúng sổ nhận qua touchDay; mọi caller khác vẫn mặc định today. Payment/splitPayment thu sau cũng chọn ngày riêng, mặc định hôm nay để tránh tự backdate công nợ lâu ngày. Không đổi khoản thu đã ghi bởi sửa ngày hóa đơn.

Kiểm thử tạo mới thật qua operate với model doubles: hóa đơn hôm trước/thu hôm trước; hóa đơn hôm trước/thu hôm nay; chưa thu; hai phương thức/ngày khác nhau; nhiều lần thu; snapshot CLOSED, ngày thiếu/ngoài spa/tương lai/không hợp lệ, audit failure và retry; checkout và card extra. Đối chiếu report/workspace/công nợ/chốt sổ ngay sau tạo. Bổ sung MongoDB integration riêng spacare_test và kiểm thử trình duyệt Cashier/FormModal desktop/mobile. Không kết nối dữ liệu vận hành hoặc chạy migration/backfill.

## Sửa gói dùng danh mục bán gói — 08/11/2026

Nguồn nguyên nhân: form TreatmentEdit trước đây liệt kê Service và cho nhập name tự do; màn hình bán gói dùng PackageTemplate active có dịch vụ active. Tái dùng helper package-catalog ở CommercialFields, cashierCatalog, TreatmentEdit, customer-history và validation bán/sửa backend. Không thêm phân loại mới hoặc dò chữ trong tên.

Gói dịch vụ thay ô tên/dịch vụ riêng. Chọn mẫu đổi ngay tên trong form, quota/số tháng và cột sau của preview; tiêu đề dialog chỉ Sửa gói. Ngày hiệu lực cá nhân giữ cách nhập hiện có. Không còn đoạn hướng dẫn dài dưới tiêu đề; cảnh báo giảm quota và lỗi thiếu lịch sử vẫn chỉ hiện khi liên quan. Gói legacy có tùy chọn giữ danh tính hiện tại, không dựng mẫu giả hoặc ghi dữ liệu để hiển thị form.

Backend recheck mẫu active/service/spa và đối chiếu name/serviceId, giữ phiên bản và count thật. Gói mới không đủ quyền lợi, khác loại hoặc đổi dịch vụ sau khi đã dùng bị chặn; giảm quota của mẫu hiện tại giữ cơ chế confirmUsedFloor. Audit nối trước/sau cả templateId; không sửa lịch sử buổi/chữ ký/hóa đơn/tiền. Kiểm thử có danh mục tên không chứa chữ gói và dịch vụ/sản phẩm chứa chữ gói, so sánh với dropdown bán, đổi tên/quota và rollback/idempotency/lịch sử.

## Sửa khoản thu nhập sai — 08/11/2026

CONFIRMED nghiệp vụ mới ưu tiên hơn mô tả chỉ sửa tổng/ngày bên dưới. Luồng: Workspace tải InvoiceDetail/payments (receiptId,day), truyền vào InvoiceAdjustmentDialog. Một khoản: nhập Số tiền đã thanh toán; nhiều khoản: nhập từng số/ngày và tổng chỉ đọc. Hiển thị tổng hóa đơn, số đã thanh toán, còn nợ tự tính, số cũ/mới và lý do. Không có nguồn: không nhập tổng để tạo giao dịch giả. Preview thể hiện từng khoản trước/sau, lịch sử chi tiết hóa đơn lưu cùng liên kết nguồn.

PROPOSED kỹ thuật: applyInvoiceAdjustment xác minh nguồn và sổ OPEN ở cả ngày cũ/mới, tính balance từ nguồn sau sửa, kiểm paid do client gửi, rồi lưu projection Payment/CashEntry tuần tự cùng InvoiceAdjustment/Audit/Control/idempotency trong transaction. Không gọi receipt để ghi chênh lệch vào hôm nay. Không đổi phương thức, ID hoặc createdAt gốc; before giữ nguồn đầy đủ. Tăng financialRevision và Day.revision, giữ guard đảo lịch sử và bù hoa hồng hiện có. Nguồn đã đảo/ngoài hóa đơn/dùng chung/lệch, ngày thiếu/đã chốt, hoàn tiền/thay tư vấn/phân bổ dòng lịch sử bị chặn. Sửa khoản thu vượt tổng bị chặn theo quy tắc thu vượt nợ; không tạo cọc/credit tự động.

Báo cáo/tổng quan/sổ/chốt dùng CashEntry.day/amount hiện hành, không cộng chứng từ điều chỉnh. CLOSED không bị sửa; thiếu cơ chế bù riêng khi vẫn CLOSED là phần còn OPEN tại BR-OPEN-005. Kiểm thử local dựng nguồn trực tiếp đã nhập sai, sửa tăng/giảm/0/nhiều khoản/ngày, tiền thừa, retry, audit rollback, nguồn đã đảo, chốt sau preview và đối chiếu báo cáo/công nợ/chốt sổ. Không sửa dữ liệu thật hoặc tự chạy migration.

## Bất biến ngày ghi nhận thực thu — 08/11/2026

CONFIRMED theo yêu cầu mới nhất: ngày hóa đơn và ngày thu tiền là hai thông tin tách biệt. Sửa ngày hóa đơn trong dialog không tạo receipt, không chuyển ngày giao dịch và không làm thay đổi “Thực thu hôm nay”. Dashboard, sổ thu chi, báo cáo dòng tiền và chốt sổ đọc cùng `CashEntry.day`; báo cáo hóa đơn theo `Invoice.createdAt` là thống kê chứng từ, không thay thế báo cáo thực thu.

PROPOSED kỹ thuật: ngày đơn thuần lưu lịch sử trước/sau nhưng không đặt `financialRevision`, tránh khóa luồng đảo giao dịch vốn có. Tùy chọn legacy `adjustPaymentDates` là ý định riêng và không được tự suy ra từ ngày hóa đơn hoặc đưa vào dialog hiện hành.

## Modal thống nhất và chỉ hiện phần liên quan — 06/11/2026 (ưu tiên mới nhất)

CONFIRMED: Sửa hóa đơn gộp ngày/nội dung/tổng, một luồng Vô hiệu hóa cho chưa thu/đã thu; giữ Đảo giao dịch ở sổ tiền và thay tư vấn riêng có giải thích giới hạn V1. Danh sách giữ bút chì/thùng rác tiếng Việt và Thanh toán khi còn nợ. Hai nơi sửa gói vẫn chung TreatmentEdit.

PROPOSED kỹ thuật: Workspace GET invoice mới nhất để lấy khách và adjustmentContext rồi mở dialog. CORRECT chỉ hiển thị nội dung gốc dạng chỉ đọc, input ngày/tổng/lý do; không gửi description hoặc dòng dữ liệu lên API. Backend strict schema từ chối trường ngoài payload và giữ nguyên toàn bộ dòng/performer/quyền lợi. Modal có một vùng cuộn nội dung; tiêu đề và footer thao tác đứng yên. VOID đơn dịch vụ không có input nội dung/giá hoặc lựa chọn kho/gói/quà. Chỉ render từng nhóm có cờ thực từ API; không có lựa chọn “không có hàng/gói/quà” gây hiểu lầm. Footer Quay lại/Vô hiệu hóa hóa đơn; lần đầu preview đầy đủ, sau đó hiển thị ảnh hưởng thực có và lần xác nhận mới apply. Không hiển thị số lượng kỹ thuật của các nhóm trống. CORRECT có bảng ngày/tổng/nội dung gốc trước/sau; ghi date trong cùng chứng từ, không chuyển ngày thu tiền/ngày làm. Giữ phiên bản/previewToken, transaction tuần tự, rollback, idempotency và audit. Gói chỉ thuộc quà được xử lý theo lựa chọn quà, không mở thêm nhóm gói bán.


## Luồng sửa sai/vô hiệu hóa có đối soát — 06/11/2026 (ưu tiên mới nhất)

CONFIRMED: danh sách hóa đơn thay dropdown bằng nút bút chì “Sửa hóa đơn” và thùng rác “Vô hiệu hóa hóa đơn”, tooltip/aria-label tiếng Việt; chỉ OWNER, giữ nút Thanh toán khi còn nợ. Dùng SVG theo cách vẽ icon hiện có, không thêm thư viện. Thùng rác mở xác nhận, không gọi xóa cứng. Hồ sơ khách và danh sách Gói của khách vẫn dùng chung TreatmentEdit.

PROPOSED kỹ thuật: InvoiceAdjustmentDialog → nhập nội dung/tổng mới hoặc chọn xử lý VOID → lý do → previewInvoiceAdjustment → đối chiếu cũ/mới/nguồn tiền/quyền lợi/kho/quà/hoa hồng → applyInvoiceAdjustment. Dialog giữ stable idempotency key theo payload commit; preview luôn key mới để tải lại đối soát. Backend revalidate active OWNER, scope, timestamp và previewToken trong Control transaction. Preview không ghi chứng từ/tiền; apply ghi projection, chứng từ điều chỉnh, nguồn cọc/thẻ, bù kho/ledger, audit và idempotency tuần tự. Lỗi bất kỳ bước nào rollback cả lần lưu.

InvoiceAdjustment giữ snapshot bất biến; Invoice hiện hành tránh cộng trùng công nợ. Khoản thu gốc vẫn đi vào dòng tiền, không có reversal tiền giả vì VOID. Chỉ receipt OUT/REFUND có xác nhận thực trả mới làm giảm dòng tiền. Chi tiết hóa đơn/PDF có lịch sử điều chỉnh với delta/người/lý do/thời gian và số tiền đang giữ. InvoiceAdjustmentRefund là form riêng cho OWNER, hỗ trợ cả chứng từ đã vô hiệu hóa, không hoàn quá adjustmentCredit.

Bất biến: không sửa buổi/signature/KTV/lịch đã làm; không thay payroll APPROVED/PAID; ledger bù dùng IDs riêng/liên kết gốc và kỳ mở. Không đồng nhất hoàn kho với hủy hóa đơn: OWNER phải chọn KEEP_OUT hoặc xác nhận RETURN. KEEP quyền lợi sau VOID lưu retainedAfterVoid để recordUse chỉ cho dùng gói được giữ rõ ràng. CANCEL_REMAINING dừng dùng mới, giữ remaining/historical uses để đối chiếu. Cọc/thẻ trả nguồn không phải tiền mới, không sinh chi thực tế.

Giảm tổng gói dưới đã dùng phải tích xác nhận mức hiệu lực giữ bằng đã dùng/còn 0 rồi xem trước; audit lưu cả mức yêu cầu và mức hiệu lực. Đây là thao tác quyền lợi riêng, không tự tạo tài chính; chênh lệch tiền xử lý qua chứng từ điều chỉnh hóa đơn. Các mô tả trước về form sửa chỉ đổi ngày khi đã trả đủ và chưa có điều chỉnh gói đã dùng được thay bởi các luồng mới này; ngày đã gộp vào form mới; thay tư vấn vẫn riêng với guard V1.


## Điểm vào xử lý hóa đơn

Chi tiết có Sửa hóa đơn (gồm ngày), Thay tư vấn riêng và Vô hiệu hóa hóa đơn. Danh sách dùng bút chì/thùng rác trực tiếp và Thanh toán khi còn nợ. Modal chỉ hiện nhóm có nguồn liên quan từ API; backend không bỏ đối soát vì UI ẩn. Sửa gói đã dùng là action quyền lợi riêng từ hồ sơ khách/danh sách; buổi và chữ ký lịch sử bất biến.

## Thay thế chứng từ sửa tư vấn bán gói — 02/11/2026

CONFIRMED theo xác nhận chủ spa do người dùng cung cấp ngày 02/11/2026: một hóa đơn vận hành với lịch sử bản cũ và mã riêng cho chứng từ thay thế. Mọi phát sinh sau thay thế gắn với chứng từ hiện hành; bản cũ giữ để tra cứu, không cộng trùng doanh thu/hoa hồng. V1 chỉ thu đủ bằng một khoản trực tiếp, chưa hoàn/đảo; chặn cọc, thẻ, nhiều khoản thu và hóa đơn hỗn hợp. Chi tiết giao diện/lưu trữ và các hạn chế kỹ thuật khác bên dưới vẫn PROPOSED; không suy thêm quyền giao dịch từ xác nhận này.

PROPOSED kỹ thuật theo yêu cầu mới nhất: chi tiết hóa đơn PACKAGE của OWNER có nút Thay thế chứng từ sửa tư vấn bán gói; chọn người cũ/mới, xem khoản thu/liên kết và hoa hồng trước/sau, nhập lý do rồi xác nhận một lần. Đổi lựa chọn xóa xem trước; lỗi giữ nội dung/key để retry. Chuỗi chứng từ hiển thị mã hiện hành và bản trước Đã thay thế có liên kết hai chiều, nội dung cũ chỉ đọc. Không tạo thêm Invoice tài chính hoặc đổi tham chiếu vận hành. Lương nháp bị ảnh hưởng hiển thị cần cập nhật và khóa nút duyệt. Thiết kế bảo toàn/giới hạn tại [INVOICE_REPLACEMENT.md](INVOICE_REPLACEMENT.md).

## Nhật ký dễ đọc - 21/10/2026
Theo yêu cầu người dùng: nhật ký OWNER hiển thị nhãn thao tác tiếng Việt, tiền VND, giờ Việt Nam, lý do và thay đổi trước → sau khi bản ghi có snapshot. Bản ghi cũ không có snapshot không suy đoán giá trị trước. Tên tham chiếu lấy từ danh mục hiện tại kèm mã ngắn; tham chiếu không tải được giữ mã để đối chiếu. Chỉ trình bày các trường nghiệp vụ cho phép, không hiển thị JSON, mật khẩu, digest hoặc nét ký. Có tìm kiếm, lọc ngày/người/thao tác và phân trang trong tối đa 500 bản ghi API đã trả. Không đổi API, schema, phân quyền hoặc dữ liệu audit gốc; không ghi mutation khi xem nhật ký.

## Sửa lỗi hiển thị và điều hướng — 21/10/2026

- Bộ lọc danh sách lưu tại query parameter `search`. Mở hóa đơn sau hoàn thành lịch, bấm mã HĐ hoặc mã lịch đều mang mã đầy đủ sang URL đích. Workspace đọc trực tiếp URL, không truyền bộ lọc qua ref của trang cũ; reload và Back/Forward giữ bộ lọc. Nhập tìm kiếm dùng History replaceState được Next.js đồng bộ để không tạo một mục lịch sử cho mỗi ký tự. Điều hướng chỉ đọc dữ liệu đã được API phân quyền, không gọi mutation.
- Chỉ số STAFF giữ điều kiện CONFIRMED và chỉ lịch được phân công cho user hiện tại. Ngày bắt đầu lịch được chuyển bằng `spaDay` theo UTC+7 (Asia/Ho_Chi_Minh) trước khi so với ngày spa; không cắt ngày từ chuỗi UTC. OWNER/thu ngân giữ chỉ số tổng hợp hiện có. Danh sách STAFF vẫn nằm trong cửa sổ tối đa 500 lịch do API trả về; thay đổi này không mở rộng truy vấn hay quyền dữ liệu.
- Trang gốc bọc Workspace trong Suspense để hỗ trợ useSearchParams khi prerender. Không thay schema, API ghi, transaction, idempotency hay audit; các nghiệp vụ OPEN giữ nguyên.

Nguồn: `BRD_SpaCare_v1_1.md` và `README.md` người dùng cung cấp ngày 19/10/2026. Giữ phân biệt nghiệp vụ được spa xác nhận, thiết kế đề xuất và các câu hỏi còn mở.

## Quy tắc được xác nhận và cách chuyển

| BRD | Nội dung | Cách thực hiện trong source |
|---|---|---|
| C01 | Ghi sổ, cuối ngày đưa Excel | Sổ điện tử + chốt ngày; chưa xuất Excel |
| C02 | Không hoàn cọc thông thường; có thể chuyển dịch vụ khi hợp lý | Không tự hoàn; Owner phê duyệt từng phân bổ theo giả định thận trọng |
| C03 | Dư cọc giữ lần sau | `Deposit.balance`; phân bổ không tạo CashEntry |
| C04 | Phiếu liệu trình ký mỗi buổi | Mã tham chiếu phiếu ký; chưa thu chữ ký số |
| C05 | Dừng liệu trình không tự hoàn | Chưa có action kết thúc/bảo lưu, chờ chốt chính sách |
| C06 | Khách nợ và trả sau | `Invoice.total - Invoice.paid`; mỗi lần thu có Payment |
| C07 | Chỉ chủ spa chỉnh khoản đã ghi | STAFF thu ngân chỉ ghi mới; Owner đảo sai sót + audit |
| C08 | Xác nhận thay thế có lý do | Ghi phương thức, lý do, tham chiếu, người ghi, snapshot/digest |
| C09 | Bán gói nhiều buổi, nhận cọc thường xuyên | Treatment gắn Invoice, phân bổ cọc vào Invoice |

## Quyết định kỹ thuật đang áp dụng trong MVP

Các mục này là thiết kế, không được coi là đã có xác nhận bổ sung của spa:

- OWNER duyệt mọi phân bổ cọc (hiện tại). Xác nhận 21/10/2026 (BR-ACCESS-002): nhân viên trực tiếp phục vụ sẽ được xác nhận tiền thực nhận và phân bổ cọc; có code mới. STAFF có `cashier=true` được ghi tiền (giữ nguyên cho các hành động khác). Xác nhận 21/10/2026 (BR-ACCESS-001): STAFF truy cập tab Hóa đơn, Tiền cọc và Sổ thu chi; chưa có code. STAFF thường được quản lý khách, đặt lịch, ghi buổi và kết thúc lịch của mình.
- Tiền nguyên VNĐ thay cho NUMERIC(18,2), tối đa 1.000 tỷ mỗi khoản. Nếu nhập từ SQL có phần lẻ phải xử lý riêng, không tự làm tròn.
- Bản ghi xác nhận append-only qua API hiện tại. Chưa có quy trình sửa/xóa xác nhận, nên không cung cấp nút sửa số buổi lịch sử.
- Ngày chốt là ngày Việt Nam UTC+7. Tiền đầu ngày nhập tay; chỉ mở sổ ngày hiện tại.
- Giao dịch sai được đảo bằng bút toán đối ứng ngày hiện tại. Không cập nhật trực tiếp tiền gốc; cờ `reversed` là projection trạng thái, lịch sử nằm ở CashEntry/Allocation/Audit. Tổng thực thu/chi loại dòng gốc `reversed=true` và bút toán `REVERSAL` liên kết bằng `originalId`; cả hai vẫn tra cứu được, hoàn tiền thật `REFUND` vẫn tính vào chi.
- Chốt sổ phản ánh dòng tiền, không lấy tổng hóa đơn; không tự cân chênh lệch.
- Serialize mutations theo spa bằng Control document trong transaction. Cách đơn giản này ưu tiên tính nhất quán cho spa nhỏ; spa lớn cần khóa theo tài nguyên hoặc ngày sau khi đo tải.
- Route Handlers chạy Node.js; không dùng Edge runtime cho kết nối Mongoose.

## Collections và quan hệ

| Collection/model | Trường trọng tâm | Liên kết / index |
|---|---|---|
| Spa | name, timezone | Đơn vị sở hữu |
| User | spaId, name, email, role, cashier, passwordHash | email unique toàn hệ thống |
| Session | spaId, userId, tokenHash, expiresAt | tokenHash unique, TTL |
| Control | spaId, revision | spaId unique, write guard |
| Customer | spaId, name, phone, notes | spaId + phone, không unique vì BRD còn mở |
| Service | spaId, name, price, duration | Thời lượng phút |
| Appointment | customerId, serviceId, staffId, startAt, endAt, status | spaId + staffId + startAt + endAt |
| Invoice | customerId, serviceId, description, total, paid, dueDate | Snapshot tên và giá khi tạo |
| Deposit | customerId, amount, balance, receiptId | Tiền cọc đã thực nhận |
| Allocation | depositId, invoiceId, amount, approvedBy, reason, reversed | Không tạo dòng tiền mới |
| Payment | invoiceId, amount, receiptId, reversed | Lần thu hóa đơn |
| CashEntry | direction, method, kind, day, amount, originalId | Index theo spa/ngày/phương thức; originalId unique khi có |
| Treatment | customerId, invoiceId, totalSessions, remaining | spaId + invoiceId unique |
| TreatmentUse | treatmentId, method, reason, evidenceReference, snapshot, digest | Không có API UPDATE/DELETE |
| Day | day, opening, expected, counted, difference, status | spaId + day unique |
| Audit | actorId, action, targetId, details | Lịch sử sự kiện và snapshot chốt/mở lại |
| Idempotency | userId, key, fingerprint, result | spaId + key unique |
| Migration | version, appliedAt | version unique |

Mongoose tự đặt tên collection ở số nhiều. Mọi tham chiếu được service tìm với `spaId`; MongoDB không có foreign key nên không được ghi trực tiếp bỏ qua service.

```mermaid
erDiagram
  CUSTOMER ||--o{ INVOICE : receives
  CUSTOMER ||--o{ DEPOSIT : owns
  DEPOSIT ||--o{ ALLOCATION : funds
  INVOICE ||--o{ ALLOCATION : applies
  INVOICE ||--o{ PAYMENT : collects
  PAYMENT ||--|| CASH_ENTRY : records
  INVOICE ||--o| TREATMENT : creates
  TREATMENT ||--o{ TREATMENT_USE : confirms
```

## Tính nhất quán

Mọi mutation chạy trong transaction: tăng revision Control, nạp lại quyền user, kiểm tra idempotency, kiểm tra tham chiếu và bất biến, ghi dữ liệu cùng audit/idempotency, commit majority. Mongoose retry các transient transaction conflicts. Không Promise.all các ghi trong cùng transaction.

Tiền cọc và `Invoice.paid` là projection được cập nhật cùng sự kiện. Tổng `paid` không âm/vượt tổng hóa đơn, phân bổ không vượt số dư cọc, một khoản chỉ đảo một lần. `Treatment.remaining` chỉ giảm cùng bản ghi Use đã có xác nhận. Lịch dùng khoảng nửa mở `[startAt,endAt)`, không trùng cùng nhân viên.

## Những câu hỏi còn mở được giữ từ BRD

1. Nhân viên có được lập hóa đơn dịch vụ không gắn với lịch hẹn không (BR-OPEN-001: OPEN).
2. Thời hạn gói (mặt 1–2 năm, triệt lông 2–5 năm) và bảo lưu nếu có lý do hợp lý; còn mở thời hạn cụ thể từng gói, tiêu chí lý do hợp lý và người duyệt (BR-OPEN-002: PARTIALLY ANSWERED).
3. Xác nhận buổi liệu trình: nhân viên cho khách xác nhận trên app; còn mở phương án thay thế khi không thể xác nhận trên app, chưa được tự kết luận ảnh chụp gửi nhóm chat là đủ (BR-OPEN-003: PARTIALLY ANSWERED).
4. Ngoại lệ hoàn tiền khi spa hủy dịch vụ hoặc không thể tiếp tục cung cấp (BR-OPEN-004: OPEN).
5. Sửa khoản thu chi đã ghi: chỉ chủ spa được sửa; còn mở quy trình mở lại hoặc xử lý khoản ghi nhầm đã chốt sổ (BR-OPEN-005: PARTIALLY ANSWERED).
6. Cách ghi nhận doanh thu gói và doanh thu dịch vụ; phân biệt dòng tiền thực thu và doanh thu kế toán (BR-OPEN-006: OPEN).
7. Dịch vụ triệt lông tính theo buổi hay theo liệu trình (BR-OPEN-007: OPEN).
8. Khách dừng gói không hoàn tiền hoặc đổi sang dịch vụ có giá trị tương đương; còn mở cách tính giá trị phần gói chưa sử dụng và người duyệt (BR-OPEN-008: PARTIALLY ANSWERED).
9. Thời hạn gói bắt đầu tính từ ngày mua hay ngày sử dụng đầu tiên (BR-OPEN-009: OPEN).
10. Khách dùng gói trước và thanh toán trong khoảng 1–2 tuần; còn mở số ngày chính xác và mốc bắt đầu tính thời hạn thanh toán (BR-OPEN-010: PARTIALLY ANSWERED).
11. Công thức tính tiền hoa hồng và thời điểm ghi nhận (BR-OPEN-011: OPEN).
12. Quyền của cấp quản lý xem lương và hoa hồng của nhân viên khác (BR-OPEN-012: OPEN).
13. Quy chế tính lương nhân sự và chu kỳ chốt bảng lương (BR-OPEN-013: OPEN).

## Thay Flyway và dữ liệu cũ

`db:setup` là migration MongoDB phiên bản 1: tạo collections và indexes, seed owner nếu email chưa có, ghi Migration.version=1. Chạy lại không đặt lại mật khẩu. Không sửa hoặc chạy SQL V1/V2 trên MongoDB.

Chưa có dữ liệu/schema SQL V1 trong đầu vào nên chưa viết import giả định. Khi có export cũ cần: backup, mapping ID SQL sang ObjectId, giữ legacyId, đối chiếu tổng cọc/công nợ/thu chi/lượt dùng và UNVERIFIED, giữ bản ghi chưa xác minh, dry-run rồi mới chuyển thật. Không mặc định xác nhận dữ liệu liệu trình cũ.

## Cập nhật 20/10/2026

Đọc `BRD.md`, `BUSINESS_RULES.md`, `DATA_MODEL.md` để theo dõi quy tắc và schemas hiện tại. Yêu cầu người dùng mới đã chốt cần kiểm tra trùng email/SĐT, thay cho mục trùng SĐT còn mở trong bản thiết kế ban đầu. Index SĐT vẫn không unique; operations chuẩn hóa và kiểm tra trong transaction. Đã bổ sung sửa khách/dịch vụ/STAFF và ngừng/mở lại dịch vụ/STAFF; xóa mềm là thiết kế đề xuất đang áp dụng.

## Cập nhật 21/10/2026

Xác nhận phân quyền giao diện (BR-ACCESS-001): STAFF truy cập tab Hóa đơn & công nợ, Tiền cọc và Sổ thu chi; code hiện tại hạn chế các tab này cho finance/cashier, cần cập nhật. Xác nhận nhân viên phục vụ được thu tiền và phân bổ cọc (BR-ACCESS-002): thiết kế kỹ thuật PROPOSED, chưa có code. Bán gói một luồng là nhu cầu CONFIRMED chưa có code (BR-PKG-001). Bổ sung chính sách: thanh toán 1-2 tuần (BR-PKG-002), thời hạn gói theo loại dịch vụ (BR-PKG-003), bảo lưu tùy trường hợp (BR-PKG-004), dừng gói có thể đổi dịch vụ tương đương (BR-TRT-002). Xếp lại lịch hoãn bằng lịch mới xung đột với reschedule-on-same-record hiện tại (BR-TECH-008); cần xét lại code. Rà soát và đồng bộ các câu hỏi mở BR-OPEN-001 đến BR-OPEN-010: phân biệt rõ nội dung đã biết và nội dung còn mở; xác nhận buổi thực hiện trên app và không tự kết luận ảnh chụp nhóm chat là đủ (BR-OPEN-003); giữ nguyên trạng thái OPEN cho các nội dung chưa được chốt.

Thiết kế menu phân cấp (BR-ACCESS-001):
- Tái cấu trúc menu sang dạng phân cấp có khả năng thu gọn/mở rộng:
  - **Tổng quan** (`overview`)
  - **Vận hành**: Lịch hẹn (`appointments`), Khách hàng (`customers`)
  - **Dịch vụ & liệu trình**: Danh mục dịch vụ (`services`), Gói liệu trình (`packages`), Buổi đã sử dụng (`treatment_uses`)
  - **Tài chính**: Hóa đơn & công nợ (`invoices`), Tiền cọc (`deposits`), Sổ thu chi (`cash`), Chốt sổ ngày (`days`), Thống kê dòng tiền (`reports`)
  - **Quản trị**: Nhóm Nhân viên [Danh sách nhân viên (`staff`), Lương (`salary`), Hoa hồng (`commission`)], Nhật ký thao tác (`audit`)
- Mỗi mục con mở một trang riêng biệt, không cuộn gộp trên trang dài.
- Trang Lương và Hoa hồng được phân quyền xem: Nhân viên chỉ xem của chính mình, Chủ spa xem toàn bộ. Công thức tính hoa hồng và quyền quản lý xem nhân viên khác được đánh dấu rõ ràng là OPEN (BR-OPEN-011, BR-OPEN-012, BR-OPEN-013). Hệ thống ghi nhận sản lượng thực tế (ca làm, buổi ghi) mà không tự ý tính toán tiền hoa hồng giả định.


## Cập nhật ưu tiên theo yêu cầu mới nhất — 21/10/2026

Menu phân cấp có thể thu gọn/mở rộng, dùng chung cấu hình cây trên desktop và mobile. Tổng quan tại `/`; mỗi mục hoạt động mở trang riêng `/workspace/{section}`, hỗ trợ tải lại và Back/Forward. Server kiểm tra phiên và quyền: services/staff/audit chỉ OWNER, days/reports OWNER hoặc thu ngân. Không thay đổi quyền ghi tài chính hay phạm vi dữ liệu API workspace.

Yêu cầu này thay thế mô tả trước về trang Lương/Hoa hồng hiển thị sản lượng: chỉ tạo trang hoạt động khi nghiệp vụ được xác định. Hiện hai mục chỉ ghi “Chưa triển khai”, không liên kết, không có trang hoạt động, schema hoặc API lương/hoa hồng. Không tạo kỳ lương giả hay suy ra hoa hồng từ người ghi buổi. Khi triển khai: backend lấy spaId/actorId từ phiên, STAFF chỉ xem của mình, OWNER xem toàn spa. BR-OPEN-011 (công thức/thời điểm hoa hồng), BR-OPEN-012 (quyền quản lý xem nhân viên khác), BR-OPEN-013 (quy chế và kỳ lương) giữ OPEN. Cấu hình route là thiết kế kỹ thuật; không chốt thêm chính sách tài chính.


## Quyết định triển khai luồng — 21/10/2026
Theo yêu cầu mới nhất: triển khai sellPackage, thu tiền/phân bổ cọc cho nhân viên phục vụ và tạo lịch mới khi xếp lại POSTPONED. Các mục kế hoạch/chưa có code trước đó cho các luồng này đã được thay thế; đọc BUSINESS_RULES, DATA_MODEL và API cập nhật.
CONFIRMED: lịch cũ được giữ; bán gói một thao tác; dùng gói còn nợ trong hạn đã chọn; xác nhận tiền thực nhận và tham chiếu ảnh chuyển khoản gửi nhóm; phân bổ cọc giữ số dư.
PROPOSED kỹ thuật đang áp dụng: liên kết lịch kế tiếp bằng rescheduledFromId cùng unique index; STAFF chỉ payment/allocate hóa đơn trực tiếp hoặc gói có lịch CONFIRMED/COMPLETED được giao; hạn thanh toán chọn tường minh trên Invoice; schema/action như API cập nhật. Mọi mutation tuần tự trong transaction, bảo vệ Control theo spa, quyền user được nạp lại, audit và idempotency commit cùng dữ liệu.
OPEN: chế tài quá hạn, chuẩn số ngày và mốc tính hạn; giá trị buổi còn lại khi đổi gói; quy trình/tiêu chí bảo lưu. Không suy ra hoàn tiền, quy đổi buổi hay tự khóa gói. Không giả định tham chiếu ảnh ngân hàng là phương thức xác nhận buổi liệu trình được spa duyệt; BR-OPEN-003 vẫn giữ.


## Thiết kế ghi buổi ký trực tiếp — 21/10/2026
Theo xác nhận mới nhất: thay form chọn phương thức/tham chiếu bằng thông tin khách/gói/người thực hiện/buổi và ô ký tay/chuột. Khách có lịch thực hiện tại Lịch hẹn; không lịch thực hiện trên Gói. Ký lại xóa nét, Hủy không lưu; submit khóa khi chữ ký trống/đang gửi. SVG chỉ render polyline từ tọa độ hữu hạn, không chèn markup từ dữ liệu. Dùng Pointer Events + pointer capture và touch-action:none riêng khung ký; nét lưu tọa độ chuẩn hóa để xem trên nhiều kích thước.
Backend ràng buộc chữ ký với snapshot buổi và remainingBefore trong transaction. Dữ liệu thay đổi khi đang ký trả409, không tự áp chữ ký cũ cho buổi tiếp theo. Chuỗi lịch/gói/khách được kiểm tra cùng spa; không thay quyền thanh toán hoặc thu ngân. Chữ ký đầy đủ tải riêng khi người có quyền mở xem; list và audit không chứa nét ký. Không dùng ảnh ký mẫu/giả cho bản ghi lịch sử.
Bảo lưu: ACTIVE -> PAUSED -> ACTIVE bằng action OWNER, lưu before/after/lý do trong audit, không đổi remaining. Không scheduler tự mở lại, không kéo hạn dùng theo holdUntil. expiresOn là ngày OWNER nhập tường minh khi duyệt gia hạn lúc mở lại, không suy ra hạn gốc hoặc chính sách quá hạn.


## Khôi phục kết nối MongoDB - 21/10/2026

Thiết kế kỹ thuật PROPOSED: chỉ chia sẻ promise đang kết nối; xóa promise khi hoàn tất hoặc thất bại. Sau mất kết nối, lần gọi tiếp theo phải kết nối lại thay vì nhận promise thành công cũ. Log lỗi kết nối chỉ chứa mã phân loại cố định, không chứa thông báo driver có thể mang bí mật. Kiểm tra session cookie trước DB để người chưa đăng nhập vẫn nhận 401 khi DB không sẵn sàng.


## Đồng bộ điều hướng điện thoại - 22/10/2026

Theo yêu cầu người dùng: thanh dưới điện thoại lấy trực tiếp 5 nhóm cấp đầu của menu chung, cùng tên và thứ tự với menu phía trên/desktop. Nhóm mở bảng mục con nổi, không đẩy nội dung trang xuống; Tổng quan mở trang gốc. Mục con giữ kiểm tra canViewPage và mục chưa triển khai giữ trạng thái không bấm được. Đường dẫn nhóm hiện tại suy ra từ cây menu, không duy trì bảng ánh xạ riêng. Chọn mục đóng bảng; hỗ trợ đóng bằng nút, nền ngoài và Escape. Đây là thay đổi trình bày, không đổi API, schema hoặc quyền nghiệp vụ.


## Danh sách và bộ chọn khách hàng lớn - 22/10/2026

Trang Khách hàng tìm và phân trang tại backend, không lọc chỉ trong preview workspace. Bộ chọn khách trong form tìm backend, 20 kết quả mỗi trang, giữ khách đã chọn khi tìm/trang thay đổi; request cũ được hủy để tránh ghi đè kết quả mới. Sửa/thêm khách reload dữ liệu và trang khách. Các bản ghi workspace có tham chiếu khách ngoài preview được nạp đúng tên/điện thoại theo cùng spa. Chưa đổi cơ chế tải 500 của danh sách khác hoặc báo cáo khoảng ngày.


## Phân trang toàn bộ workspace - 22/10/2026

Thay thế cửa sổ dữ liệu cũ: mỗi trang danh sách gọi workspace với section, search, page, pageSize. Tìm kiếm/đếm trước khi cắt trang. Cọc và lịch sử phân bổ đổi trang độc lập. Audit lọc ngày/người/thao tác tại backend. Khi đổi bộ lọc, về trang đầu; response cũ không ghi đè request mới hoặc trang sau điều hướng. Bảng giữ phân trang local cho phần xem nhanh Tổng quan; các danh sách lịch sử dùng metadata backend. Danh mục và lựa chọn nghiệp vụ còn dùng được tải riêng với dữ liệu tham chiếu của trang, giúp lịch sử cũ hiển thị đúng tên. Xóa dòng giới hạn bản ghi trên footer, gói và nhật ký. Báo cáo dùng DB aggregate; không cộng các dòng của một trang.


## Rút gọn chữ trên điện thoại - 22/10/2026

Theo yêu cầu người dùng: gom nút menu biểu tượng vào một hàng cùng thương hiệu/tài khoản; chỉ giữ một H1 của trang. Trên mobile ẩn breadcrumb, eyebrow, mô tả trang, vai trò lặp trong header, footer và tiêu đề panel đầu khi trùng ngữ nghĩa với H1. Tổng quan bỏ phần khẩu hiệu trên mobile, giữ nút đặt lịch và số liệu; tiêu đề các phần khác nhau như lịch gần nhất/biểu đồ/lịch sử phân bổ vẫn giữ. Không ẩn lưu ý nghiệp vụ, lỗi, trạng thái hoặc nội dung xác nhận thanh toán/chữ ký. Desktop giữ cách trình bày hiện có.

### Tìm và chọn khách trong biểu mẫu
- Nhãn tìm khách được in đậm. Kết quả tên và số điện thoại hiển thị ngay dưới ô tìm kiếm dưới dạng danh sách chọn, không cần mở dropdown thứ hai.
- Danh sách có vùng cuộn và phân trang máy chủ, giữ khách đã chọn khi đổi từ khóa hoặc trang; áp dụng cho đặt lịch và các biểu mẫu dùng chung bộ chọn khách.


## Bán gói và hóa đơn — 22/10/2026
- Danh mục liệu trình tách khỏi Gói của khách: OWNER nhập mẫu, nhân viên có quyền bán chọn khách/mẫu/giá/hạn trả, thêm nhiều Quà tặng0đ và tên đợt khuyến mãi.
- Tư vấn mặc định tại form khách; form bán/hóa đơn có lựa chọn thay thế. Danh mục dịch vụ có mức hoa hồng tiền cố định, chưa hiển thị bảng tính trả hoa hồng.
- Tạo hóa đơn: tìm khách, chọn dịch vụ, sửa nội dung/giá; nếu chọn gói khả dụng của khách thì giá khóa0 và yêu cầu ký trước khi lưu. Không bấm thu tiền cho hóa đơn0.
- Hóa đơn có người tạo, nút Chi tiết/chữ ký; chi tiết hiện chữ ký trực tiếp khi được phép, quà tặng và lịch sử. Khách hàng có nút Lịch sử phân trang, mở từng hóa đơn. Menu nhật ký thao tác/buổi sử dụng được ẩn; routes cũ giữ để không phá tham chiếu lịch sử.
- Hoàn thành buổi gói từ lịch hoặc gói mở ngay hóa đơn mới0đ. Hủy ký không ghi/trừ buổi. Không tạo chữ ký/người tạo giả cho dữ liệu cũ.

Lịch sử khách có bộ chọn Hóa đơn và buổi đã thực hiện / Lịch hẹn / Gói đã mua hoặc được tặng; từng loại phân trang độc lập. Hoàn thành lịch lẻ cho người có quyền tài chính sửa nội dung/giá hóa đơn mới ngay trước khi xác nhận.

Chữ ký trong chi tiết hóa đơn: hiển thị ngay hình ký theo từng buổi, ngày thực hiện và tên gói. Hóa đơn mua gói có cả buổi của quà tặng kèm, phân trang5. Hóa đơn/lượt cũ có chữ ký đã lưu được tra qua liên kết gói/lịch, không cần tạo lại hóa đơn. Khi không có chữ ký được phép xem phải hiện trạng thái rõ ràng thay vì ẩn cả mục.


## Thu ngân tham khảo EasySalon — 22/10/2026
- Tham khảo bố cục danh mục cạnh hóa đơn, ô tìm kiếm và chuyển loại dịch vụ/gói đã quan sát trên EasySalon. Dùng màu và thành phần SpaCare, không sao chép dữ liệu tài khoản tham khảo.
- Ba phần: Khách hàng (tìm tên/SĐT phân trang, thêm khách và tự chọn khách vừa tạo); danh mục thẻ (Dịch vụ lẻ/Bán gói/Dùng liệu trình, tìm không dấu, phân trang8); hóa đơn xem trước và tổng tiền.
- Desktop danh mục/hóa đơn cạnh nhau, hóa đơn sticky; tablet/điện thoại xếp dọc, thẻ2 cột. Không có thanh tìm trùng ở header trang này. Đổi khách/loại/xóa lựa chọn xóa chữ ký cũ và lựa chọn liên quan.
- Bán gói có nhiều quà tặng0đ và tên đợt; dùng gói chỉ hiện ACTIVE/còn buổi của khách đã chọn, giá0 và yêu cầu chữ ký. Backend tiếp tục xác minh mọi điều kiện khi lưu.
- Lưu xong mở Chi tiết hóa đơn để xem chữ ký và chọn Thu tiền mặt/Chuyển khoản; form payment xác nhận thực nhận vẫn dùng chung. Reset bản soạn sau khi lưu thành công; lỗi giữ nội dung để sửa/retry. Chọn danh mục không tạo nháp DB.
- Nút Tạo hóa đơn ở danh sách và Bán gói ở gói khách cùng dẫn về Thu ngân; lịch sử/hóa đơn cũ giữ cách truy cập cũ. Không bổ sung giỏ nhiều dịch vụ/sản phẩm hay chính sách tài chính từ EasySalon.


## Các màn tham khảo EasySalon — 22/10/2026
- Thanh bộ lọc chung cho lịch, hóa đơn, cọc, gói, dịch vụ, nhân viên, thu chi/chốt sổ. Bộ lọc lưu URL để tải lại/Back giữ lựa chọn; đổi bộ lọc về trang1. Tìm kiếm vẫn riêng và áp dụng cùng bộ lọc tại backend.
- Lịch: Hôm nay/7 ngày tới/khoảng ngày, chọn trạng thái/nhân viên. Danh sách giữ đầy đủ dời/hoãn/hủy; Lịch theo ngày là agenda phân trang, có giờ/khách/dịch vụ/nhân viên và hoàn thành. Không hứa lịch đã tải đủ toàn bộ ngày khi còn trang khác.
- Khách: cột lần đến/lịch tới theo quyền; hồ sơ có ghi chú/tư vấn/tổng hợp trong phạm vi, ba tab Hóa đơn-chữ ký/Lịch hẹn/Liệu trình. Nút đặt lịch điền sẵn khách; nút thu ngân chọn sẵn khách (chỉ tài chính).
- Dịch vụ: nhập nhóm, lọc nhóm/trạng thái; nhóm gói kế thừa dịch vụ và chọn được ở Thu ngân. Không tự gán nhóm cho dữ liệu cũ.
- Thu chi: mã phiếu/người tạo, chọn tiền mặt/ngân hàng/thu-chi/ngày/nhân viên; ba số thu/chi/chênh lệch tính cả tập lọc. Giữ lưu ý về cọc/thanh toán và đảo sai sót.
- Nhân viên: lọc trạng thái, bấm tên mở hồ sơ sản lượng và xem lịch được giao; giữ sửa/khóa theo OWNER. Không có bảng lương giả.
- Kiểm tra trực quan bằng SSR component thực + dữ liệu minh họa, CSS mobile, không tràn ngang ở viewport thực tế502px. Đây là kiểm tra bố cục tĩnh, không thay kiểm thử tương tác hay database trên ứng dụng đang chạy.


## Giao diện Lương / Hoa hồng — 22/10/2026
Mở hai mục trong Quản trị > Nhân viên, bỏ trạng thái chưa triển khai. STAFF chỉ đọc của mình, OWNER có chọn nhân viên và tháng.
Lương: cấu hình lương từng người; lập nháp tháng với cơ bản/thưởng/khấu trừ/lý do; xem phân rã, số buổi và hoa hồng phát sinh đúng tháng đang chọn; duyệt; ghi nhận chi qua tiền mặt/chuyển khoản có checkbox thực chi. Hoa hồng tháng trước chưa chốt vẫn ở kỳ tháng trước. Bảng duyệt/chi không có sửa/xóa. Danh sách phân trang10. Cài lương không đồng nghĩa đã chi; duyệt không tạo phiếu chi.
Hoa hồng: tổng tiền/số ca-buổi/thành phần chưa chốt, từng dòng dịch vụ/người làm/ngày/nguồn và trạng thái vào bảng/đã chi. Không lấy doanh thu khách trả làm hoa hồng.
Hóa đơn lẻ không lịch có nút Hoàn thành dịch vụ / ghi hoa hồng, chọn người trực tiếp làm; tạo hóa đơn hoặc bán gói chưa ghi Commission. Buổi gói không lịch cho người có quyền chọn nhân viên trước ký; đổi người xóa chữ ký. Có lịch giữ người của lịch.
Các phiếu chi PAYROLL hiển thị Chi lương và không có Đảo sai sót thông thường. Không có chuyển tiền thật hoặc tài khoản ngân hàng nhân viên trong MVP này.


## Cài hoa hồng theo dịch vụ — 22/10/2026
Trang Hoa hồng của OWNER có vùng Hoa hồng theo dịch vụ, nút ＋ Tạo hoa hồng mở chọn dịch vụ + tiền cố định mỗi lần. Danh sách tìm theo tên, phân trang10, Sửa hoa hồng từng dịch vụ; dịch vụ ngừng có nhãn. Chưa có dịch vụ dẫn sang Thêm dịch vụ. STAFF chỉ xem khoản hưởng, không có cấu hình.

## Lịch hẹn ngang và giờ hoạt động - 23/10/2026
CONFIRMED theo yêu cầu người dùng: giờ vận hành 09:00–22:00 Asia/Ho_Chi_Minh. Public booking tạo mốc bắt đầu mỗi 30 phút, lọc theo duration để endAt không vượt 22:00. Backend áp dụng cùng kiểm tra cho appointment, rescheduleAppointment và POST /api/booking. Lịch theo ngày trình bày trục ngang chia theo nhân viên; lịch cũ ngoài giờ vẫn hiện với viền cảnh báo. Đây là giờ hoạt động nghiệp vụ, không thay đổi schema.

## Đặt lịch web và cạnh tranh khung giờ - 23/10/2026
Frontend giữ UUID cho cùng nội dung khi retry, tạo UUID mới nếu nội dung đổi, gửi thời gian theo +07:00 và bỏ số điện thoại giả. Khi backend trả 409, hiển thị thông báo trong role=alert, giữ form để khách chọn giờ khác. Backend kiểm tra overlap bằng startAt < end mới và endAt > start mới, chỉ CONFIRMED, chung Control guard với operations để tránh race. Không trả chi tiết lịch của người khác.

## Đơn giản phiếu kho - 23/10/2026
Nhập/xuất từ thẻ sản phẩm: tiêu đề ghi tên sản phẩm, mô tả có SKU/tồn hiện tại; productId giữ trong defaults, form chỉ nhập số lượng và không hiển thị lý do. Nút nhập/xuất chung vẫn có bộ chọn sản phẩm.

## Ảnh và danh mục sản phẩm công khai - 23/10/2026
Form sản phẩm dùng bộ chọn ảnh với nút Chọn ảnh/Chụp ảnh, preview và Bỏ ảnh. Khóa nút lưu trong lúc tải; lỗi tải giữ ảnh cũ và hiển thị thông báo. Ảnh tối đa 5 MB; HEIC hiển thị hướng dẫn đổi JPG. Menu desktop/mobile/footer có Sản phẩm; danh mục công khai dạng thẻ 3 cột desktop, 2 cột tablet, 1 cột điện thoại, ảnh lazy load, tìm kiếm và phân trang. Không hiển thị dữ liệu kho chính xác cho khách.

## Giao diện dùng chung - 23/10/2026
Theo yêu cầu người dùng: ngoài và trong dùng cùng bộ màu, font, nút, ô nhập và thẻ nội dung trong ui.css. Brand dùng chung cho trang công khai, quản lý và đăng nhập/đăng ký; menu công khai dùng một cấu hình cho desktop/mobile; ServiceCard dùng chung trang chủ và danh mục. Trang chủ rút gọn thành giới thiệu, dịch vụ, sản phẩm qua liên kết và thông tin spa; footer liên hệ gọn, giờ 09:00–22:00. Không đổi route công khai, quyền, dữ liệu hoặc luồng nghiệp vụ; /workspace vẫn là tổng quan quản lý và / là trang chủ công khai.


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


## Chuông và Web Push — 23/10/2026
PROPOSED kỹ thuật: component Notifications dùng chung desktop/mobile trong workspace của OWNER, 30 thông báo mới nhất và nút cấp quyền/tắt nhận trên thiết bị. Manifest standalone, biểu tượng PNG và service worker chỉ nhận push/click, không cache dữ liệu riêng. Crypto dùng Node OpenSSL theo RFC 8291/8292; outbox transaction, dispatch sau commit và scheduler Bearer tùy cấu hình. Chi tiết: PUSH_NOTIFICATIONS.md. Hotline chân trang/nút gọi đổi 0329357116.


## Nhân viên dùng số điện thoại — 23/10/2026
Form tạo/sửa nhân viên đổi Email thành Số điện thoại (tel, bắt buộc); tạo giữ họ tên/mật khẩu/quyền thu ngân. Danh sách và hồ sơ ưu tiên phone, fallback email cho dữ liệu cũ. Hai form đăng nhập đổi nhãn sang Số điện thoại hoặc email, dùng text để nhận được cả hai. login-identity.ts dùng chung chuẩn hóa và validation; backend tiếp tục giữ quyền/transaction/audit. Không tạo hệ thống tài khoản mới hay reset tài khoản cũ.


## Bỏ ô tham chiếu ảnh chuyển khoản — 23/10/2026
CONFIRMED theo yêu cầu mới nhất: bỏ trường nhập tham chiếu ảnh chuyển khoản trong form thu tiền hóa đơn; không bắt ghi chú thay thế. Quy tắc này thay yêu cầu ghi tham chiếu/ghi chú ảnh khi thu chuyển khoản trước đây. Vẫn bắt xác nhận đã kiểm tra tài khoản và thực nhận tiền, giữ quyền, trạng thái ngày, transaction, idempotency và audit. PROPOSED kỹ thuật: paymentEvidence dùng chung chỉ kiểm tra receivedConfirmation; transferReference vẫn là trường tùy chọn trong API/schema và giữ toàn bộ dữ liệu lịch sử. Không thay quy trình xác nhận buổi liệu trình/chữ ký; tham chiếu chi lương riêng không thuộc thay đổi này.


## Trạng thái sổ hôm nay và mở sổ lặp — 23/10/2026
PROPOSED kỹ thuật theo yêu cầu sửa lỗi danh sách trống nhưng mở sổ báo đã tồn tại: GET workspace thêm todayDay cho OWNER/thu ngân, query trực tiếp cùng spa/ngày Việt Nam và độc lập bộ lọc/phân trang. Trang days không áp dụng từ khóa search vì không có ô tìm kiếm; vẫn giữ lọc trạng thái/khoảng ngày. UI hiển thị rõ hôm nay chưa mở/đang mở/đã chốt; đã mở không hiện nút tạo thêm, đã chốt chỉ OWNER có Mở lại với lý do. openDay trên sổ OPEN trả sổ hiện có, không đổi tiền đầu ngày, không tạo sổ thứ hai; sổ CLOSED trả 409 và không tự mở lại. Giữ transaction, idempotency và audit snapshot thực tế. Không thay chính sách ai được mở/chốt/mở lại hoặc ghi đè dữ liệu lịch sử.


## Xuất PDF hóa đơn và hoa hồng - 23/10/2026
CONFIRMED: PDF để tải, in hoặc chia sẻ hóa đơn khách hàng và bảng kê hoa hồng theo nhân viên/tháng trên máy tính và điện thoại.
PROPOSED kỹ thuật: API chỉ đọc từ phiên active và cùng spa. OWNER xem phạm vi spa; STAFF giữ quyền đọc hóa đơn hiện có, chỉ xuất hoa hồng của mình. Không ghi tài chính hoặc xác nhận thu tiền/chi lương. Bảng kê lấy toàn bộ tháng theo giờ Việt Nam, tách dịch vụ/bán gói, giữ điều chỉnh âm.
Nút Tải PDF; sau khi tạo có Xem / In PDF và Chia sẻ PDF. Web Share chia sẻ file nếu được hỗ trợ, fallback mở PDF. Đổi bộ lọc hủy kết quả đang tạo. Canvas font thiết bị, A4 nhiều trang, lặp tiêu đề cột. PDF dạng ảnh, chưa tìm kiếm/copy chữ. Không gửi dữ liệu tới dịch vụ PDF ngoài. tests/pdf-browser-fixture.mjs dùng dữ liệu giả.


## Mẫu bill Thanh Thư Spa - 23/10/2026
Theo yêu cầu người dùng: PDF hóa đơn dạng bill dọc, đầu trang Thanh Thư Spa, địa chỉ CL12 Đầm Lau, xã Phụng Công, tỉnh Hưng Yên; hotline giữ 0329 357 116. Có thông tin khách, dịch vụ/quà tặng, tổng/đã trả/còn nợ, vùng khách ký và người lập, lời cảm ơn. Không tự thêm VAT, giảm giá hay xác nhận đã thanh toán. Vùng ký giấy không thay chữ ký điện tử đã lưu. Bảng kê hoa hồng giữ bố cục riêng.


## Liệu trình theo số buổi hoặc thời gian — 23/10/2026
CONFIRMED theo yêu cầu mới nhất: danh mục có hai loại lựa chọn: SESSIONS nhập số buổi, TIME nhập thời hạn và không giới hạn số lần làm (ví dụ triệt 24/36 tháng). Thay thế phần chỉ hỗ trợ số buổi trước đây và chốt BR-OPEN-007 trong phạm vi này. Cả hai loại vẫn ký, ghi lịch sử từng lần, hóa đơn buổi 0đ và hoa hồng thực hiện theo quy tắc hiện có; tài chính mua gói vẫn riêng.
PROPOSED kỹ thuật: PackageTemplate/Treatment bổ sung packageType, durationMonths (1–120); TIME không lưu totalSessions/remaining, Treatment snapshot startsOn/expiresOn YYYY-MM-DD và usedSessions. Mặc định dữ liệu cũ thiếu packageType là SESSIONS, không backfill hay thay quyền lợi gói đã bán. Mốc từ ngày mua hay lần đầu vẫn OPEN: khi bán TIME (kể cả quà) phải chọn startsOn theo thỏa thuận, không tự mặc định. Hạn tính cộng tháng lịch, chặn ngày không tồn tại, kẹp cuối tháng; bao gồm ngày đầu/cuối theo giờ Việt Nam.
API packageTemplate/updatePackageTemplate nhận packageType + totalSessions hoặc durationMonths, không cả hai; sellPackage thêm startsOn bắt buộc nếu gói chính/quà thuộc TIME. Tạo/gửi lại vẫn transaction + idempotency + audit và cùng spa. use/invoice/completeTreatmentAppointment giữ remainingBefore: số buổi còn với SESSIONS, bộ đếm usedSessions với TIME để bắt xung đột chữ ký (0 ở lần đầu). Ghi TIME tăng usedSessions, không giảm quota hoặc tự COMPLETED. Backend chặn chưa bắt đầu/hết hạn/bảo lưu khi ghi lần làm và kiểm tra ngày dự định khi tạo/dời lịch. Bảo lưu không tự cộng hạn; OWNER gia hạn riêng như hiện có.
Giao diện danh mục chọn loại rồi hiện đúng ô; bán gói chọn ngày bắt đầu và xem hạn. Danh sách/thu ngân/lịch sử/khách hàng hiển thị hạn và không giới hạn thay số buổi. Không đổi indexes, không chạy migration dữ liệu vận hành.


## Thời gian trên danh sách hóa đơn — 23/10/2026
Theo yêu cầu người dùng: hiển thị Ngày lập (ngày/tháng/năm, giờ:phút theo Asia/Ho_Chi_Minh) ngay dưới mã hóa đơn trong danh sách Hóa đơn & công nợ, trên cả desktop/mobile; dùng createdAt đã có, không cần mở chi tiết. Bản ghi thiếu thời gian hiển thị Chưa ghi nhận, không tự suy ngày.


## Hoa hồng chủ spa và thông tin khách — 23/10/2026
CONFIRMED: chủ spa trực tiếp bán gói cũng được ghi nhận và hiển thị hoa hồng bán gói 5% như nhân viên theo tiền thực thu đủ điều kiện. Giữ quy tắc cũ về thời điểm hưởng, hoàn/đảo và chống trùng; không tự backfill người bán hoặc hoa hồng lịch sử. Trang Hoa hồng thêm bộ lọc nhanh Của tôi cho OWNER; danh sách người hưởng gồm OWNER/STAFF.
GET /api/payroll view=commission và PDF hoa hồng bổ sung customerName/customerPhone từ Customer cùng spa, chỉ truy vấn customerId có trong các khoản hoa hồng đã lọc theo quyền, tháng và trang (PDF toàn bộ phạm vi xuất). STAFF chỉ xem khoản của mình, không nhận danh sách khách toàn spa hay ghi chú khách. Dữ liệu thiếu khách hiển thị Chưa ghi nhận. Không thay schema/index, số tiền hoặc trạng thái bảng lương.


## Bảng lương cuối tháng — 23/10/2026
Theo yêu cầu người dùng: trang Lương ưu tiên bảng tổng hợp theo tháng, một dòng mỗi bảng lương nhân viên: lương tính (kèm cơ bản), hoa hồng dịch vụ, hoa hồng bán gói, thưởng, khấu trừ/tạm ứng, thực nhận, trạng thái và thao tác. Trên điện thoại chuyển thẻ có nhãn. Công/nghỉ/ghi chú nằm trong Chi tiết công. Cài lương và công/nghỉ đưa xuống dưới bảng. Dữ liệu dùng snapshot Payroll và tổng toàn bộ lọc hiện có, không tự lập/duyệt/chi cuối tháng và không đổi công thức hay chính sách. Thực nhận đã bao gồm hai loại hoa hồng; không trừ leaveDeduction lần hai.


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


## Bảng lương chung trên điện thoại — 23/10/2026
Theo chỉnh sửa mới nhất của người dùng, thay thiết kế thẻ từng người trên mobile: giữ một bảng chung nhiều cột, mỗi nhân viên một dòng, cuộn ngang trong vùng bảng và cố định cột tên. Có hướng dẫn vuốt ngang, vùng bảng focus được bằng bàn phím; không làm tràn ngang toàn trang. Không đổi dữ liệu/công thức lương.


## Rút gọn bảng lương điện thoại — 23/10/2026
Theo yêu cầu mới nhất tránh vuốt ngang dài: mobile hiển thị một bảng chung 4 cột Nhân viên/Lương/Hoa hồng/Thực nhận, vừa chiều rộng; gộp hoa hồng dịch vụ+bán gói trong cột Hoa hồng, đơn vị đồng ghi chung. Chi tiết mở một dòng toàn chiều rộng bên dưới để xem phân rã/thưởng/khấu trừ/tạm ứng và thao tác theo quyền/trạng thái. Desktop giữ các cột đầy đủ. Thay thiết kế bill thẻ và bảng 1180px cuộn dài trên điện thoại trước đó.


## Bảng lương đầy đủ khi xoay điện thoại — 23/10/2026
Yêu cầu mới nhất thay bảng mobile rút gọn: giữ một bảng chung đầy đủ 12 cột ở mọi kích thước: nhân viên, lương cơ bản, công/nghỉ, lương tính, HH dịch vụ, HH bán gói, thưởng/phụ cấp, khấu trừ, tạm ứng, thực nhận, trạng thái và thao tác. Không gộp/ẩn khoản tài chính vào Chi tiết. Cố định tên khi cuộn trong vùng bảng; có hướng dẫn xoay ngang điện thoại. Không tràn ngang toàn trang, không đổi công thức/quyền/dữ liệu.


## Chấm công dạng bảng chung — 23/10/2026
Sửa phần còn thiếu theo ảnh người dùng: Tổng hợp công/nghỉ, danh sách nghỉ phép và ngày công thực tế dùng bảng HTML chung có hàng/cột/đường kẻ trên cả desktop/mobile, không đổi thành thẻ từng nhân viên. Giữ phân trang, các cột thông tin và quyền Sửa/Duyệt/Từ chối. Cuộn trong vùng bảng, cố định cột nhân viên, hỗ trợ xoay ngang điện thoại. Không đổi nghiệp vụ hay dữ liệu.


## Một bảng tổng hợp lương và công/nghỉ — 23/10/2026
Theo yêu cầu mới nhất: trang Lương chỉ có một bảng chung theo nhân viên/tháng, đủ lương cơ bản, công/nghỉ, lương tính, hai loại hoa hồng, thưởng/phụ cấp, phạt/khấu trừ, tạm ứng, tổng thực nhận, trạng thái và thao tác. Bỏ các khối cài lương/công/nghỉ độc lập trên trang chính; Công/nghỉ mở hộp quản lý riêng cho người được chọn, Cài đặt và Tính lương nằm trên dòng. Phạt vẫn là khoản deductions nhập tay có lý do, không tự đặt mức phạt.
PROPOSED kỹ thuật: GET payroll view=salary phân trang theo STAFF trong phạm vi, trả một dòng mỗi nhân viên (kể cả chưa có Payroll); chưa lập dùng status=NOT_CREATED, _id uncreated-ID chỉ phục vụ hiển thị, không ghi Payroll giả. Tổng thực nhận/lương theo công/thưởng/phạt chưa tính hiển thị Chưa tính hoặc dấu gạch, không giả thành 0. Preview hoa hồng lấy toàn bộ khoản chưa chốt đến hết tháng giống savePayroll, gồm tồn kỳ trước. Các tổng salarySummary vẫn chỉ cộng bảng lương đã lưu. Mọi tham chiếu cùng spa/quyền như trước.
Rows thêm currentWorkdays/currentLeaveStats cho công/nghỉ thực tế, tách khỏi snapshot đã tính lương; không thay đổi snapshot APPROVED/PAID khi nguồn công/nghỉ/hoa hồng thay đổi. Bấm Tính lương vẫn dùng transaction/idempotency/audit savePayroll và kiểm tra dữ liệu công theo chính sách. Không tự duyệt/ghi chi. Không đổi schema/index.


## Hiển thị thưởng và phạt trong bảng lương - 23/10/2026
CONFIRMED theo yêu cầu mới nhất: bỏ ba ô Lương nháp/Chờ chi/Đã chi trên trang Lương. Cột Thưởng tự hiển thị tổng hoa hồng dịch vụ + hoa hồng bán gói + thưởng/phụ cấp thêm; hai cột hoa hồng chỉ giải thích thành phần đã nằm trong thưởng, không cộng hai lần vào thực nhận. Chưa lập lương vẫn hiện hoa hồng tạm tính. Phạt/khấu trừ tự hiển thị deductions đã lưu trong bảng lương; chủ spa nhập khoản và lý do khi tính/cập nhật nháp. Không tự suy mức phạt từ nghỉ hoặc đi muộn, không thay snapshot đã duyệt/chi, schema, API hay công thức tài chính.


## Nhập danh mục thật và lịch chỉ ghi giờ đến — 24/10/2026
CONFIRMED: người dùng yêu cầu nhập danh mục Excel và chọn “Chỉ ghi giờ đến”. Không bắt thời lượng dịch vụ; lịch mới/dời lịch chỉ có startAt trong 09:00–22:00 giờ Việt Nam, không suy giờ kết thúc hay chặn nhân viên theo khoảng thời gian. Spa tự cân đối ca; cho phép nhiều lượt đến cùng giờ. Thay yêu cầu trước về chống chồng lịch/kín lịch bằng thời lượng. Giữ idempotency, quyền cùng spa, transaction, audit và lịch hoãn tạo bản mới. duration/endAt cũ giữ để tra lịch sử; dời lịch CONFIRMED bỏ endAt sau khi audit before, lịch POSTPONED cũ không đổi.
CONFIRMED: dịch vụ có hoa hồng cố định mỗi lần; triệt lông trong bảng có cả giá lẻ và gói TIME 36 tháng không giới hạn lượt, bắt đầu ngày mua (kể cả gói tặng cùng loại). Backend sellPackage dùng ngày Việt Nam tại giao dịch khi service.category=TRIỆT LÔNG và template TIME/36; không lấy startsOn do client gửi cho nhóm này. Gói khác giữ ngày thỏa thuận. Không backfill gói cũ.
PROPOSED kỹ thuật: đặt online tạm giao OWNER active đầu tiên, fallback nhân viên đầu tiên theo _id để spa sắp xếp lại; không coi đó là nhân viên đang rảnh. Timeline ô một mốc cho lịch mới, không biểu thị thời lượng; phản hồi đặt online không trả duration. Service create/update không bắt duration; trường legacy nếu gửi vẫn kiểm tra 5–480. Không đổi schema/index.
PROPOSED kỹ thuật: npm run db:import-catalog đọc XLSX trên Windows, tối đa 10 MB/1000 dòng, sheet đầu, không công thức; mặc định chỉ xem trước, không kết nối DB. --write yêu cầu --database khớp URI, chủ active xác thực lại bằng mật khẩu từ env (công cụ vận hành cục bộ, không phải endpoint công khai; không nhận spaId từ file). Không tạo session web mới; scope lấy từ User trong transaction. Một transaction cho toàn file, Control guard tuần tự, audit từng dòng và Idempotency catalog-v1 theo tên/nhóm chuẩn hóa. Chạy lại cùng nội dung bỏ qua; khác nội dung/trùng danh mục đang có thì dừng, không ghi đè. Không tạo hóa đơn/thu chi/công nợ hay khoản hoa hồng phát sinh.
Giá theo khoảng: thêm cột Giá mặc định (VNĐ), hoặc người chạy chủ động chọn --use-min-price. Đây là giá mặc định kỹ thuật, không chốt giá khách; khoảng gốc/ghi chú lưu trong Audit.details.source, chưa có field khoảng giá trong Service/UI. Triệt lông tạo Service giá lẻ từ cột Giá lẻ (VNĐ) hoặc ghi chú “Giá lẻ: ... đ/lần”, và PackageTemplate TIME/36 giá gói từ cột Giá từ/Giá đến. Hoa hồng 0 được giữ. Không nhập thời lượng giả. CLI không xóa/reset dữ liệu. Hướng dẫn: IMPORT_CATALOG.md.


## Log backend có cấu trúc — 24/10/2026
ĐỀ XUẤT thiết kế kỹ thuật: log JSON ra stdout/stderr gồm thời gian, cấp độ, sự kiện, `requestId` do máy chủ tạo, `actorId/spaId` đã xác thực, thao tác thành công đã kiểm tra, trạng thái và `durationMs`. Phản hồi API lỗi có `X-Request-Id`; operations/login cũng trả trường này khi thành công. Lỗi dự kiến ghi mức warn, lỗi máy chủ mức error, thao tác/login thành công mức info. `operation.completed` nghĩa là yêu cầu hoàn tất sau khi `operate` trả kết quả (kể cả phát lại idempotent); không chứng minh đã tạo bút toán tài chính mới. Callback giao dịch không ghi log thành công. Audit trong cơ sở dữ liệu hiện tại vẫn là lịch sử nghiệp vụ lâu dài.
Không ghi body yêu cầu, query string, mật khẩu, cookie, token, khóa idempotency, thông tin khách, chữ ký, lỗi thô, stack trace hoặc URI kết nối vào log. Lỗi dùng mã phân loại cố định. Lỗi xuất log không được làm thay đổi kết quả transaction/HTTP. Có thể xem log local trong terminal `npm run dev` hoặc mục Logs của dự án Vercel; thời hạn lưu phụ thuộc gói hosting. Không bổ sung trình xem log hoặc collection mới.


## Chặn liên kết khách chưa xác minh — 24/10/2026
CONFIRMED: yêu cầu sửa lỗ hổng không cho nhận hồ sơ khách khác bằng tên/số điện thoại tự khai. PROPOSED kỹ thuật đang áp dụng: tạm đóng tự đăng ký (POST /api/auth/register trả 403 trước khi đọc body/kết nối DB/tạo session); /register hiển thị thông báo thay form. /customer chỉ hiển thị thông báo cho CUSTOMER, không truy vấn hoặc trả lịch sử kể cả có customerId cũ; OWNER/STAFF chuyển /workspace, chưa đăng nhập chuyển /login. Đây là biện pháp containment thay thế tạm thời dashboard CUSTOMER trong BR-CUSTOMER-001, không phải triển khai OTP. Không tự liên kết bằng tên/điện thoại, không tin các liên kết cũ là đã xác minh. Không xóa/sửa User, Customer, Session hoặc dữ liệu tài chính hiện tại; không đổi schema/index. Chủ spa vẫn nhập khách qua workspace. Muốn mở lại phải triển khai và kiểm thử quy trình xác minh/liên kết được duyệt, rà soát tài khoản cũ và các đường truy cập. Không rollback về bản có lỗ hổng; nếu rollback ứng dụng khác phải giữ bản vá này. Bản vá chỉ có hiệu lực trên web production sau khi được deploy.

Bản vá cũng từ chối đặt lịch bằng phiên CUSTOMER (403 trước khi mở transaction), tránh tiếp tục dùng customerId cũ chưa xác minh. Đặt lịch khách vãng lai và quản lý nội bộ giữ luồng hiện tại; không coi số điện thoại khách vãng lai là bằng chứng sở hữu hồ sơ.


## BR-CARD-001 — Thẻ tiền mặt khách hàng — 24/10/2026
CONFIRMED theo yêu cầu người dùng: khách mua riêng thẻ (ví dụ 800.000đ), phải thực trả đủ mới phát hành/dùng; dùng cho dịch vụ lẻ (ví dụ 400.000đ còn 400.000đ), không dùng mua gói hoặc sản phẩm. Thiếu số dư được thu thêm tiền mặt/chuyển khoản. Cả thẻ mua và thẻ tặng không hết hạn, không hoàn hoặc đổi tiền mặt. Khi bán gói có thể tặng thẻ với mệnh giá nhập riêng (ví dụ gói 3.000.000đ tặng thẻ 800.000đ); thẻ tặng không làm tăng tiền thực thu. Không đồng nhất thẻ với tiền cọc.
PROPOSED kỹ thuật: OWNER/STAFF có cashier được bán thẻ và phát hành quà cùng sellPackage; nhập đợt khuyến mãi khi tặng. Quà phát hành ngay trong transaction bán gói; chưa chốt quy chế riêng cho gói chưa thu đủ hoặc ngừng/hoàn gói có quà thẻ, nên không tự suy cách thu hồi/đổi giá trị. Bản đầu chặn refundPackage và updateInvoice khi đã phát hành thẻ tặng, để tránh mất đối chiếu; cần spa quyết định workflow xử lý ngoại lệ trước khi hỗ trợ. Bán thẻ chưa sinh hoa hồng bán gói 5%; hoa hồng dịch vụ giữ quy tắc thực hiện hiện hành. Không tự chốt doanh thu kế toán BR-OPEN-006.
PROPOSED kỹ thuật: dùng thẻ theo quyền thu tiền hóa đơn hiện có (OWNER/thu ngân hoặc STAFF phụ trách lịch); cùng spa và cùng khách, chỉ SERVICE hoặc hóa đơn legacy có serviceId và không có liên kết liệu trình. Nhân viên chọn thẻ, số tiền trừ và phần thu thêm, xác nhận trước lưu; không tự trừ chỉ vì mở hóa đơn. Mỗi lần dùng yêu cầu sổ hôm nay đang mở, transaction snapshot/majority với Control guard + Idempotency + Audit. Không âm số dư, không trả vượt công nợ, không dùng thẻ người khác, không ghi CashEntry cho phần trừ thẻ. Quy trình chuyển thẻ, nạp thêm, đảo sử dụng và sửa sai tiền mua thẻ còn OPEN; không triển khai hoàn bằng reverseCash.

UI: Khách hàng → Hồ sơ/lịch sử → Thẻ tiền mặt (OWNER/thu ngân): mua thẻ, số dư, nguồn mua/quà, lịch sử phân trang. Chi tiết hóa đơn dịch vụ lẻ có chọn thẻ, preview số tiền trừ/thu thêm, xác nhận thực nhận tiền thêm; chỉ lưu sau bấm xác nhận. Thu ngân và form bán gói có Thẻ tiền tặng kèm; 0 là không tặng. Không thêm trang quản trị riêng. Ledger snapshot số dư trước/sau, audit gắn invoiceId để tra hóa đơn.
Rollout: mã mới chưa deploy; scripts/setup-cash-cards.ts chỉ tạo thêm 2 collections/indexes tại spacare_dev/spacare_test, từ chối production/Vercel production. Không chạy db:setup hoặc migration vào spacare_live. Production cần review collections/indexes và backup, xin xác nhận riêng trước bước triển khai có ghi DB; không chạy trong build. Rollback code không xóa collections/ledger hoặc reset số dư; khi đã có giao dịch thẻ, không quay về bản không tính cardPaid. Bản cũ không biết CARD_SALE có thể đảo sai tiền mua thẻ, nên phải giữ guard/bản vá tương thích hoặc tạm khóa ghi khi rollback.


## Trang thẻ tiền mặt tham khảo EasySalon — 24/10/2026
CONFIRMED: người dùng yêu cầu tham khảo https://my.easysalon.vn/cashcard để tổ chức giao diện thẻ. Đã quan sát trang danh sách rỗng, tìm theo tên/SĐT, cột mã/trạng thái/khách/số dư/hạn/thời gian và hộp Tạo mới. Chỉ mở/xem rồi hủy form, không tạo thẻ hay sửa dữ liệu ở hệ thống tham khảo. Yêu cầu mới thay thiết kế trước chỉ đặt thẻ trong hồ sơ khách bằng mục riêng Tài chính → Thẻ tiền mặt (/workspace/cash_cards). Giữ cả lối vào hồ sơ khách và thanh toán từ hóa đơn dịch vụ lẻ.
PROPOSED kỹ thuật: OWNER/thu ngân được mở danh sách toàn spa và tạo thẻ trả đủ qua action sellCashCard hiện có. STAFF thường không xem danh sách toàn spa, giữ quyền dùng thẻ theo hóa đơn được giao. Bảng gồm mã tự sinh từ ID (TM-ID), trạng thái theo số dư, tên/SĐT khách, mệnh giá, số tiền hiện tại, nguồn mua/tặng, Không thời hạn và ngày tạo theo giờ Việt Nam; tìm theo mã hoặc tên/SĐT, lọc nguồn/số dư, phân trang 10 dòng ở backend, chi tiết thẻ chỉ hiện lịch sử đúng cardId. Bộ lọc/trang lưu trên URL cardSearch/cardStatus/cardOrigin/cardPage. Mobile cuộn trong bảng, không tràn toàn trang.
Không suy chính sách mới từ EasySalon: không tự thêm hết hạn, bảo lưu, đồng sở hữu, nạp thêm, hoàn/đổi tiền; không tạo thẻ 0đ ngoài luồng quà bán gói. API GET /api/cash-cards thêm view=list&search=&status=AVAILABLE|EXHAUSTED&origin=PURCHASE|GIFT&page=1; bắt OWNER/STAFF cashier ở backend, spaId lấy từ phiên, lookup khách cùng spa chỉ trong trang kết quả, regex tìm kiếm được escape. GET hiện tại thêm cardId? để giới hạn thẻ và ledger cùng khách/spa; không thay quyền STAFF. Không thay schema/index/transaction hay dữ liệu đang dùng. Rollback UI/API list không xóa thẻ hoặc số dư và phải giữ các guard tài chính hiện có.


## Rút gọn form thêm khách — 24/10/2026
Theo yêu cầu người dùng: form Thêm khách hàng ở danh sách khách và Thu ngân chỉ nhập họ tên, số điện thoại, ghi chú; bỏ chọn người tư vấn lúc tạo khách. Không thay form sửa khách, dữ liệu người tư vấn cũ, schema/action/quyền hoặc phần tư vấn của lần bán/hóa đơn.


## Bỏ dòng tư vấn ở giao diện khách hàng — 24/10/2026
Theo yêu cầu người dùng: bỏ dòng Tư vấn dưới tên khách trong danh sách và trong hồ sơ khách hàng. Ngày đến gần nhất chỉ hiển thị khi có dữ liệu. Không sửa dữ liệu người tư vấn cũ hoặc thông tin tư vấn ở từng hóa đơn/lần bán.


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


## Tích dùng thẻ tại Thu ngân — 24/10/2026
Thu ngân và form hóa đơn có checkbox Dùng thẻ tiền mặt khi trang thẻ hiện tại có số dư. Tích chọn thẻ còn tiền đầu tiên trên trang, cho chọn lại khi nhiều thẻ; mặc định trừ tối đa số phải trả, hiển thị phần còn phải trả về 0 khi đủ số dư, phần thiếu là thu thêm theo xác nhận hiện có. Bỏ tích không gửi cashCard. Tổng giá dịch vụ giữ nguyên để đối chiếu, không biến thành hóa đơn dịch vụ 0đ; paid/cardPaid cập nhật bởi transaction invoice hiện có khi lưu. Chỉ dùng dịch vụ lẻ, không thay quyền, schema hay dữ liệu cũ.


## Hiệu năng điều hướng Workspace (2026-10-25)
Thiết kế kỹ thuật: History API gốc cập nhật URL của mục ngay lập tức và giữ nguyên khung Workspace đang gắn, bao gồm thao tác Back/Forward. Tuyến tài liệu ban đầu vẫn xác minh phiên; từng API dữ liệu tự xác minh tài khoản hiện tại, quyền và phạm vi spa. Điều hướng khách dùng lại khung và gọi trực tiếp `/api/customers`; phản hồi Workspace ban đầu chỉ tải danh sách nhân viên. Không lưu đệm dữ liệu tài chính hoặc loại bỏ bước xác thực.


Theo dõi hiệu năng (2026-10-25, ĐỀ XUẤT thiết kế kỹ thuật): các mục lương, hoa hồng, sản phẩm, nhóm sản phẩm, tồn kho và thẻ tiền mặt cũng dùng khung Workspace gọn vì từng bảng gọi API đã xác thực riêng. Điều hướng mềm gắn trực tiếp các bảng này. Tổng tài chính của bảng tổng quan chỉ tính cho mục overview; tổng lượt dùng liệu trình chỉ tính cho treatment_uses. Các tổng khác trong phản hồi mặc định bằng 0 và không phải số liệu bảng tổng quan. Các truy vấn tham chiếu tìm kiếm độc lập chạy đồng thời ngoài giao dịch. `GET /api/workspace` và `GET /api/customers` cung cấp thời lượng auth/data qua Server-Timing, không kèm giá trị yêu cầu hoặc bí mật. Không tạo bộ nhớ đệm tài khoản xuyên yêu cầu hoặc nới quyền xác thực.


Đo tiếp trên production (2026-10-25): các mẫu đọc có xác thực: khách 1316ms (auth 412,5ms, data 619,9ms), hóa đơn 2795ms (auth 422,7ms, data 1888,1ms), lịch hẹn 5401ms (auth 2148,2ms, data 2955,4ms). Đây là các mẫu đơn lẻ, không phải cam kết SLA. Tuyến phản hồi báo `hkg1::iad1`; vùng Atlas chưa được xác minh. ĐỀ XUẤT tối ưu kỹ thuật: đọc trang/danh mục đồng thời; đọc metadata hóa đơn gói/tham chiếu khách đồng thời; đếm và lấy dòng khách đồng thời, vẫn giữ phương án dự phòng trang cuối. Chỉ thay đổi đọc; kiểm tra tài khoản/phạm vi spa và ghi giao dịch backend không đổi. Đo lại sau triển khai; chỉ chọn vùng tính toán sau khi xác minh vùng cơ sở dữ liệu.


## Vùng triển khai (2026-10-25)
Ảnh Atlas do người dùng cung cấp xác nhận vùng AWS Hong Kong (ap-east-1). Đo đạc cho thấy Function production được định tuyến qua iad1 (Hoa Kỳ). ĐỀ XUẤT cấu hình kỹ thuật: đặt `hkg1` (Hong Kong) trong `vercel.json` để đặt Function cùng vùng với Atlas. Cần triển khai Vercel mới. Sau triển khai, xác minh vùng Function thực tế và Server-Timing auth/data; không kết luận hiệu năng tăng trước khi đo. Việc này không di chuyển cơ sở dữ liệu hoặc sửa dữ liệu vận hành.


## Hóa đơn Thu ngân gồm nhiều dịch vụ (2026-10-25)
ĐÃ XÁC NHẬN theo yêu cầu người dùng: Thu ngân có thể chọn nhiều dịch vụ lẻ trên cùng một hóa đơn.
`serviceInvoice` (chỉ OWNER/thu ngân): nhận `customerId`, `staffId`, `items [{serviceId,total?}]`, `dueDate?`, `cashCard?`. Backend xác minh tài khoản hiện tại và từng tham chiếu thuộc spa đã xác thực; từ chối dịch vụ/KTV ngừng hoạt động, dịch vụ trùng, danh sách rỗng, quá 30 dòng, giá không dương hoặc tổng tiền vượt giới hạn. Giá mặc định lấy từ dịch vụ hiện tại. Thao tác này không gộp gói, sản phẩm hoặc lượt liệu trình.
`Invoice.serviceItems` lưu snapshot bất biến của `serviceId/name/total/fixed-commission`. Backend tính tổng hóa đơn và hoa hồng. Hóa đơn nhiều dịch vụ không có `serviceId` ở cấp hóa đơn; hóa đơn một dòng vẫn giữ trường này để tương thích. Cả hai có `kind=SERVICE`. Hóa đơn cũ vẫn đọc được mà không cần migration.
ĐỀ XUẤT kỹ thuật: một KTV được chọn thực hiện toàn bộ dịch vụ đã chọn. Mỗi hóa đơn có một bản ghi Commission chứa tổng hoa hồng cố định và tên các dịch vụ (serviceId tùy chọn khi gộp); số tiền từng dòng vẫn lưu trong `Invoice.serviceItems`. Khi Thu ngân lập hóa đơn, hệ thống ghi ngay `performedBy/performedAt` theo luồng dịch vụ đã hoàn thành. Không tạo hoa hồng bán gói.
Giao dịch hiện có ghi đồng thời hóa đơn, hoa hồng, khoản trừ thẻ tiền mặt/khoản thu thêm (nếu có), audit và idempotency. Các thao tác ghi trong giao dịch vẫn chạy tuần tự. Thẻ tiền mặt có thể thanh toán các dòng dịch vụ lẻ; các giới hạn hiện có với gói/sản phẩm/lượt liệu trình vẫn giữ nguyên. Thanh toán và cọc thông thường áp dụng lên số dư tổng của hóa đơn. Chi tiết và PDF hiển thị riêng từng dịch vụ/số tiền. Hạn chế sửa hóa đơn đã hoàn thành không đổi.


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


## Gộp thao tác hóa đơn sai — 26/10/2026
Theo yêu cầu người dùng: danh sách và chi tiết hóa đơn dùng chung một nút mở “Xử lý hóa đơn sai”. Bên trong chọn Hủy giữ lịch sử hoặc Xóa vĩnh viễn. Giữ hộp nhập lý do/xác nhận xóa riêng, nút cuối ghi rõ thao tác. Không đổi backend/quyền/điều kiện tài chính.


## Menu quản lý cố định đáy — 26/10/2026
Thanh menu mobile cùng panel/backdrop được portal trực tiếp vào body để độc lập khỏi khung trang khi cuộn. CSS neo bottom:0, không cộng offset theo scroll/visualViewport, giữ safe-area và khoảng đệm cuối nội dung. Giữ nguyên quyền và thao tác điều hướng. Cần xác minh thao tác cuộn/thanh trình duyệt trên thiết bị thực; không suy ra đã kiểm chứng iOS từ kiểm thử desktop.


## Quà tặng dịch vụ lẻ thay cho cả liệu trình — 26/10/2026
CONFIRMED theo yêu cầu mới nhất: quà khi bán gói chỉ chọn dịch vụ lẻ, không tặng nguyên gói liệu trình. Thay quy tắc trước cho chọn PackageTemplate làm quà mới; quà đã cấp giữ nguyên quyền lợi/lịch sử. Tên/ghi chú ưu đãi (promotion) mô tả chương trình áp dụng để tra cứu, không tự tạo mức giảm giá; giữ điều kiện có quà/thẻ tặng thì nhập ghi chú.
PROPOSED kỹ thuật: sellPackage.gifts đổi thành [{serviceId}] strict, không nhận templateId/giá/số buổi từ client. Backend kiểm dịch vụ active/cùng spa và tạo chứng từ GIFT total=paid=0 liên kết hóa đơn mua. Dùng hạ tầng quyền lợi hiện có lưu một lượt dịch vụ tặng (Treatment packageType SESSIONS,totalSessions=remaining=1, không templateId/durationMonths); không cấp bảo hành/gói nhiều buổi và không tự đặt hạn. Khách có thể dùng sau qua luồng dùng quyền lợi: một lượt, chữ ký tùy chọn, hoa hồng thực hiện theo dịch vụ như trước; không sinh khoản thu/công nợ/hoa hồng bán gói cho quà. Mọi quà và gói mua cùng transaction/idempotency/audit, lỗi rollback toàn bộ. UI ghi Dịch vụ lẻ tặng 1 lần, dropdown từ Service; form cũ gửi templateId phải tải lại. Không schema/index/migration/backfill hoặc sửa dữ liệu thật.

## Chốt tải Workspace — 26/10/2026

Thiết kế kỹ thuật: yêu cầu Workspace đầu tiên bắt đầu ngay; chỉ các yêu cầu lọc tiếp theo trong cùng mục mới giữ độ trễ 250 ms. Việc tải Workspace và phân tích body JSON cùng dùng thời hạn 20 giây ở client, đồng thời hủy yêu cầu khi giao diện đã chuyển sang trạng thái khác.
Yêu cầu bị treo sẽ thoát trạng thái tải ban đầu và hiện nút thử lại như hiện có; không báo nhầm là tải dữ liệu thành công. Thay đổi này không sửa quyền, schema, action hoặc chính sách nghiệp vụ. Selenium trên Production từng ghi nhận tải Workspace chập chờn dù các lần gọi API chẩn đoán riêng trả 200; riêng quan sát đó chưa xác định được yêu cầu ban đầu nào bị treo. Chốt này không tuyên bố đã tìm ra nguyên nhân gốc hoặc triển khai sửa trên Production.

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

## Lớp điều hướng trên khung nhìn di động — 26/10/2026

Lớp cổng điều hướng Workspace cố định, xuyên suốt khung nhìn và không chặn con trỏ; chiều cao dùng `100dvh` (dự phòng `100vh`). Thanh dưới, lớp nền và bảng được định vị tuyệt đối trong lớp này; điều hướng không còn dùng thanh cố định đã biến đổi. Các mục điều hướng tương tác khôi phục sự kiện con trỏ; hộp thoại giữ z-index cao hơn. Khoảng đệm vùng an toàn và khoảng cách cuối nội dung hiện có được giữ nguyên.
Kiểm tra Chrome desktop trên trang CSS dài cho thấy thanh vẫn ở đáy khung nhìn tại vị trí cuộn 0/700/2500 và sau khi đổi chiều cao cửa sổ; không tràn ngang hoặc che điều khiển nội dung. Ca Selenium di động cũng kiểm tra vị trí portal và khung nhìn thấp hơn. Chưa xác minh hành vi trên trình duyệt Android/iOS thực; không tuyên bố đã nghiệm thu trên thiết bị.


## Điều chỉnh ngày hóa đơn đã thực hiện — 26/10/2026

CONFIRMED: OWNER có thể đổi riêng ngày nghiệp vụ của hóa đơn SERVICE/SESSION/PACKAGE/PRODUCT đủ điều kiện mà không mở quyền sửa giá, dịch vụ, số buổi hoặc lịch sử thanh toán. UI chỉ có một điểm vào “Sửa hóa đơn”; với hóa đơn đã thực hiện/đã thanh toán hoặc bị khóa `correctionOnly`, ngày và lý do được gửi qua `previewInvoiceAdjustment`, sau đó xác nhận bằng `applyInvoiceAdjustment`. UI không có nút sửa ngày riêng và không gọi `correctInvoiceDate`. Hóa đơn nhập ban đầu và hóa đơn CANCELLED không được sửa theo luồng này.

`correctInvoiceDate` vẫn tồn tại như action backend legacy cho caller tương thích/được gọi trực tiếp; đây không phải đường đi của dialog hiện tại. Action này nhận payload strict `{id, expectedUpdatedAt, issuedOn, adjustPaymentDates?, reason}`, lấy OWNER và spa từ phiên đã xác thực, kiểm tra phiên bản, ngày hợp lệ/không tương lai, hóa đơn không phải opening balance/CANCELLED và ngày cũ/mới không CLOSED. `adjustPaymentDates` chỉ là ý định legacy tường minh để đổi ngày CashEntry trực tiếp sau khi kiểm tra các liên kết và sổ ngày; dialog hiện tại không gửi cờ này.

Đổi ngày nghiệp vụ chuyển `earnedAt` của commission ledger đủ điều kiện, chưa thuộc snapshot Payroll đã chốt, sang ngày hóa đơn mới trong cùng transaction; giữ nguyên identity, amount, beneficiary và attribution. Ledger thuộc snapshot Payroll APPROVED/PAID không bị di chuyển hoặc sửa. DRAFT Payroll liên quan được tính lại theo các ledger sau correction. Nếu settled ledger khiến việc chuyển kỳ làm thay đổi kỳ đã chốt, thao tác bị từ chối; validation snapshot không duy nhất hoặc không khớp fail closed. Ngày mới khác ngày cũ dùng 12:00 Việt Nam cho `Invoice.createdAt`; cùng ngày giữ giờ cũ. `recordedAt` giữ thời điểm ghi nhận ban đầu; chứng từ cũ thiếu trường này dùng `createdAt` trước sửa. Không đổi `performedAt`, chữ ký/snapshot/digest TreatmentUse, quyền lợi Treatment, ngày bắt đầu/hết hạn gói hay lịch hẹn. Luồng chỉ sửa ngày không thay đổi Invoice total, debt, Payment, CashEntry hoặc ngày receipt/thu tiền. `updatedAt`, Control, idempotency và audit trước/sau vẫn được cập nhật trong transaction.

Không thêm schema/index/migration; không xóa hoặc tạo lại hóa đơn/bút toán để đổi ngày.


## Một điểm vào sửa hóa đơn — 26/10/2026
Theo yêu cầu mới nhất, bỏ nút Sửa ngày hóa đơn riêng ở danh sách/chi tiết. Chỉ dùng Sửa hóa đơn; ngày nằm trong form sửa. Với hóa đơn đã thực hiện/đã thanh toán hoặc có buổi liệu trình/sản phẩm, form chỉ cho đổi ngày và nhập lý do qua luồng `previewInvoiceAdjustment` / `applyInvoiceAdjustment`; không gộp ngày với đính chính dịch vụ/KTV thực sự. Hóa đơn còn đủ điều kiện sửa nội dung/giá dùng luồng CORRECT hiện có. `correctInvoiceDate` chỉ còn là action backend legacy, không phải API mà dialog Sửa hóa đơn hiện tại gọi. Giữ nguyên phân quyền, kiểm sổ, transaction, idempotency và audit của các luồng tương ứng.


### Điều chỉnh ngày thu khi nhập hóa đơn muộn (2026-10-26)

CONFIRMED trước đây: `correctInvoiceDate.adjustPaymentDates: true` là ý định tường minh, độc lập để chuyển ngày giao dịch của các khoản thu trực tiếp CASH/BANK_TRANSFER còn hiệu lực khi người dùng xác nhận chúng thực tế được thu vào ngày đó. Không được suy ra từ `issuedOn` hoặc tự gửi trong dialog Sửa hóa đơn hiện tại; dialog không hiển thị/gửi cờ. Không chuyển ngày tiền cọc/thẻ; giữ số tiền, công nợ, thời gian ghi nhận Payment.createdAt/CashEntry.createdAt, buổi dùng, chữ ký và hoa hồng.

Ngày thu cũ và mới phải có sổ OPEN; ngày hóa đơn cũ/mới không được CLOSED. Backend kiểm tra cùng spa, phiên/quyền, phiên bản hóa đơn, liên kết Payment–CashEntry; chặn khoản đảo/dùng chung và hóa đơn đã hoàn tiền. Ghi tuần tự trong transaction, tăng Day.revision cho các ngày thay đổi, giữ idempotency và Audit.details gồm adjustPaymentDates, receiptChanges (receiptId, paymentId, amount, method, before, after), lý do và ngày hóa đơn trước/sau. Không tạo khoản thu mới; tổng toàn kỳ không đổi, thực thu theo ngày chuyển theo CashEntry.day.


## Một lần mua nhiều gói dùng chung hóa đơn — 26/10/2026

CONFIRMED theo yêu cầu mới nhất: các gói mới trong cùng lần mua của một khách gộp thành một hóa đơn PACKAGE, nhiều dòng giá và nhiều hồ sơ Treatment độc lập; thu tiền/công nợ trên tổng hóa đơn. Thay thế mô tả checkout trước đây mỗi gói có hóa đơn riêng. Không tự gộp chứng từ lịch sử. Phần dịch vụ đã làm/sản phẩm trong giỏ vẫn theo chứng từ vận hành hiện có; yêu cầu này áp dụng các gói mua mới.

PROPOSED kỹ thuật: execute(sellPackage) dùng lại invoice trong phạm vi một checkout, tạo Treatment riêng và snapshot packageItems. Chỉ deduplicate kết quả sau thực thi, không gộp bằng khách/ngày. Chốt tổng/quà tiền rồi xếp notifications; rollback toàn giỏ khi gói/thẻ/audit lỗi. Luồng thu tiền dùng hóa đơn chung, quy tắc 5% hiện hành giữ nguyên.

Vận hành: npm run db:package-invoices dùng .env.live.local, kiểm database cho phép và xác thực OWNER trước khi thay index. Với database mới, db:setup tạo index mới; database test chỉ spacare_test. Không tự seed/reset live.

Bổ sung riêng Hương Lan KL theo xác nhận 26/10/2026: mua 17/06/2025, 3 gói nách + ½ chân + bikini, thời hạn 36 tháng đến 17/06/2028, đã thanh toán. scripts/supplement-huong-lan.ts --check đối chiếu đúng hồ sơ đã nhập, giữ nguyên gói mép và lịch sử khác; --write chỉ thêm các gói thiếu dưới một chứng từ openingBalance total=paid=0, không coi giá gốc là 0, không tạo thu/hoa hồng lịch sử. Chặn gói tồn tại khác ngày/trạng thái hoặc hồ sơ mơ hồ. Xác thực OWNER, đúng spacare_live, Control transaction, idempotency đợt cố định và audit; không chạy lại đợt nhập tóc cũ hay sửa fingerprint đợt đó.


## Ẩn liệu trình đã hủy khỏi vận hành — 26/10/2026

CONFIRMED theo phản hồi người dùng: gói đã hủy do hóa đơn nhập nhầm không còn xuất hiện trong Gói của khách hoặc tab liệu trình của hồ sơ khách. Lọc tại backend trước đếm/phân trang, kể cả khi tìm theo khách hoặc lọc quà tặng. Giữ bản ghi nội bộ và audit để đối chiếu điều chỉnh tài chính; không xóa lịch sử liên quan hoặc khôi phục quyền lợi đã hủy. Công cụ bổ sung Hương Lan KL chỉ kiểm trùng các gói chưa CANCELLED, nên gói nhập nhầm đã hủy không chặn việc thêm quyền lợi lịch sử đúng; không sửa hoặc xóa gói đã hủy. Gói còn ACTIVE/PAUSED/COMPLETED khác ngày vẫn chặn để đối soát. Không migration hay sửa dữ liệu thật.

## Khoanh vùng sổ tài chính mức P0 — 30/10/2026

Payroll tách bốn danh sách ID theo collection; approval đối chiếu tập ID, gắn payrollId tuần tự và kiểm đủ matchedCount trước khi chuyển APPROVED. Commission views/PDF/report union thêm InvoiceLineCommission nhưng vẫn giữ scope spa/staff và lọc cancelledAt.

Luồng xử lý hóa đơn sai giữ transaction Control/idempotency hiện có. Thay vì `Invoice.deleteOne`, backend đảo các ledger được hỗ trợ rồi tombstone Invoice thành CANCELLED và ghi audit before/after đủ bốn commission ledgers trong transaction. Snapshot liên kết từng ledger với spa, invoice, người hưởng và nguồn; amount gốc không bị mất khi ledger bị đặt về 0/cancelledAt. Mọi commission đã gắn hoặc thuộc legacy payroll APPROVED/PAID và thay đổi cấu trúc line commission chưa có adjustment policy đều fail-closed. UI dùng nhãn “Vô hiệu hóa hóa đơn nhập nhầm”, không tuyên bố xóa vĩnh viễn.

## Bộ lọc hóa đơn gọn (2026-11-02)
CONFIRMED user request: the invoice list opens on today (Vietnam time). Search and status/date controls are collapsed behind “Tìm kiếm / Lọc” to keep the mobile screen compact. Searches without an explicit date selection and customer/status deep links span history; explicit date ranges remain respected. “Tất cả” uses a client URL dateScope marker so reloads retain the all-dates selection. Other lists and API defaults remain unchanged.

ĐÃ XÁC NHẬN (02/11/2026): màn chọn dịch vụ đơn lẻ tại Thu ngân ban đầu hiển thị nút nhóm và số lượng dịch vụ, không hiển thị thẻ dịch vụ. Chọn nhóm sẽ hiện dịch vụ; “Các nhóm dịch vụ” quay lại menu nhóm. Dịch vụ chưa phân nhóm nằm tại “Chưa phân nhóm”. Các chế độ Thu ngân khác và nội dung giỏ không đổi.

CONFIRMED (2026-11-02): repeated selections of the same service, purchased treatment or package template appear as one collapsed cart group with ×quantity. Expand the group and an individual occurrence to edit/remove it. PROPOSED implementation: group by record ID within each item type, never by name alone, retaining every original line/cart ID, price, technician and gift detail in the checkout payload. Technician labels in the cashier read “Kĩ thuật viên”. No financial or session aggregation is performed by this display change. Recipient fields are historical only under BR-TRT-OWNER-USE-001.

02/11/2026: Thu ngân ẩn phần giải thích hoa hồng và số tiền xem trước, giữ lựa chọn người tư vấn và cách tính hoa hồng hiện tại. Hạn thanh toán được ghi là tùy chọn, không còn bắt buộc trong form Thu ngân hoặc API bán gói.
Làm rõ mới nhất (02/11/2026): bỏ hẳn ô hạn thanh toán khỏi Thu ngân thay vì chỉ để tùy chọn. Thu ngân không gửi hạn cho giao dịch bán mới. Hạn của hóa đơn hiện có và trường API tùy chọn vẫn được hỗ trợ.

2026-11-02 hotfix: grouped cart passes its item renderer as renderItem, not children. ValidatedForm recursively transforms children and cannot preserve function-valued children. Regression test renders empty, single and repeated selections inside the actual ValidatedForm wrapper, preserving per-occurrence technician fields. Recipient fields are historical only under BR-TRT-OWNER-USE-001.

Tìm khách tại Thu ngân (02/11/2026): ban đầu chỉ hiện một ô tìm kiếm, không tải trước danh sách khách hoặc điều khiển phân trang. Khi nhập, hiện kết quả kèm số điện thoại; chọn kết quả sẽ đưa tên vào ô và thu gọn gợi ý. Chế độ chỉ tìm kiếm tự đọc các trang API tiếp theo để vẫn chọn được các khách trùng tên. Sửa nội dung tìm kiếm sẽ bỏ lựa chọn khách trước đó để tránh lưu hóa đơn cho nhầm người. Các bộ chọn khách khác giữ cách hiển thị hiện tại. Cần kiểm tra trên mobile bằng Selenium trước khi công bố thay đổi này.

### Sổ thu chi: bộ lọc thu gọn (02/11/2026)
Theo yêu cầu: dùng cùng thanh mở rộng Tìm kiếm / Lọc như Hóa đơn, mặc định hôm nay theo giờ Việt Nam. Ô tìm kiếm, người tạo, khoảng ngày, phương thức và Thu / Chi nằm trong phần mở rộng. Tất cả ngày và bộ lọc lưu URL; tìm kiếm hoặc liên kết có bộ lọc vẫn tra cứu lịch sử. Tổng thu, chi, chênh lệch tiếp tục theo toàn bộ bộ lọc trước phân trang. Không đổi quyền hay cách ghi sổ.


### Kiểm chứng đảo khác ngày và sổ CLOSED — 02/11/2026
PROPOSED kỹ thuật, không phải xác nhận chính sách mới: báo cáo và CSV dùng ledger hiện tại theo CashEntry.day, nên khoản gốc đã đảo bị loại cả khi ngày gốc đã CLOSED; bút toán REVERSAL liên kết ở ngày sau cũng bị loại. Ngày chỉ còn các dòng bị loại có thể không xuất hiện trong báo cáo/CSV (không tự thêm hàng 0). Snapshot Day CLOSED (expected, bankNet, counted, difference) giữ nguyên; có thể khác báo cáo tính lại. Xem dữ liệu hoặc export không ghi lại snapshot. Khi OWNER mở lại rồi chốt, preview và backend cùng tính lại theo bộ lọc mới; expectedPreview cũ bị từ chối 409. Không tự mở lại, backfill hoặc tạo khoản cân sổ.
BR-OPEN-005 vẫn PARTIALLY ANSWERED: spa chưa chốt quy trình xử lý sai sót ở ngày đã chốt, lựa chọn mở lại ngày cũ hay điều chỉnh ngày hiện tại, và cách đối soát chênh giữa snapshot với báo cáo tính lại. Test cash-flow-cross-day dùng định danh giả và model doubles để ghi nhận hành vi kỹ thuật hiện có của reversal, readReport, CSV và closeDay/reopenDay; không thay thế kiểm thử MongoDB thực hoặc nghiệm thu chính sách.


## Lương nháp và quản lý ngày nghỉ — 04/11/2026 (ưu tiên mới nhất)
CONFIRMED theo yêu cầu người dùng: chỉ ghi nghỉ, không chấm công hằng ngày hoặc xác nhận đủ công tháng. Lương tháng giữ nguyên khi không nghỉ không lương; nghỉ hưởng lương không tự giảm lương. Giữ lịch sử Workday và snapshot APPROVED/PAID; không migration/backfill hoặc sửa dữ liệu vận hành. Yêu cầu này thay thế phần bắt buộc ghi/xác nhận công trong luồng DAILY trước đây, không xác nhận một công thức giảm lương mới.
OPEN: DAILY trước đây tính theo công thực tế + phép trong hạn mức, không định nghĩa cách giảm lương chỉ từ nghỉ không lương. Chưa chốt mẫu số, ngày lịch/ngày làm, hạn mức và làm tròn của mô hình chỉ ghi nghỉ. Để an toàn, nháp mới/cập nhật giữ nguyên lương cơ bản; có nghỉ không lương phải hiển thị cảnh báo để OWNER đối soát và nhập deductions có lý do nếu cần. Không tự dùng base/26 hay chuyển công thức công thực tế thành công thức nghỉ. Thưởng/phụ cấp thêm tách riêng hoa hồng.
PROPOSED kỹ thuật đang áp dụng: GET payroll chỉ đọc, không âm thầm ghi tài chính qua GET. So sánh snapshot nháp với các ledger hiện tại theo staff/spa/đúng tháng Việt Nam, hiển thị số cũ và mới, yêu cầu Cập nhật nháp cuối kỳ trước duyệt. Không bắt cập nhật sau từng khách. savePayroll thay thế toàn bộ bốn danh sách ID và tổng từng loại trong transaction/idempotency/audit hiện có; không cộng snapshot cũ. Duyệt kiểm tập ID, tiền từng loại và expectedTotal; chặn 409 nếu nguồn đã đổi. APPROVED/PAID không đổi theo phát sinh mới.
Chỉ nghỉ đã duyệt (hoặc legacy đã ghi thiếu status) được thống kê; chặn duyệt lương nếu có nghỉ PENDING trong kỳ. Fingerprint nghỉ/chính sách được đối chiếu trước duyệt, không còn phụ thuộc Workday. Nháp trước phiên bản chỉ ghi nghỉ phải được cập nhật trước khi duyệt nếu digest cũ khác. Dữ liệu đã duyệt/đã chi không tính lại.

## Biểu mẫu Thanh toán nhiều phương thức — 05/11/2026

CONFIRMED: danh sách và chi tiết hóa đơn dùng một nút Thanh toán. Form hiển thị tổng hóa đơn/đã thanh toán/còn phải thanh toán, hai ô tiền mặt/chuyển khoản và tổng thu cập nhật khi gõ; khóa xác nhận khi tổng 0/không hợp lệ/vượt nợ hoặc thiếu xác nhận thực nhận. Mỗi phương thức dương có checkbox thực nhận riêng và phân bổ dòng riêng từ component hiện hành. Thay số tiền yêu cầu xác nhận lại phương thức đó. QR/thông tin tài khoản cấu hình có thể mở trong form; không tự xác minh chuyển khoản. Gửi một splitPayment qua cơ chế khóa bấm/idempotency retry của Workspace, thành công mới đóng và tải lại dữ liệu. Không đổi nghiệp vụ cọc/thẻ/hoàn tiền hoặc điều kiện sửa/hủy/thay thế chứng từ.

## Biểu mẫu thanh toán gọn trên mobile — 05/11/2026

Theo yêu cầu mới nhất, ẩn phân bổ khi một dòng còn nợ hoặc tổng thu trả hết nợ. Client tự chuẩn bị lineAllocations từ số dư từng dòng cho các trường hợp này. Khi nhiều dòng còn nợ và trả một phần, hiển thị mục “Phân bổ theo dịch vụ” đóng sẵn, dùng một hướng dẫn ngắn khi mở; xác nhận thiếu/sai phân bổ tự mở mục và không gửi thanh toán. Xóa hướng dẫn phân bổ dài khỏi form chính, giữ các checkbox thực nhận. Đổi số tiền đóng mục phân bổ và yêu cầu xác nhận lại phương thức đã đổi. Chuyển sang trả hết bỏ dữ liệu nhập tay cũ và tính từ số dư; chuyển về trả một phần dùng lại kiểm tra phân bổ bắt buộc.

## Giao diện thanh toán chỉ theo hóa đơn — 05/11/2026 (ưu tiên mới nhất)

Theo yêu cầu mới nhất, xóa hoàn toàn mục Phân bổ theo dịch vụ, các khung/ô/hướng dẫn/trạng thái liên quan và helper phân bổ tự động; không còn nhánh giao diện theo số dịch vụ hoặc số dòng nợ. Form gồm hai ô tiền mặt/chuyển khoản, tổng hóa đơn/đã thanh toán/còn nợ/tổng thu, xác nhận thực nhận từng nguồn và thông tin QR có thể mở. Nội dung tham chiếu SPACARE + mã hóa đơn được gửi tự động, không thêm ô nhập ghi chú. Một dịch vụ/nhiều dịch vụ, trả một phần/trả hết dùng cùng payload chỉ có khoản thu theo phương thức.

Đã rà soát và bỏ phân bổ theo dòng ở InvoicePayment, FormModal payment/allocate, CashCards debit/thu thêm, backend payment/splitPayment/allocate/redeemCashCard và inline cashCard. Model giữ field lịch sử; chỉ nhánh đảo giao dịch lịch sử còn đọc/apply phân bổ cũ. Các báo cáo và chi tiết hóa đơn tiếp tục dùng tổng hóa đơn/Invoice.paid và Payment/CashEntry thực tế. Không thay giao diện/quy tắc phân công kỹ thuật viên theo dịch vụ; đó là dữ liệu thực hiện, tách biệt khoản thu.

## Thu ngân nhóm khách có dịch vụ lặp — 05/11/2026

Giữ giỏ hiện có: mỗi lần chọn dịch vụ tạo occurrence với lineId phía client; nhóm ×số lượt chỉ thu gọn hiển thị, mở để gán kỹ thuật viên/giá hoặc Bỏ dịch vụ của đúng lượt. remove/update theo lineId, không theo serviceId. cashierActions gửi toàn bộ occurrence theo thứ tự, không gộp dòng trùng. Backend bỏ kiểm trùng ở schema serviceInvoice.items và addServices, tiếp tục cấp ID dòng và ghi hoa hồng tuần tự. Không sửa UI/luồng thanh toán hóa đơn hoặc gộp kỹ thuật viên giữa các lượt.


## Chọn KTV cho các lượt thực hiện — 05/11/2026

Giỏ thu ngân là luồng ghi dịch vụ thực hiện ngay: kiểm KTV từng dòng dịch vụ/lượt dùng gói trước gửi; lỗi nêu số dòng và tên, giữ toàn bộ giỏ để sửa. Các lượt trùng vẫn có lựa chọn riêng. Form hóa đơn khi chọn dùng gói đã mua hiển thị KTV bắt buộc ngay dưới từng gói và gửi performerId cùng lượt; đổi KTV bỏ chữ ký đã vẽ. Ghi buổi trực tiếp yêu cầu chọn KTV, nhân viên thường chỉ được chọn bản thân, không tự lấy người đăng nhập. Bán gói mới, sản phẩm hoặc lập hóa đơn trước làm không thêm yêu cầu KTV; người tư vấn bán gói giữ yêu cầu riêng như cũ. Không đổi form hoặc phân bổ tiền thanh toán.


## Sửa quyền lợi gói trong hồ sơ khách — 06/11/2026

CONFIRMED: Hồ sơ khách → Liệu trình → Sửa gói trên từng Treatment chỉ OWNER; nhập → Xem trước thay đổi → bảng cũ/mới + lý do bắt buộc → Xác nhận lưu gói. Lưu xong tải lại tab/lịch sử; lỗi giữ form. Người được xem gói thấy lịch sử điều chỉnh với người/thời điểm/lý do/nội dung. Không mở form sửa hóa đơn.

PROPOSED kỹ thuật: TreatmentEdit client component dùng capability, danh mục dịch vụ và số TreatmentUse thật từ API history/workspace; backend tính preview cùng treatmentEditRights và từ chối lưu nếu expectedUseCount đã đổi kể từ lúc xem trước. Không hiện con số quyền lợi khi chưa tải được lịch sử cần thiết. Khóa idempotency theo payload để retry; khóa nút khi gửi. expectedUpdatedAt chống ghi đè khi có sử dụng/chỉnh sửa đồng thời; khi xung đột cần tải lại hồ sơ và đối chiếu lại. Transaction tuần tự lưu Treatment/audit/idempotency; giữ bản ghi tài chính/buổi/chữ ký/hoa hồng gốc. Mô hình một dịch vụ mỗi gói, giữ loại hiện có, TIME nhập ngày cuối tường minh. Không suy ra chính sách định giá BR-OPEN-008.


Bổ sung 06/11/2026 (CONFIRMED theo yêu cầu người dùng): trang Gói của khách thêm mục Sửa gói trong menu Thao tác từng dòng, chỉ OWNER. Giữ điểm vào trong hồ sơ khách; cả hai dùng chung TreatmentEdit và action updateCustomerTreatment, cùng đối chiếu/lý do/audit trước sau. Sau lưu tải lại danh sách; không thêm điều kiện chặn gói đã dùng/đã thu đủ hoặc thay đổi quy tắc tài chính. PROPOSED kỹ thuật: điểm vào danh sách mở dialog ngoài menu để menu đóng không làm mất form. Không đổi schema/API/quyền backend.
