# Bộ dữ liệu demo Platform Admin / payroll trên Preview

## Phạm vi và đích được khóa

Đây là công cụ vận hành thủ công, không phải migration và không phải chính sách nghiệp vụ mới. Seed chỉ gọi các action hiện có qua `operate`; không ghi trực tiếp collection tài chính, không tạo index/collection, không thêm endpoint hoặc startup hook. Tạo/suspend spa và OWNER vẫn đi qua luồng Platform Admin hiện có.

Đích theo phê duyệt cụ thể cho bộ dữ liệu này:

- Database: `spacare_preview`.
- Atlas SRV host được script pin: `spacare-staging.vufhaa2.mongodb.net`.
- Bắt buộc `VERCEL_ENV=preview`, `SPACARE_ENV=preview`, `SPACARE_TARGET_DATABASE=spacare_preview`.
- Khi apply, URI phải là `mongodb+srv`, host và database phải khớp chính xác; kết nối thành công còn được kiểm tra database name và host Atlas.

Tài liệu local hiện tại có đề xuất Preview dùng `spacare_test`. Đề xuất đó mâu thuẫn với đích `spacare_preview` được duyệt cho bộ demo này; script **không** tự chuyển database. Trước khi apply, người vận hành phải xác minh trực tiếp deployment Preview và quyền MongoDB chỉ giới hạn database đích. Các biến tự khai báo không chứng minh Vercel deployment hoặc Atlas role thực tế; nếu chưa xác minh được, không đặt chúng để chạy apply.

Script không nạp `.env`/`.env.*`, không in URI/credential/session, và mặc định dry-run offline, không kết nối database. Dry-run cho phép xem danh sách spa ID dự kiến; chỉ `--apply` cùng `--confirm-preview=spacare_preview` mới đi tiếp. Không thêm package script để tránh vô tình kích hoạt.

## Điều kiện chuẩn bị thủ công

Trên Preview, tạo tối thiểu hai spa riêng qua giao diện Platform Admin hiện có:

- Slug theo `preview-demo-...`; spa đang hoạt động và `publicEnabled=false`.
- Mỗi spa có đúng một OWNER đang hoạt động và Control.
- Mỗi spa có ít nhất ba STAFF active, gồm cashier và non-cashier. Seed chọn ba nhân viên ổn định theo `_id`.
- Không dùng spa thật hoặc dữ liệu cá nhân. Seed không tạo tài khoản OWNER/STAFF, không đặt mật khẩu và không lấy dữ liệu từ spa khác.
- Nhân viên được chọn không dùng salary policy `DAILY`; luồng seed không tạo Workday.

Seed từ thư mục `outputs/spa-admin` với các ObjectId của những spa demo đã chuẩn bị:

```powershell
node --import tsx scripts/seed-platform-preview-demo.ts --spa-id <SPA_OBJECT_ID_1> --spa-id <SPA_OBJECT_ID_2>
```

Để apply, thêm `--apply --confirm-preview=spacare_preview` và thiết lập bốn biến đích được liệt kê ở trên trong process hiện tại. Script kiểm tra spa, Control, OWNER, STAFF và các record demo trước khi gọi action. Nếu có bản ghi mang tên demo nhưng không có idempotency record tương ứng, script dừng thay vì nhận nuôi hoặc sửa dữ liệu đó.

## Dữ liệu được tạo

Cho mỗi spa được chỉ định, seed dùng dữ liệu tổng hợp với tiền tố `Preview demo v1`:

