# Audit candidate Preview — 29/11/2026

Chỉ nhánh `feature/invoice-replacement`; không commit/push/deploy trong lượt audit. Bản sửa trong working tree chưa thuộc deployment nào. Không suy SHA deployment từ trạng thái build hoặc tab Preview.

## Git và phạm vi

Sau `git fetch origin --prune`: HEAD và origin/feature đều `72aa5fd16bfc71e2b5a650819138bf460f575df0`; origin/main `c46d8192ea7ec4098f0174589f4bcd3f738bf674`. `origin/main...HEAD` có 1 commit riêng main, 7 riêng feature. Không merge main trong audit.

Đã có trên remote feature: trang theo slug, bảo vệ/cache ảnh, hoa hồng sản phẩm 5%, origin Preview và chọn người bán. Chỉ local trước audit: sửa financialRevision khi chuẩn hóa paid sau hoàn; helper chuyển kỳ lương bán hàng; các hồi quy/fixture liên quan. Lượt này kiểm chứng và bổ sung retry, khóa lương một/nhiều người, STAFF UI, guard DB Preview, công cụ index và runbook.

Ngoài phạm vi, giữ nguyên bộ reset Preview: `docs/PREVIEW_OWNER_RESET.md`, `scripts/reset-preview-owner.ts`, `scripts/lib/reset-preview-owner.ts`, `scripts/lib/hidden-password.ts`, `tests/preview-reset*`, script npm `preview:reset-owner` và các đoạn tài liệu reset đã có. Không thực thi reset; không đưa env bí mật vào candidate.

## Sửa lỗi tài chính

- CORRECT tăng financialRevision cả khi total không đổi nhưng paid/adjustmentCredit đổi. Chuỗi hoàn một phần → sửa metadata → thu phần thiếu không trừ hoàn lần hai; retry cùng key không thêm adjustment/payment/hoa hồng. Giữ phân bổ theo giá trị dòng, 5% thực thu, floor VNĐ và chỉ delta.
- Bút toán bán gói một/nhiều người dùng kỳ đầu tiên chưa APPROVED/PAID của đúng người/cùng spa, như sản phẩm. Không đổi quỹ/cách chia/ngày thu; không cập nhật ledger cũ hoặc lương chốt. Ledger đã kẹt trước sửa cần đối soát riêng, không tự hồi tố.
- UI người bán đã có trên HEAD. Hồi quy kiểm OWNER bắt buộc chọn, thu ngân STAFF mặc định mình/chọn người khác, STAFF thường chỉ thấy mình. Backend giữ quyền bán OWNER/cashier; STAFF thường không tự có quyền bán dù component có thể dựng trong fixture. Người hưởng phải active OWNER/STAFF cùng spa; người thao tác/audit/kho vẫn riêng.

## Tách môi trường — việc cần xác minh trước candidate triển khai

Guard PROPOSED chỉ khi VERCEL_ENV=preview: Atlas SRV đúng host staging `spacare-staging.vufhaa2.mongodb.net`, database `spacare_test`; sai trả DB_CONFIG_INVALID trước driver. Production/local không đổi. Không đưa URI hoặc credentials vào báo cáo.

Người vận hành cần kiểm tra trên Vercel/Atlas (repo không chứng minh được):

1. Production Branch vẫn main; nhánh feature thuộc Preview. Scope MONGODB_URI Preview/branch override trỏ staging riêng; Production giữ nguyên giá trị. Xác minh VERCEL_ENV do nền tảng cấp là preview.
2. Credentials Preview chỉ có quyền database staging/test; không có quyền vào cluster/database Production. Không dùng dữ liệu khách thật trong Preview. Kiểm tra cả scope biến dùng chung và override nhánh, không chỉ giá trị ở một deployment cũ.
3. Kiểm tra APP_ORIGIN/VERCEL_URL/VERCEL_BRANCH_URL đúng deployment, không wildcard. Không đổi env Production để sửa Preview. Không có secret trong NEXT_PUBLIC_ hoặc next.config.env. Không chạy seed/reset/migration khi build/deploy.
4. Khi có candidate đã được phép push, ghi commit SHA từ Git và đối chiếu deployment metadata/source SHA cùng URL cụ thể trên Vercel. Tab Preview đang mở/build xanh không chứng minh đang phục vụ SHA đó. Smoke test đăng nhập, OWNER/thu ngân/STAFF và trường người bán trên đúng URL.

## Index slug và công khai — bước vận hành riêng

