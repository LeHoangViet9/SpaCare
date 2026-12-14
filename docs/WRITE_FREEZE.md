# Quy trình bảo trì và đóng băng ghi dữ liệu

Nhánh này bổ sung chốt ứng dụng theo nguyên tắc từ chối khi cấu hình không hợp lệ. Chốt này tự nó không chứng minh Atlas không còn tiến trình ghi dữ liệu; trước khi sao lưu Production vẫn cần bằng chứng xác nhận cơ sở dữ liệu và hoạt động ghi đã yên.

## Các chế độ

`SPACARE_WRITE_FREEZE=OFF` cho phép ghi nghiệp vụ một cách tường minh. `SPACARE_WRITE_FREEZE=ON` khóa business writes: các phương thức ghi API trả HTTP 503 cùng `code=WRITE_FREEZE` và `Retry-After: 120`. Trong Production, cấu hình bị thiếu hoặc sai định dạng được xem là `ON`. Trong test/development, hệ thống mặc định cho phép ghi khi biến này không được đặt.

Middleware áp dụng cho các yêu cầu API `POST`, `PUT`, `PATCH` và `DELETE`, ngoại trừ chính xác `POST /api/auth/login`. Đây là ngoại lệ xác thực duy nhất: login vẫn kiểm tra Origin, input, index và throttle, credential, trạng thái user/spa; khi thành công, nó ghi `LoginAttempt`, tăng `Control.revision` trong transaction và tạo `Session` lưu token hash. Các thao tác này là security/coordination writes cần cho đăng nhập; chúng không mở quyền ghi nghiệp vụ và không biến chế độ này thành DB read-only tuyệt đối.

`/api/auth/register`, `/api/auth/logout`, `/api/platform/login`, `/api/operations`, booking, notifications/cron, ghi ảnh sản phẩm, import và các method/path khác vẫn bị khóa theo write-freeze. Các guard ở backend tiếp tục bảo vệ nghiệp vụ nếu request đi qua một tầng khác. Trang bảo trì nằm tại `/maintenance`; khi đang đóng băng, điều hướng vận hành nên đưa người dùng tới trang này.

## Điều kiện trước khi áp dụng index trên Preview

Script áp dụng index Preview yêu cầu `SPACARE_WRITE_FREEZE=ON` trong environment của tiến trình gọi. Giá trị này chỉ là điều kiện phía caller; **không chứng minh** ứng dụng Preview đang phục vụ bằng cấu hình đóng băng, mọi tiến trình đã nhận cấu hình đó, hay cơ sở dữ liệu đã hết thao tác ghi. Không đặt biến này trong shell cục bộ rồi xem đó là bằng chứng Preview đã đóng ghi.

Trước khi chạy script áp dụng index, người vận hành phải hoàn tất và lưu bằng chứng cho checklist sau:

1. Đặt `SPACARE_WRITE_FREEZE=ON` trong mọi runtime Preview đang phục vụ, triển khai cấu hình mới và xác minh đúng deployment đang hoạt động.
2. Qua URL Preview, gửi yêu cầu an toàn tới các tuyến ghi đại diện; xác nhận phản hồi HTTP 503 với `code=WRITE_FREEZE`. Kiểm tra riêng đặt lịch công khai và các endpoint cron.
3. Tạm dừng cron, tác vụ bên ngoài, nhập dữ liệu và script thủ công có thể ghi vào Preview.
4. Chờ hết thời lượng yêu cầu/giao dịch tối đa đã cấu hình. Dùng tài khoản chỉ đọc được phê duyệt và chỉ số vận hành hiện tại để xác nhận không còn giao dịch hoặc thao tác ghi đang chạy; ghi lại thời điểm và bằng chứng xác minh. Việc các tuyến API từ chối yêu cầu không tự chứng minh cơ sở dữ liệu đã yên.
5. Chạy kiểm tra readiness chỉ đọc trên đúng Preview và xác nhận target/topology/index hiện tại trước khi apply. Chỉ tiếp tục khi có phê duyệt vận hành và toàn bộ bằng chứng trên.
6. Nếu thao tác tạo index timeout, chỉ coi đó là timeout chờ phản hồi: chờ thao tác driver settle và dùng trạng thái index được đọc lại trong báo cáo. Nếu báo trạng thái không xác định hoặc yêu cầu reconciliation, không chạy apply lần nữa cho tới khi kiểm tra readiness chỉ đọc và đối soát xong trạng thái thực tế.

