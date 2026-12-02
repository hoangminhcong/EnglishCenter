# English Center

Ứng dụng gồm website Client và cổng Admin, dùng chung API Express và PostgreSQL.

| Cổng | Địa chỉ phát triển | Chức năng |
| --- | --- | --- |
| Client | http://localhost:5173 | Khóa học công khai, lịch khai giảng, tư vấn, tin tức, tài liệu, Study Zone, Test Online và lịch sử làm bài |
| Admin | http://localhost:5174 | Tài khoản học viên (chỉ xem), nội dung website, danh mục khóa và học phí, lịch khai giảng, đăng ký tư vấn, học liệu, đề thi, cấu hình TOEIC và báo cáo |

## Chạy trên máy phát triển

Dùng Node.js 24 và PostgreSQL. Cài các gói bằng `npm ci` lần lượt trong `backend` và `frontent`. Tạo hai database riêng cho ứng dụng (`english_center_local`) và kiểm thử (`english_center_local_test`). Trong thư mục `backend`, đặt `CLIENT_ADMIN_DATABASE_URL`, `TEST_DATABASE_URL` và `ADMIN_BOOTSTRAP_PASSWORD` theo `.env.example`. File `.env.client-admin` dành cho cấu hình riêng của máy.

Khi khởi tạo database lần đầu, bật PostgreSQL rồi chạy `npm run db:migrate` và `npm run db:seed` trong `backend`. Seed tạo tài khoản `admin`, hai cơ sở mẫu và các quyền hệ thống. Admin dùng mật khẩu khởi tạo trong cấu hình máy.

Trong `frontent`, mở hai terminal cho `npm run dev:client` và `npm run dev:staff`. Nếu máy có nhiều bản chạy ở localhost, khởi động từng workspace với `npm run dev --workspace=@english-center/client-web -- --host 127.0.0.1` và `npm run dev --workspace=@english-center/staff-web -- --host 127.0.0.1`.

### Mở lại dự án trên máy local

Chạy từ thư mục gốc dự án:

```powershell
cd backend
npm run dev
```

Trên máy đã cấu hình `LOCAL_POSTGRES_DATA_DIR=.local-data/postgres` trong `backend/.env.client-admin`, cả `npm run dev` và `npm start` (sau build) sẽ kiểm tra kết nối, mở lại cụm PostgreSQL của dự án nếu đang dừng và chờ database sẵn sàng trước khi nhận yêu cầu. Database `english_center_local` dùng cổng `55432` và lưu dữ liệu tại `backend/.local-data/postgres`. Giữ thư mục này khi dọn dự án.

Bộ chạy PostgreSQL 19 trên máy này nằm tại `backend/.local-data/pgsql` (gồm `bin`, `lib`, `share`). Trên máy khác có thể dùng bản PostgreSQL cùng phiên bản chính đã được thêm vào PATH. Nhật ký PostgreSQL nằm tại `backend/.local-data/postgres.log`.

## Tư vấn và lịch khai giảng

Form trên Client ghi lại thông tin khách gửi. Admin mở **Đăng ký tư vấn** để tìm người gửi, lọc nguồn đăng ký và xem chi tiết. Mục **Quản lý tài khoản** hiển thị các tài khoản đã đăng ký của học viên, có thể tìm theo tên, email, điện thoại hoặc mã học viên và lọc theo trạng thái. Mỗi lần gửi là một bản đăng ký riêng.

Trong Admin, mở **Quản lý khóa học** để tạo khóa rồi vào **Tạo lịch khai giảng** để chọn khóa, cơ sở, ngày học, giờ và sức chứa. Đánh dấu **Công bố trên trang Client** để hiển thị lịch đủ điều kiện. PostgreSQL tự cấp mã khi thêm mới và tạo đường dẫn công khai từ tên. Khi đổi tên, liên kết đã chia sẻ vẫn dùng được. Lịch cố định sinh các buổi học theo ngày trong tuần và giới hạn ngày kết thúc. Khách chọn một lịch để gửi yêu cầu tư vấn.

## Kiểm tra

Trong `backend`, chạy `npm run typecheck` và `npm test` với `TEST_DATABASE_URL` trỏ tới database kiểm thử. Trong `frontent`, chạy `npm run typecheck`, `npm test` và `npm run build`.