`autoIndex=false`; schema có index không chứng minh DB đang có index. Trước bật publicEnabled cần kiểm `spas` có global unique `{slug:1}`, partial `{slug:{$type:'string'}}`, không hidden/sparse/collation khác simple. Index này cho phép nhiều spa chưa có slug, cấm trùng slug kể cả spa đang ẩn.

CLI hẹp, không nạp env file tự động:

```powershell
node --import tsx scripts/public-spa-index.ts
# Chỉ khi đã duyệt đích/thao tác riêng:
node --import tsx scripts/public-spa-index.ts --apply
```

Trước chạy, cấp MONGODB_URI qua kênh kín và SPACARE_APPROVED_URI_SHA256 là hash khớp chính xác URI được duyệt; không in chúng. Check mặc định chỉ đọc, exit 2 nếu thiếu index. Apply còn cần SPACARE_PUBLIC_INDEX_APPLY=APPROVED; chỉ tạo index thiếu. Trùng slug/options xung đột dừng để review; không xóa/đổi dữ liệu hoặc drop index. Audit này không chạy CLI trên staging/Production. Production cần quy trình phê duyệt, backup/restore và cửa sổ thao tác riêng; không dùng db:setup để thay migration hẹp.

Sau index, người vận hành duyệt slug hợp lệ và hai cờ active/publicEnabled cho từng spa. Không tự bật hoặc backfill. Kiểm `/s/{slug}` và các trang dịch vụ/sản phẩm/đặt lịch, ảnh thuộc cùng spa; slug sai, thiếu cờ hoặc spa ngừng phải 404. URL `/services`, `/products`, `/booking`, chi tiết cũ và POST booking không slug tiếp tục 404; cập nhật QR/liên kết/bookmark được phân phối, không tự chuyển sang spa đầu tiên.

Ảnh thành công/lỗi mới gửi Cache-Control private/no-store và CDN/Vercel-CDN no-store. Route ID cũ chỉ nội bộ có phiên active/cùng spa. Kiểm deployment/CDN không ghi đè header; purge cache CDN/optimizer/service worker cũ nếu có. Cache trình duyệt từng nhận immutable trước đây không thể bị thu hồi bằng code/no-store mới: cần đánh giá URL ảnh lịch sử và biện pháp thay URL/asset nếu cần; không tuyên bố đã thu hồi ảnh. Hoàn tất đối soát này trước phát hành công khai.

## Kiểm chứng

Kết quả cuối lượt:

| Kiểm tra | Kết quả |
| --- | --- |
| `npm.cmd test` | 292/292 đạt, không skip; gồm CSV/PDF, quyền và cách ly spa |
| `npm.cmd run typecheck` | Đạt |
| `npm.cmd run build` | Đạt; cảnh báo middleware deprecated đã có, chưa đổi convention ngoài phạm vi |
| `git diff --check` | Đạt |
| `node --import tsx scripts/run-cash-flow-integration.mjs` | 79/79 đạt, không skip, runner exit 0 |
| `npm.cmd run test:ui -- --workers=2` | 108/108 đạt desktop/mobile, Chrome cài sẵn |

Log local (outputs bị gitignore): `audit-unit-final2.log`, `audit-typecheck-final.log`, `audit-build-final.log`, `audit-integration-final.log`, `audit-ui-suite.log`. PowerShell chặn npm.ps1 nên dùng npm.cmd, không đổi execution policy. Lượt UI đầu thiếu Chromium mặc định; lượt đạt dùng SPACARE_TEST_CHROME trỏ Chrome cài sẵn, SPACARE_UI_EXTERNAL_SERVER=1 và server fixture riêng `node scripts/test-input-ui.mjs`. Lỗi import extension khi gom manifest index đã sửa; toàn bộ unit chạy lại đạt. Không tính các lượt lỗi ban đầu là đạt.

Test MongoDB chỉ dùng replica set mới ở 127.0.0.1:27018/spacare_test, không đọc env file, từ chối port có sẵn, tạo dbpath tổng hợp mới. Giữ outputs để chẩn đoán; không reset dữ liệu khác. UI dùng fixture in-memory với component/payload thật; không thay nghiệm thu deployment HTTP thật. Chưa xác minh dashboard Vercel/Atlas, index/cờ/cache trên deployment đích; chưa chạy CLI index trên DB vận hành; chưa smoke test candidate được triển khai.

Điều kiện candidate: checks local đạt và hoàn tất xác minh scope/credentials Preview trước triển khai. Chưa xác minh index/cờ công khai/cache thì chưa phát hành công khai; chưa xác minh môi trường và deployment SHA thì chưa nghiệm thu candidate. Không kết luận đủ điều kiện main/Production từ audit này.
