# HANDOFF.md — Bàn giao & Trí nhớ dự án

## 1. Phiên vừa rồi

- **Yêu cầu** — Triển khai 10 thao tác của bước 10. Đơn bảo lưu, quay lại, chuyển lớp và học lại chỉ có hiệu lực khi hoàn tất. Giảng viên gửi hoặc rút nguyện vọng và Giáo vụ xét duyệt theo phạm vi của phiên.
- **Công việc đã làm** — Nối các module `academic-requests`, `teaching-requests` và `academic-overview`. Hồ sơ lớp có danh sách ghi danh, lịch sử chuyển lớp và nguyện vọng. Tổng quan Giáo vụ có hàng chờ, sĩ số và hoạt động gần nhất. Luồng hoàn tất dùng lại nghiệp vụ ghi danh và công nợ. Giảng viên và học viên dùng chung phép kiểm tra trùng lịch trong `class-schedules`. Bổ sung `tests/modules/academic-requests.test.ts`.
- **Thay đổi DB** — Migration `012_academic_requests.sql` bổ sung bộ sinh mã đơn và nguyện vọng, trường liên hệ do học viên cung cấp, chỉ mục nguyện vọng theo lớp và hai view đọc dữ liệu theo phạm vi. Schema có 67 bảng nghiệp vụ.
- **Kết quả kiểm chứng** — Typecheck và build backend thành công. Toàn bộ 79/79 test đạt trên PostgreSQL 18. Các ca mới kiểm tra danh tính học viên, phân quyền, hoàn tất đồng thời, ghi danh nguồn đã thay đổi, công nợ sau chuyển lớp, ngăn tự duyệt và tranh chấp lịch dạy.
- **Việc cần người dùng làm** — Khi triển khai, cấu hình `DATABASE_URL` cho đúng môi trường rồi chạy `npm run db:migrate` từ `backend` để áp dụng đến migration 012. Phiên này chạy migration trên PostgreSQL thử nghiệm riêng.

## 2. Các điểm đang mở

- Bước 07 đã có API tiếp nhận khách web. Lead mới lưu được với `assigned_sale_id` trống và có thể được giao cho Sales bằng API cập nhật. Quy tắc tự động chia khách theo cơ sở hay phân công thủ công đang chờ người dùng chọn.
- Phần kế tiếp là bước 11 theo `docs_api/11-teaching.yaml`, gồm lịch dạy, kế hoạch buổi, điểm danh, giao và chấm bài, bảng điểm và hồ sơ học viên. Dùng yêu cầu học vụ, lịch, lịch sử ghi danh và phân công giảng viên của bước 10.
- Đơn quay lại chưa chọn lớp đưa học viên vào hàng chờ và giữ ghi danh bảo lưu để nối học phí khi xếp lớp. Đơn học lại miễn học phí dùng khóa học đã hoàn tất. Thời hạn bảo lưu mặc định là 60 ngày kể từ ngày hiệu lực khi học viên để trống.
- Kế toán dùng ghi danh gốc làm căn cứ thu và lớp hiện tại để quản lý công nợ. Chuyển khoản chờ đối soát giữ chỗ trong hạn mức thu. Hoàn phí hoàn tất làm giảm thực thu ròng, số còn nợ vẫn tính từ số phải thu trừ số đã xác nhận. Tích hợp gọi trực tiếp `POST /staff/accounting/payments` hoặc `/refunds` cần dùng lại cùng `Idempotency-Key` cho cùng lần nộp khi mất phản hồi.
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
