# Quản trị nền tảng và nhập Excel

Phạm vi CONFIRMED theo yêu cầu người dùng: cùng ứng dụng/domain, phân quyền nền tảng tách tenant; chọn spa, xem trước và xác nhận trước khi nhập. Giữ `/platform/login` và `/login`. Các giới hạn kỹ thuật bên dưới là PROPOSED, không phải chính sách nghiệp vụ mới của spa.

## Giao diện

`/platform`: tổng số spa, đang hoạt động, tạm ngưng và đang hoạt động có bật public; số liệu truy vấn thật. Danh sách tìm tên/slug, lọc trạng thái, 20 spa/trang, ngày tạo và public. Hoạt động gần đây lấy từ PlatformAudit, không suy diễn lịch sử chưa có audit. `/platform/spas/[spaId]` có Tổng quan, Dữ liệu, Hoạt động; giữ luồng tạo spa/OWNER, sửa thông tin, trạng thái và thu hồi phiên đã có. Không thêm quyền đọc chi tiết tài chính tenant.

## Trình tự nhập

1. Mở chi tiết spa → Dữ liệu. Tên spa đích luôn hiện trong khung nhập.
2. Chọn khách hàng/dịch vụ/sản phẩm; tải mẫu trống nếu cần. Chọn `.xlsx`, kiểm tra danh sách sheet và tiêu đề cột. Chưa ghi dữ liệu tenant.
3. Chọn sheet, ghép cột bắt buộc/tùy chọn. Chọn bỏ qua trùng (mặc định) hoặc coi trùng là lỗi. Kiểm tra bản xem trước phân trang, số mới/bỏ qua/lỗi. Mọi dòng lỗi đều chặn toàn bộ lô.
4. Nhập chính xác tên spa đang hiển thị, xem lại số bản ghi rồi xác nhận. Bản xem trước hết hạn sau 30 phút. Thay file/sheet/ghép cột/chính sách thì phải xem trước lại.

Không ghi đè/cập nhật bản ghi hiện có; số cập nhật luôn 0. Không có nút rollback: sau nhập có thể phát sinh tham chiếu mới nên không tự xóa hoặc hoàn tác. Khi nhập nhầm, đối chiếu mã lô và dùng quy trình sửa dữ liệu hợp lệ; không xóa lịch sử tài chính. File thật do spa cung cấp không bị gắn nhãn dữ liệu mẫu. Chỉ fixture kiểm thử dùng dữ liệu tổng hợp.

## Trường được hỗ trợ

| Loại | Bắt buộc | Tùy chọn và mặc định |
|---|---|---|
| Khách hàng | Tên | Điện thoại bỏ trống được; ghi chú tối đa 2.000 ký tự |
| Dịch vụ | Tên, giá nguyên dương | Nhóm rỗng, hoa hồng cố định 0, thời lượng 5–480 phút nếu nhập |
| Sản phẩm | Tên, SKU, dung tích ml, giá | Mô tả, xuất xứ, tồn tối thiểu 0; dùng validation tạo sản phẩm hiện có, SKU chuẩn hóa, đơn vị Sản phẩm, tồn kho ban đầu 0 |

Các cột không ghép bị bỏ, không lưu vào lô. Số phải là số nguyên không có ký hiệu tiền/dấu phân cách/ký pháp khoa học. Điện thoại dùng validation hiện có (0 hoặc +84, chuẩn hóa và kiểm định dạng); đặt cột Excel thành Text để giữ số 0 đầu. Không suy đoán số 0 đã mất. Dịch vụ chỉ là dịch vụ đơn, không nhập gói/quyền lợi/bảo hành của luồng catalog chuyên biệt.

Nhân viên chưa được hỗ trợ: model hiện tại gắn nhân viên với tài khoản có thông tin đăng nhập, chưa có luồng nhập hồ sơ độc lập an toàn. Không nhập mật khẩu, tài khoản, tồn kho đầu kỳ, hóa đơn, thanh toán, payroll hoặc lịch sử tài chính.

Đối chiếu trùng chỉ trong spa đích: khách có điện thoại dùng số chuẩn hóa; khách thiếu số dùng tên chuẩn hóa, bảo thủ bỏ qua tên đã có kể cả bản ghi cũ có số. Dịch vụ dùng nhóm + tên chuẩn hóa; sản phẩm dùng SKU không phân biệt hoa/thường. Đối chiếu cả dòng trước trong file. Đây là quy tắc chống nhập trùng PROPOSED của luồng này, không thêm ràng buộc tên duy nhất cho khách hàng toàn ứng dụng. Không có chế độ cập nhật dựa trên tên.

## An toàn và lưu trữ

Backend kiểm cookie/session PLATFORM_ADMIN và tài khoản hoạt động ở mỗi bước. Spa URL chỉ là tham chiếu: backend truy vấn xác nhận spa; mọi đọc/ghi danh mục giới hạn spaId đó. Khi commit, tenant chỉ lấy từ PlatformImportBatch do server tạo và thuộc admin hiện tại, không nhận spaId trong body. Origin được kiểm trước POST; spa tạm ngưng không nhập được.

