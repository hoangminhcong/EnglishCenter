# HANDOFF.md — Bàn giao & Trí nhớ dự án

## 1. Phiên vừa rồi

- **Yêu cầu** — Hoàn thành 12 API thi TOEIC trực tuyến ở bước 16. Mỗi lượt thuộc một tài khoản hoặc trình duyệt khách và gắn với phiên bản đề, đáp án, bảng quy đổi khi bắt đầu. Máy chủ kiểm tra thời hạn và chấm bài.
- **Công việc đã làm** — Thêm các module `test-online`, `test-catalog`, `test-progress`, `test-grading`, gắn router và cập nhật `docs_api/16-test-online.yaml`. Cổng học viên khôi phục đúng phiên bản, lưu từng câu trả lời và tiếp tục âm thanh từ vị trí đã nghe. Thêm `tests/modules/test-online.test.ts` và `tests/testOnlineAudio.test.mjs` ở client-web, bổ sung kiểm tra đọc đề sau khi xuất bản vào `test-authoring.test.ts`.
- **Thay đổi DB** — Migration `018_test_online.sql` bổ sung mã băm phiên khách, trạng thái thông báo khi kết thúc Listening, nội dung chữa bài và các view đọc đề, lượt thi, kết quả. Khi nâng cấp từ 017, các lượt đã liên kết hồ sơ học viên nhận ID tài khoản và kết quả cũ lấy lại chi tiết từ đáp án theo phiên bản. Đường dẫn âm thanh mẫu được lưu khi xuất bản. Schema vẫn có 69 bảng nghiệp vụ.
- **Kết quả kiểm chứng** — Backend đạt 123/123 kiểm thử trên PostgreSQL 18, client-web 16/16 và staff-web 15/15. Typecheck và build thành công ở cả ba ứng dụng, frontend qua lint. Đã thử nâng cấp từ 017 với bài đã nộp. Vite cảnh báo gói chính client-web 548,49 kB sau thu gọn.
- **Việc cần người dùng làm** — Khi triển khai, cấu hình `DATABASE_URL` và chạy `npm run db:migrate` trong `backend` để áp dụng migration 018 vào cơ sở dữ liệu đích.

## 2. Các điểm đang mở

- Bước 07 đã có API tiếp nhận khách web. Lead mới lưu được với `assigned_sale_id` trống và có thể được giao cho Sales bằng API cập nhật. Quy tắc tự động chia khách theo cơ sở hay phân công thủ công đang chờ người dùng chọn.
- Bước tiếp theo là 17 theo `docs_api/17-portal-reporting.yaml`, gồm tổng quan học viên, dashboard nhân sự và báo cáo theo cơ sở, kỳ.
- Học liệu bước 13 chỉ hiện trên website khi thuộc phạm vi `public_web`, chuyên mục L&R hoặc review đề, trạng thái published và tệp ready. Quyền tải tệp bên ngoài hệ thống do nơi lưu trữ quản lý. Những giá trị cũ `ZIP`, `ARTICLE` và `BY_GROUP` được giữ trong cơ sở dữ liệu và nằm ngoài hợp đồng màn hình quản trị bước 13.
- Thông tin liên hệ ở đầu và chân trang client-web vẫn dùng cấu hình tĩnh.
- Bài còn mở nhận lượt nộp sau hạn với trạng thái `LateSubmitted`. Bước 17 có thể dùng `student_submission_results` theo ID hồ sơ học viên đã xác thực để dựng tổng quan cổng học viên. Điểm Demo tự báo có cờ xác nhận riêng. Bảng điểm giảng viên tính theo các đầu điểm đã có, với trọng số bài tập 15%, quiz và đánh giá thường xuyên 15%, giữa khóa 30%, cuối khóa 40%.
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