## Bật chốt và chờ tiến trình hoàn tất

1. Mở phiếu thay đổi, ghi rõ người phụ trách sao lưu, người phụ trách đóng băng, khung giờ UTC, phiên bản phát hành và người phụ trách hoàn tác.
2. Đặt `SPACARE_WRITE_FREEZE=ON` nhất quán ở mọi môi trường triển khai/runtime Production, sau đó xác minh bản triển khai mới đang sử dụng giá trị đó. Không dựa vào một tiến trình serverless đang chạy sẵn.
3. Tạm dừng cron của Vercel, các tác vụ bên ngoài, nhập dữ liệu và script thủ công. Không chạy script `db:*` trên `spacare_live`.
4. Gửi yêu cầu vô hại tới từng tuyến ghi và xác minh chúng trả HTTP 503/`WRITE_FREEZE`; đồng thời xác minh endpoint đặt lịch công khai và cả hai endpoint cron cũng từ chối ghi.
5. Chờ hết thời lượng yêu cầu/giao dịch tối đa đã cấu hình, rồi dùng tài khoản chỉ đọc được phê duyệt để xác minh trạng thái yên qua chỉ số vận hành/tác vụ hiện tại của Atlas. Xác nhận không còn giao dịch hoặc thao tác ghi đang chạy và ghi lại thời điểm kiểm tra. Chỉ chặn tuyến yêu cầu là chưa đủ bằng chứng.
6. Nếu vẫn còn tiến trình ghi, tiếp tục giữ trạng thái đóng băng và đánh dấu sao lưu **BỊ CHẶN**. Không thu hồi quyền cơ sở dữ liệu của ứng dụng để thay cho việc chờ các tác vụ kết thúc có kiểm soát.

## Sao lưu và mở ghi lại

Sau khi bằng chứng trạng thái yên được chấp nhận, thực hiện quy trình `mongodump` chỉ đọc đã được phê duyệt riêng. Atlas M0 không cung cấp bản dump oplog, vì vậy phải giữ đóng băng ghi trong suốt quá trình dump. Xác minh tính toàn vẹn của tệp lưu trữ và SHA-256 trước khi mở ghi lại.

Đặt `SPACARE_WRITE_FREEZE=OFF` qua một lần triển khai mới, xác minh cấu hình đang được phục vụ, kiểm tra một tuyến ghi thử tổng hợp được phép, rồi chỉ bật lại cron/tác vụ sau khi đã lưu trữ bằng chứng sao lưu. Nếu chưa chắc cấu hình đã được áp dụng, tiếp tục giữ đóng băng.

## Hoàn tác và xử lý sự cố

Nếu bản triển khai chốt gặp lỗi, chỉ chuyển toàn bộ lưu lượng về phiên bản tốt gần nhất sau khi xác nhận chế độ ghi và cơ sở dữ liệu đích của phiên bản đó. Nếu xác minh trạng thái yên, tệp lưu trữ hoặc mã băm thất bại, tiếp tục khóa ghi, giữ log và bằng chứng, không thử lại trên đích chưa được phê duyệt. Hoàn tác ứng dụng không chứng minh cơ sở dữ liệu đã yên; cần kiểm tra vận hành lại.

Tính năng này không cung cấp endpoint quản trị để bật/tắt, vì endpoint như vậy tự nó cũng là một bề mặt điều khiển ghi dữ liệu. Thay đổi môi trường và điều hướng lưu lượng phải theo quy trình triển khai được phê duyệt và có dấu vết kiểm toán.