File tối đa 5 MB; ZIP giải nén tổng 16 MB, mỗi entry 4 MB, tối đa 200 entry, 10 sheet, 40 cột, 1.000 dòng dữ liệu/sheet, tổng 3.000 dòng không rỗng gồm tiêu đề, 4.000 ký tự/ô. Hàng không rỗng đầu tiên là tiêu đề. Chỉ OOXML `.xlsx` UTF-8, ZIP stored/deflate; từ chối file hỏng/CRC sai, đường dẫn bất thường, mã hóa, công thức ở bất kỳ sheet nào, macro, external relationships, DTD/entity và dữ liệu nhúng không được phép. Không thực thi công thức hoặc gọi mạng. Cần dán giá trị trước khi nhập; file Excel phức tạp có thể bị từ chối. Dùng Node zlib và bộ đọc OOXML có giới hạn, không thêm dependency. Đối chiếu danh mục tối đa 50.000 bản ghi/loại/spa; lớn hơn cần quy trình riêng.

Preview lưu chỉ trường đã ghép/chuẩn hóa trong PlatformImportBatch, ẩn mặc định khỏi query; TTL xóa lô PREVIEWED hết hạn. Lô hoàn tất giữ metadata và ID bản ghi mới; xóa nội dung dòng sau commit. Không lưu file gốc hoặc tên file. Không log nội dung Excel, credentials, token, URI hay lỗi thô.

Commit dùng transaction snapshot/majority, khóa revision admin và Control của spa, đối chiếu lại digest preview. Dữ liệu thay đổi ảnh hưởng phân loại thì 409, phải xem trước lại. Ghi tuần tự bản ghi, trạng thái lô và PlatformAudit trong cùng transaction; lỗi bất kỳ rollback toàn bộ. Gọi lại cùng lô thành công chỉ trả kết quả đã lưu, không thêm bản ghi/audit lần hai. Audit chứa actor, tenant, thời gian, action importData, mã lô, loại và số thêm/cập nhật/bỏ qua/lỗi; không chứa nội dung dòng. Preview bị chặn/lô lỗi không tạo audit thành công.

## Chuẩn bị index

Auto-index vẫn tắt. `scripts/setup-platform-admin.ts` có chế độ chuẩn bị indexes, đã bổ sung PlatformImportBatch vào danh sách. Đọc các guard/dry-run hiện có của script trước khi vận hành; task này không chạy script lên Production. Index bắt buộc: `{targetSpaId:1,createdAt:-1}` và TTL `{expiresAt:1}` expireAfterSeconds 0, partial `{state:'PREVIEWED'}`. API trả 503 thân thiện nếu thiếu index; không tự sửa schema/index trong request. TTL không xóa lịch sử COMMITTED.

## Các file thuộc thay đổi quản trị/nhập Excel

- Giao diện: `src/components/platform-spas.tsx`, `src/components/platform-import.tsx`, `src/app/platform.css`, `src/app/layout.tsx`, `src/app/platform/spas/[spaId]/page.tsx`.
- Backend: `src/lib/platform-spas.ts`, `src/lib/platform-dashboard.ts`, `src/lib/platform-import.ts`, `src/lib/platform-import-fields.ts`, `src/lib/platform-import-rules.ts`, `src/lib/platform-upload.ts`, `src/lib/platform-xlsx.ts`, `src/lib/platform-client.ts`, `src/lib/models.ts`.
- API: `src/app/api/platform/overview/route.ts`, `src/app/api/platform/spas/[spaId]/route.ts`, `src/app/api/platform/spas/[spaId]/imports/route.ts`, `src/app/api/platform/imports/[batchId]/commit/route.ts`.
- Setup/kiểm thử: `.gitignore` (ngoại lệ hẹp cho source API có tên imports), `scripts/setup-platform-admin.ts`, `scripts/test-input-ui.mjs`, `tests/platform-import.test.mjs`, `tests/platform-xlsx-fixture.ts`, `tests/platform-import-fixture.ts`, `tests/platform-import-integration.ts`, `tests/integration.test.ts`, `tests/input-ui-fixture.tsx`, `tests/input-ui.spec.mjs`.
- Tài liệu: `docs/BRD.md`, `docs/BUSINESS_RULES.md`, `docs/DATA_MODEL.md`, `docs/API.md`, `docs/DESIGN.md`, `docs/TESTING.md`, `docs/PLATFORM_DATA_IMPORT.md`.

Các thay đổi nghiệp vụ hóa đơn/hoa hồng/phone/payroll có sẵn trong worktree được giữ lại; không tính các file đó là tính năng mới của luồng nhập này. Kết quả kiểm tra thực tế xem [TESTING.md](TESTING.md).