- Một khách không có phone; hai dịch vụ hoa hồng cố định và một dịch vụ không hoa hồng dùng cho đối soát.
- Ba hóa đơn dịch vụ cho mỗi STAFF đã chọn, trên các kỳ `2026-09`, `2026-10`, `2026-11`; mỗi hóa đơn có khoản thu qua operation chuẩn. Ngày hóa đơn là `issuedOn`, còn ngày thu là ngày thực nhận hiện tại.
- Ledger hoa hồng dịch vụ phát sinh qua `serviceInvoice`, được đối chiếu với kỳ dựa trên ngày hóa đơn. Mức tiền hoa hồng/lương/bonus/deduction trong seed chỉ là số giả cho test, không phải tỷ lệ hay chính sách đã được spa xác nhận.
- Một leave PENDING, một APPROVED và một REJECTED để xem trạng thái. Khoản leave không tự làm giảm lương.
- Payroll DRAFT tháng 9, APPROVED tháng 10 và PAID tháng 11 cho mỗi STAFF. PAID đi qua action trả lương và phải khớp CashEntry PAYROLL. Một bonus và một deduction có lý do tổng hợp.
- Một hóa đơn điều chỉnh giảm tổng sau khi thu đủ; phần chênh được ghi thành adjustment credit rồi hoàn qua `refundInvoiceAdjustment`, với CashEntry REFUND OUT. Luồng preview/apply và xác nhận được giữ nguyên.

Mọi operation dùng idempotency key ổn định theo phiên bản, spa và bước; dữ liệu, ledger, audit và Idempotency được ghi bởi transaction hiện có. Thứ tự là bán/thu trước, sau đó mới lập/duyệt/trả lương để ledger thuộc đúng kỳ trước khi chốt. Không ghi song song trong transaction.

## Giới hạn nghiệp vụ

- `recordWorkday` hiện bị vô hiệu hóa. Script không ghi Workday, không suy ngày công từ lịch hẹn, và chặn nhân viên có salary policy DAILY. Có thể quan sát kỳ không có dữ liệu công; không thể dùng seed này để chứng minh khấu trừ do thiếu công.
- `monthlyLeaveSalary` hiện giữ nguyên lương cơ bản; dữ liệu leave không xác lập quy tắc khấu trừ. Dòng deduction mẫu là khoản nhập có lý do, không phải tính tự động từ ngày nghỉ.
- Bộ dữ liệu dùng hoa hồng dịch vụ. Không tạo bán sản phẩm/gói, tồn kho, tiền cọc, lịch hẹn hoặc tài khoản khách.
- Hóa đơn/thu/hoàn là giao dịch giả trong database Preview; không chứng minh giao dịch tiền thật đã diễn ra.
- Schema hiện không có `terminatedAt`; tình trạng nhân viên inactive không được seed riêng. Không suy diễn ngày nghỉ việc.

## Ngừng hoạt động và giữ lịch sử

Dry-run:

```powershell
node --import tsx scripts/retire-platform-preview-demo.ts --spa-id <SPA_OBJECT_ID_1> --spa-id <SPA_OBJECT_ID_2>
```

Apply cần cùng guard môi trường/đích, `--apply --confirm-preview=spacare_preview`, và session Platform Admin hợp lệ trong `SPACARE_PLATFORM_SESSION`. Token không được truyền trên command line, log hay tài liệu; script không nạp env file. Chỉ định ID tường minh, script kiểm tra slug reserved, account và lịch hẹn CONFIRMED trước khi ghi.

Retire khóa STAFF, OWNER rồi suspend spa qua operation hiện có. Suspend thu hồi session của spa và chuyển pending notification sang SKIPPED theo logic hiện tại. Script **không xóa** hóa đơn, thu/hoàn, commission, payroll, audit, customer hay lịch sử; không có chế độ purge. Nếu tài khoản/appointment ở trạng thái không nhất quán, script dừng để người vận hành đối chiếu.

## Kiểm thử

`tests/platform-preview-demo.test.mjs` chỉ test helper thuần bằng fixture tổng hợp: manifest/key ổn định, flags/target, điều kiện spa, đối soát invoice/payment/refund và payroll/ledger/payout. Test không kết nối database. Integration database không được chạy cùng thao tác này; nếu cần kiểm tra integration riêng, chỉ dùng database `spacare_test` theo safety runner hiện hành.
