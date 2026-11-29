# HANDOFF.md — Bàn giao & Trí nhớ dự án

## 1. Phiên vừa rồi

- **Yêu cầu** — Dựng 17 thao tác của bước 07 trong `docs_api/07-sales.yaml`. Khi nộp hồ sơ, kiểm tra lại lớp, khóa, cơ sở, hạn, sĩ số và trùng lịch. Giáo vụ chuyển sang ghi danh chính thức ở bước 08.
- **Công việc đã làm** — Hai module `src/modules/sales/` và `src/modules/sales-registrations/` xử lý form công khai, CRM, lịch hẹn, dashboard, hồ sơ và xét duyệt. Phiên Sales phạm vi OWN đọc được danh mục lớp dùng chung. Lịch lớp và hồ sơ dùng chung hàm đọc thứ học. Test mới ở `tests/modules/sales.test.ts`.
- **Thay đổi DB** — Migration `009_sales_intake.sql` bổ sung `leads.intake_details`, chỉ mục tra trùng điện thoại/email, sequence cấp mã hồ sơ, hai view đọc CRM và hai hàm SQL. Schema đồng bộ đến 009, vẫn có 67 bảng nghiệp vụ.
- **Kết quả kiểm chứng** — Typecheck và build backend thành công. Toàn bộ 50/50 test đạt trên PostgreSQL 18. Test bao phủ luồng website → tư vấn → nộp hồ sơ, xử lý hai yêu cầu đồng thời, đổi người phụ trách, xét duyệt và giữ nguyên học phí đã chốt.
- **Việc cần người dùng làm** — Chạy `npm run db:migrate` trong `backend` trên DB triển khai và chốt cách phân công khách từ website.

## 2. Các điểm đang mở

- Bước 07 đã có API tiếp nhận khách web. Lead mới lưu được với `assigned_sale_id` trống và có thể được giao cho Sales bằng API cập nhật. Quy tắc tự động chia khách theo cơ sở hay phân công thủ công đang chờ người dùng chọn.
- Bước 08 theo `docs_api/08-academic-enrollment.yaml`. Giáo vụ dùng lại `transition` trong `sales-registrations.service.ts` để xét duyệt. Khi xác nhận xếp lớp, tạo hoặc dùng lại học viên, ghi danh và chuyển hồ sơ Approved sang Converted đúng một lần trong cùng giao dịch. Chi tiết lớp thuộc bước 10.
- Quy tắc lịch đã chốt ở bước 06 vẫn áp dụng khi kiểm tra xung đột. Khóa 24 buổi chỉ có 20 buổi thực tế nếu chỉ 20 buổi nằm trong hạn, kể cả ngày kết thúc.
- Với lớp, HTTP dùng UUID khóa học, mã cơ sở và UUID tài khoản giảng viên. Bảng `classes` giữ UUID cơ sở và hồ sơ nhân sự. Sĩ số tính từ học viên có ghi danh `ACTIVE` hoặc `HOLD`. Khi ghi danh ở bước sau, khóa bản ghi lớp rồi kiểm tra lại trạng thái và sức chứa trong giao dịch.
- Lịch công khai gồm lớp đã công bố ở trạng thái `OPEN`, `UPCOMING` hoặc `FULL` thuộc khóa và cơ sở đang hiển thị. Lịch linh hoạt chỉ sinh buổi khi có thứ và giờ cụ thể. Giáo trình dùng chung toàn trung tâm. Lớp giữ `syllabus_version_id` đã gắn khi mở.
- Sales dùng `GET /staff/config/toeic/lookup` để đọc thang và mốc đang hoạt động. Khi triển khai ghi danh, lưu cam kết tại thời điểm lập hồ sơ theo phạm vi áp dụng của mốc. Khi công bố đề mới, gọi `getActiveConversion(scaleVersionId, db)` trong `toeic-config.service.ts` và lưu ID vào phiên bản đề. Khi chấm bài đủ điều kiện, gọi `convertScores(conversionVersionId, listening, reading, db)`, mỗi kỹ năng truyền `{ correct, total }`. Đề cũ chưa gắn ID vẫn giữ dữ liệu quy đổi gốc trong `score_scale_versions.conversion_table`.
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
