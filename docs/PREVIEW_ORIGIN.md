# Sửa Origin đăng nhập Vercel Preview

## Phân biệt DOMAIN_REJECTED và lỗi Origin — 01/12/2026

`src/lib/http.ts:failure` gán mã log `DOMAIN_REJECTED` cho mọi `DomainError`; `src/lib/rules.ts:ensure` ném loại lỗi này khi điều kiện sai. “Domain” ở đây là lớp lỗi ứng dụng/nghiệp vụ, không phải kiểm tra tên miền Internet, miền email hoặc tenant. Mã này không đủ để xác định nguyên nhân; phải đọc cùng status và action/stage.

Trong `POST /api/auth/login`, Origin sai gây 403 ở `loginValidation`, trước DB. Log 401 với `action=loginPassword` chỉ đến `ensure(user && valid, ..., 401)`: query không tìm được user `active=true` theo email/điện thoại chuẩn hóa, hoặc password không khớp hash được đọc (user thiếu dùng dummy hash). Không thể phân biệt user thiếu, inactive và sai mật khẩu chỉ từ phản hồi/log này; giữ thông báo chung để không lộ sự tồn tại tài khoản. Email chỉ kiểm cú pháp/chuẩn hóa, không có allowlist miền email; tenant được kiểm ở `loginSession` sau xác thực credential.

Theo bằng chứng runtime người dùng cung cấp: request đã qua Origin và kết nối database `spacare_preview`, node `ac-gza5qso-shard-00-01.vufhaa2.mongodb.net`; reset ở `spacare_test` không thay credential trong database đó. Host/Referer Preview không tự cấp quyền Origin; guard vẫn chỉ so header Origin với allowlist từ server. Không cần sửa/giảm kiểm tra domain Preview cho log 401 ở loginPassword. Fix Origin ở `7df376f`; `1eec90c` bổ sung diagnostic database và đã chứa fix đó trong lịch sử.

Bước vận hành tiếp theo, chỉ sau khi có yêu cầu riêng cho phép: xác minh node thuộc cluster staging và đúng database `spacare_preview`, rồi kiểm tra chỉ đọc tài khoản `owner.preview@example.com` có tồn tại/active và thuộc spa hợp lệ. Đăng nhập bằng credential tương ứng ở database đó; nếu thiếu/sai credential, dùng quy trình tạo/reset riêng đã khóa đúng host/database/email, không dùng script khóa `spacare_test`. Chưa có kiểm tra DB thật trong lượt điều tra local này, nên không khẳng định tài khoản cụ thể đang thiếu, inactive hay nhập sai password. Không reset hoặc tạo tài khoản để thử suy đoán.

Kiểm thử model doubles tại `tests/staff-login-fixture.ts` tái hiện login Preview hợp lệ thành công, sai password/user thiếu/inactive cùng 401/loginPassword/DOMAIN_REJECTED, nguồn ngoài cùng Host/Referer Preview bị chặn 403/loginValidation trước DB; Production từ chối origin Preview nhưng vẫn chấp nhận APP_ORIGIN. Không sửa handler/guard hoặc cấu hình triển khai.

## Log tạm xác minh database thực tế — 01/12/2026

`src/lib/db.ts` chỉ khi `VERCEL_ENV=preview`, sau khi `mongoose.connect` thành công, ghi một dòng JSON chỉ có `hostname` từ `connection.host` và `database` từ `connection.db.databaseName`. Không đọc file env local để chẩn đoán, không parse/log URI, credentials hoặc request. Production/local và kết nối lỗi không sinh dòng này. Các request dùng chung lần kết nối đang chờ chỉ sinh một dòng; tái sử dụng kết nối đã mở không log lại. Lỗi log sink không làm hỏng kết nối.

Sau khi thay đổi này được phát hành lên Preview trong một bước được cho phép riêng, vào Vercel project `spacare` → deployment Preview đúng nhánh `feature/platform-spa-admin` → Runtime Logs. Lọc request `/api/auth/login` và mức Info; tìm dòng JSON có đúng hai key `hostname`, `database` sau một lần kết nối mới thành công. Có thể cần request trên instance mới vì kết nối tái sử dụng không ghi lại. Chưa có log runtime của thay đổi khi mới sửa local.

Với Atlas SRV, `connection.host` có thể là hostname node replica set thực tế, khác SRV hostname `spacare-staging.vufhaa2.mongodb.net`. Không kết luận nhầm môi trường chỉ dựa vào khác biệt này; đối chiếu node với cluster staging và yêu cầu database `spacare_preview` trước bất kỳ reset nào. Chưa xác minh đích thì dừng. Xóa khối diagnostic sau khi xác minh xong. Bản sửa này không thêm endpoint, đổi env, kết nối database thủ công hoặc reset dữ liệu.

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
