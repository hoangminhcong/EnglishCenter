# HANDOFF.md — Bàn giao & Trí nhớ dự án

## 1. Phiên vừa rồi

- **Yêu cầu** — Tiếp tục backend ở bước 08. Giáo vụ xét duyệt theo luồng Sales, xếp một hồ sơ đúng một lần và chuyển lớp cùng khóa trong giới hạn sĩ số.
- **Công việc đã làm** — Triển khai 10 thao tác trong `docs_api/08-academic-enrollment.yaml` qua các module `academic`, `academic-students` và `enrollments`. Mở rộng service lớp và Sales, dùng chung mã học viên với cổng đăng ký. Test HTTP và PostgreSQL nằm ở `tests/modules/academic-enrollment.test.ts`.
- **Thay đổi DB** — Migration `010_academic_enrollment.sql` bổ sung bộ sinh mã, người tạo và người đổi trạng thái học viên, chỉ mục tra cứu liên hệ, view hồ sơ và liên kết ghi danh trước đó. Schema vẫn có 67 bảng nghiệp vụ.
- **Kết quả kiểm chứng** — Typecheck và build backend thành công. Toàn bộ 61 test đạt trên PostgreSQL 18, gồm tranh chỗ cuối, gửi lặp, hoàn tác khi xếp lớp thất bại, dùng lại tài khoản học viên và giữ khoản phải thu qua nhiều lần chuyển lớp.
- **Việc cần người dùng làm** — Khi đưa bước 08 vào sử dụng, cấu hình `DATABASE_URL` cho đúng môi trường và chạy `npm run db:migrate` từ thư mục `backend`. Phiên này chỉ áp dụng migration trên PostgreSQL thử nghiệm.

## 2. Các điểm đang mở

- Bước 07 đã có API tiếp nhận khách web. Lead mới lưu được với `assigned_sale_id` trống và có thể được giao cho Sales bằng API cập nhật. Quy tắc tự động chia khách theo cơ sở hay phân công thủ công đang chờ người dùng chọn.
- Phần kế tiếp là bước 09 theo `docs_api/09-accounting.yaml`. Dùng học phí đã chốt trên ghi danh để lập khoản phải thu. Sau khi chuyển lớp, khoản phải thu giữ `enrollment_id` gốc và mang lớp, cơ sở hiện tại. Dùng `previous_enrollment_id` để lần theo các lượt chuyển và kiểm tra khoản đã thu. API chi tiết lớp thuộc bước 10, chi tiết học viên thuộc bước 11.
- Khi tạo học viên từ hồ sơ Sales chỉ có điểm tổng, bước 08 giữ nguyên tổng và để điểm thành phần mặc định bằng 0 đến khi có số liệu. Với học viên chờ chưa chọn khóa, hàng chờ tra khóa đang dùng có slug `foundation-toeic`; nếu thiếu khóa này, Giáo vụ cần chọn khóa trên hồ sơ trước khi xác nhận.
- Quy tắc lịch đã chốt ở bước 06 vẫn áp dụng khi kiểm tra xung đột. Khóa 24 buổi chỉ có 20 buổi thực tế nếu chỉ 20 buổi nằm trong hạn, kể cả ngày kết thúc.
- Với lớp, HTTP dùng UUID khóa học, mã cơ sở và UUID tài khoản giảng viên. Bảng `classes` giữ UUID cơ sở và hồ sơ nhân sự. Bước 08 khóa lớp trước khi đếm học viên có ghi danh `ACTIVE` hoặc `HOLD`. Khi chuyển lớp, khóa các lớp theo thứ tự UUID.
- Lịch công khai gồm lớp đã công bố ở trạng thái `OPEN`, `UPCOMING` hoặc `FULL` thuộc khóa và cơ sở đang hiển thị. Lịch linh hoạt chỉ sinh buổi khi có thứ và giờ cụ thể. Giáo trình dùng chung toàn trung tâm. Lớp giữ `syllabus_version_id` đã gắn khi mở.
- Sales dùng `GET /staff/config/toeic/lookup` để đọc thang và mốc đang hoạt động. Khi xếp lớp, Giáo vụ lấy cam kết và học phí tại thời điểm lập hồ sơ. Khi công bố đề mới, gọi `getActiveConversion(scaleVersionId, db)` trong `toeic-config.service.ts` và lưu ID vào phiên bản đề. Khi chấm bài đủ điều kiện, gọi `convertScores(conversionVersionId, listening, reading, db)`, mỗi kỹ năng truyền `{ correct, total }`. Đề cũ chưa gắn ID vẫn giữ dữ liệu quy đổi gốc trong `score_scale_versions.conversion_table`.
- Danh mục khóa/học phí dùng chung toàn trung tâm. API quản trị yêu cầu phạm vi `ALL`. Các màn hình nghiệp vụ dùng `GET /staff/courses/lookup` và `GET /staff/tuition-policies/lookup` theo quyền tương ứng. Học phí tra cứu lọc theo ngày tại Việt Nam. `milestoneId` liên kết bằng UUID tới `toeic_milestones` và có thể để trống khi chưa có mốc.
- Các API tra cứu `GET /staff/users/lookup/sales` và `GET /staff/users/lookup/teachers` trả `id` của tài khoản cùng tên, mã nhân sự và tên cơ sở theo phạm vi. Khi ghi khóa ngoại tới `employee_profiles`, tra lại hồ sơ từ ID tài khoản.
- PostgreSQL và SMTP dùng trong test là dịch vụ cục bộ tạm. Chưa áp dụng migration vào DB vận hành hoặc xác minh thư qua nhà cung cấp của trung tâm.

## 3. Kinh nghiệm & Bẫy kỹ thuật (tích lũy, tối đa 20 dòng)
- `pg` trả về `COUNT(*)`, `SUM()` và `BIGINT` dạng `string` -> luôn ép `Number(...)` tại tầng `repository` (toàn bộ cột tiền tệ `*_vnd` dùng `BIGINT`).
- Với query boolean như `featured`, kiểm tra chuỗi `true` hoặc `false` trước khi chuyển kiểu. `z.coerce.boolean()` biến cả chuỗi `false` thành giá trị true.
- Với NodeNext, dùng đuôi `.ts` cho import nội bộ mới. `rewriteRelativeImportExtensions` giữ đường dẫn `.js` trong bản build.
- Kết nối PostgreSQL tới Supabase từ xa bắt buộc bật `ssl: { rejectUnauthorized: false }` trên `pg.Pool`; chỉ tắt SSL khi hostname là `127.0.0.1` / `localhost`.
- `@english-center/api-client` tự động bóc trường `data` trong `ApiEnvelope` (`{ success, data, message }`) -> với `POST /auth/register`, `data` phải chứa `{ success: true, message, user }` để khớp `httpClient.post<AuthActionResponse>()`.
- Nếu `tsx` báo lỗi `uv_os_get_passwd` trong sandbox Windows, chạy kiểm thử với quyền mở HTTP loopback và PostgreSQL test riêng.
- Import runtime PostgreSQL từ `pg`. `@types/pg` chỉ chứa khai báo kiểu nên đường dẫn `@types/pg/index.js` làm ứng dụng lỗi khi khởi động.
- Khi kiểm tra quyền quản lý tài khoản, dùng phạm vi phân công gốc. Chỉ áp dụng phạm vi đọc danh mục dùng chung lúc dựng phiên.
- Ép kiểu tham số SQL truyền vào `concat_ws` hoặc so sánh trong `CASE` khi PostgreSQL không thể suy ra cùng một kiểu.
