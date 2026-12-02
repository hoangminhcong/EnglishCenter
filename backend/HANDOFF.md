# Bàn giao dự án English Center

## 1. Phiên vừa rồi

- **Yêu cầu** — Dọn mã và tệp thừa trong ứng dụng Client–Admin đang hoạt động.
- **Đã làm** — Bỏ các tệp backend rỗng, cấu hình và phụ thuộc Redis chưa dùng, hàm mời nhân sự cũ, thành phần giao diện không có nơi gọi, 11 tài liệu đã được thay thế và 44 log kiểm thử cũ. Cập nhật mục lục tài liệu để trỏ đến API hiện hành.
- **Dữ liệu** — Giữ nguyên cụm PostgreSQL local và cấu hình khởi động. Bộ kiểm thử kết nối tới database kiểm thử riêng.
- **Kiểm chứng** — Backend đạt 74/74, Client 24/24, Admin 4/4. Typecheck, build và lint frontend đều đạt. API local đọc được 3 khóa học, 3 cơ sở và chi tiết khóa học. Các API quản trị được kiểm tra trả 401 khi thiếu phiên.
- **Sử dụng** — Client ở http://localhost:5173 và Admin ở http://localhost:5174. Có thể mở lại API bằng `npm run dev` trong thư mục backend.

## 2. Các điểm đang mở

Các bước kiểm tra của đợt dọn mã đã hoàn tất.

## 3. Kinh nghiệm kỹ thuật

- `pg` trả về `COUNT(*)`, `SUM()` và `BIGINT` dạng `string` -> luôn ép `Number(...)` tại tầng `repository` (toàn bộ cột tiền tệ `*_vnd` dùng `BIGINT`).
- Với query boolean như `featured`, kiểm tra chuỗi `true` hoặc `false` trước khi chuyển kiểu. `z.coerce.boolean()` biến cả chuỗi `false` thành giá trị true.
- Với NodeNext, dùng đuôi `.ts` cho import nội bộ mới. `rewriteRelativeImportExtensions` giữ đường dẫn `.js` trong bản build.
- `@english-center/api-client` tự động bóc trường `data` trong `ApiEnvelope` (`{ success, data, message }`) -> với `POST /auth/register`, `data` phải chứa `{ success: true, message, user }` để khớp `httpClient.post<AuthActionResponse>()`.
- Nếu `tsx` báo lỗi `uv_os_get_passwd` trong sandbox Windows, chạy kiểm thử với quyền mở HTTP loopback và PostgreSQL test riêng.
- Import runtime PostgreSQL từ `pg`. `@types/pg` chỉ chứa khai báo kiểu nên đường dẫn `@types/pg/index.js` làm ứng dụng lỗi khi khởi động.
- Ép kiểu tham số SQL truyền vào `concat_ws` hoặc so sánh trong `CASE` khi PostgreSQL không thể suy ra cùng một kiểu.
- Khi máy có nhiều checkout chạy Vite, đối chiếu router thực sự được phục vụ tại địa chỉ mở trên trình duyệt. Trên máy này IPv4 và IPv6 phục vụ hai bản khác nhau.
- Xử lý cả Đ và đ khi tìm kiếm không dấu trong PostgreSQL vì kết quả của lower phụ thuộc collation.

- Lưu ảnh khóa học từ tệp bằng dữ liệu ảnh bền vững. URL blob do trình duyệt tạo chỉ có giá trị trong phiên hiện tại.
