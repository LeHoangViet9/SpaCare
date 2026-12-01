# Sửa Origin đăng nhập Vercel Preview

## Nguyên nhân và phạm vi

Nhánh `feature/platform-spa-admin`, HEAD trước sửa `829a024`, chỉ so sánh Origin với `new URL(APP_ORIGIN).origin` tại `checkOrigin`. Login gọi guard trước validation/DB. Với trang `https://spacare-1oy9m6nkh-hviet15.vercel.app/login`, request bị 403 khi APP_ORIGIN thiếu hoặc có origin khác. Host/Referer không được xét. Repo không chứa cấu hình runtime/dashboard của deployment; chưa xác minh giá trị APP_ORIGIN thực tế hoặc SHA đang chạy trên Vercel. Không kết luận giá trị Production từ lỗi 403.

PROPOSED kỹ thuật: helper mới tin đúng hostname từ biến hệ thống deployment/nhánh, chỉ trong Vercel Preview. Production/local vẫn chỉ tin APP_ORIGIN. Không cần đổi mật khẩu, dữ liệu hay Production secrets. Guard dùng chung cũng áp dụng cho các route đang gọi checkOrigin, gồm đăng nhập nền tảng.

## Cấu hình cần đối chiếu ở Preview

Theo [Vercel System Environment Variables](https://vercel.com/docs/environment-variables/system-environment-variables), bật **Enable access to System Environment Variables** để nền tảng cấp biến tại build/runtime. Không tự ghi đè biến hệ thống bằng hostname của deployment cũ.

- `VERCEL=1`, `VERCEL_ENV=preview`.
- Với deployment được báo lỗi: `VERCEL_URL=spacare-1oy9m6nkh-hviet15.vercel.app` (không có `https://` hoặc `/login`). Deployment mới phải nhận hostname mới do Vercel cấp.
- `VERCEL_BRANCH_URL`: đúng hostname branch alias do Vercel cấp; không đoán alias từ tên nhánh. Biến này bổ sung riêng origin alias đó.
- `APP_ORIGIN`: giữ cấu hình Production hiện tại. Sau bản sửa, Preview dùng domain do Vercel cấp không cần đặt APP_ORIGIN theo mỗi deployment. Nếu dùng custom domain Preview hoặc chỉ xử lý bằng cấu hình với code cũ, đặt APP_ORIGIN trong scope Preview/branch tương ứng bằng origin chính xác; với URL báo lỗi là `https://spacare-1oy9m6nkh-hviet15.vercel.app`. Một APP_ORIGIN cố định không bao phủ hostname ngẫu nhiên của các deployment sau.

Không dùng `*.vercel.app`, không dùng `VERCEL_PROJECT_PRODUCTION_URL` thay domain Preview. Thay biến môi trường chỉ áp dụng trên deployment được tạo sau thay đổi; phiên sửa này chỉ làm local, không sửa Vercel hay deploy. Cần người vận hành đối chiếu runtime/system variables và branch/SHA trước lần phát hành được cho phép tiếp theo.

## Kiểm chứng local

`tests/request-origin.test.mjs` kiểm deployment chính xác, branch alias, APP_ORIGIN khác/thiếu/sai, nguồn ngoài, scheme/port, wildcard và Production/local. `tests/auth-db-fixture.ts` gọi handler login thật: payload sai được 400 khi nguồn hợp lệ, 403 khi nguồn sai dù giả Host/forwarded host/Referer; thiếu Origin bị chặn. Đây là kiểm chứng guard trước DB, không phải đăng nhập end-to-end vào deployment hoặc kiểm chứng credentials.
