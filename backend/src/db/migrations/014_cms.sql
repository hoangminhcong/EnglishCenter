ALTER TABLE center_info ADD COLUMN intro TEXT NOT NULL DEFAULT '';
ALTER TABLE job_posts ADD COLUMN quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity > 0),
  ADD COLUMN application_email VARCHAR(255) NOT NULL DEFAULT '';
ALTER TABLE student_achievements ADD COLUMN anonymize_name BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN consent_note TEXT NOT NULL DEFAULT '';

CREATE TABLE achievement_consent_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  achievement_id UUID NOT NULL REFERENCES student_achievements(id) ON DELETE RESTRICT,
  granted BOOLEAN NOT NULL,
  reason_note TEXT NOT NULL,
  changed_by_user_id UUID NOT NULL REFERENCES user_accounts(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_consent_events_achievement ON achievement_consent_events(achievement_id,created_at DESC);

INSERT INTO center_info(name,slogan,intro,hotline,hotline_href,email,address,working_hours,social_links,copyright_text)
VALUES ('English Center','Chỉ cần cố gắng - Học là đỗ',
 'English Center đồng hành cùng học viên trên hành trình chinh phục TOEIC với lộ trình rõ ràng, giáo viên tận tâm và môi trường học tập hiệu quả.',
 '0989 688 990','tel:0989688990','tuvan@englishcenter.edu.vn','Số 141, đường Chiến Thắng, Thanh Liệt, Hà Nội',
 '[{"id":"wh-1","label":"Sáng","time":"08:00 – 12:00","note":"Thứ Hai - Thứ Bảy"},{"id":"wh-2","label":"Chiều","time":"13:30 – 17:30","note":"Thứ Hai - Thứ Bảy"},{"id":"wh-3","label":"Tối","time":"18:00 – 21:45","note":"Thứ Hai - Thứ Bảy"}]',
 '{"facebook":"https://www.facebook.com/share/1KGEuqJYcZ/","zalo":"https://zalo.me/0989688990","messenger":"https://m.me/englishcenter.toeic","instagram":"https://instagram.com/englishcenter.toeic","youtube":"https://youtube.com/@englishcenter.toeic","tiktok":"https://tiktok.com/@englishcenter.toeic"}',
 '© 2026 English Center. Chỉ cần cố gắng - Học là đỗ.') ON CONFLICT(singleton_key) DO NOTHING;

CREATE VIEW cms_news AS
SELECT n.id,e.branch_id,e.department_id,n.created_by_user_id AS owner_id,n.updated_at,
  jsonb_build_object('id',n.id,'slug',n.slug,'title',n.title,'excerpt',n.excerpt,'category',n.category,'thumbnail',n.thumbnail_url,
    'blocks',n.content_blocks,'author',n.author_name,'publishedDate',coalesce(n.published_date::text,
      CASE WHEN n.status='PUBLISHED' THEN (n.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date::text ELSE '' END),'updatedAt',n.updated_at,
    'status',CASE WHEN n.status='SCHEDULED' AND n.published_date<=(now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date
    THEN 'published' ELSE lower(n.status) END) AS data
FROM news_posts n LEFT JOIN employee_profiles e ON e.user_id=n.created_by_user_id WHERE n.is_active AND n.deleted_at IS NULL;

CREATE VIEW cms_jobs AS
SELECT j.id,j.branch_id,e.department_id,j.created_by_user_id AS owner_id,j.updated_at,
  jsonb_build_object('id',j.id,'slug',j.slug,'title',j.title,'position',j.position,'type',CASE j.employment_type
    WHEN 'FULL_TIME' THEN 'Toàn thời gian' WHEN 'PART_TIME' THEN 'Bán thời gian' WHEN 'INTERNSHIP' THEN 'Thực tập' ELSE 'Cộng tác viên' END,
    'quantity',j.quantity,'branchId',coalesce(b.code,''),'branchLabel',j.location_label,'salary',j.salary_label,'deadline',j.deadline,
    'applicationEmail',j.application_email,'image',j.image_url,'excerpt',j.excerpt,'description',j.description,'requirements',j.requirements,
    'benefits',j.benefits,'status',lower(j.status),'updatedAt',j.updated_at) AS data
FROM job_posts j LEFT JOIN employee_profiles e ON e.user_id=j.created_by_user_id LEFT JOIN branches b ON b.id=j.branch_id
WHERE j.is_active AND j.deleted_at IS NULL;

CREATE VIEW cms_achievements AS
SELECT a.id,coalesce(s.branch_id,e.branch_id) AS branch_id,e.department_id,a.created_by_user_id AS owner_id,a.updated_at,
  jsonb_build_object('id',a.id,'slug',a.slug,'studentFullName',a.display_student_name,'anonymizeName',a.anonymize_name,
    'courseId',k.id,'courseName',k.name,'examYear',a.exam_year,'listeningScore',a.listening_score,'readingScore',a.reading_score,
    'totalScore',a.total_score,'certificateImageUrl',coalesce(a.certificate_image_url,''),'shareQuote',a.share_quote,
    'publicConsentGranted',a.public_consent_granted,'consentNote',a.consent_note,'status',lower(a.status),
    'publishedDate',coalesce(a.published_date::text,''),'updatedAt',a.updated_at) AS data
FROM student_achievements a JOIN course_catalogs k ON k.id=a.course_id LEFT JOIN student_profiles s ON s.id=a.student_id
LEFT JOIN employee_profiles e ON e.user_id=a.created_by_user_id WHERE a.is_active AND a.deleted_at IS NULL;

-- Derive both public representations from the same consent gate. Anonymous links and images must not identify the learner.
CREATE VIEW cms_public_achievements AS
SELECT a.id,a.created_at,a.updated_at,jsonb_strip_nulls(jsonb_build_object('id',a.id,
  'slug',CASE WHEN a.anonymize_name THEN 'hoc-vien-'||a.id ELSE a.slug END,'displayStudentName',mask.name,
  'courseId',k.id,'courseName',k.name,'examYear',a.exam_year,'listeningScore',a.listening_score,'readingScore',a.reading_score,
  'totalScore',a.total_score,'certificateImageUrl',CASE WHEN NOT a.anonymize_name THEN nullif(a.certificate_image_url,'') END,
  'shareQuote',CASE WHEN a.anonymize_name THEN regexp_replace(a.share_quote,'***='||a.display_student_name,
    replace(mask.name,chr(92),repeat(chr(92),2)),'gi') ELSE a.share_quote END,
  'publishedDate',coalesce(a.published_date,(a.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date))) AS data
FROM student_achievements a JOIN course_catalogs k ON k.id=a.course_id
CROSS JOIN LATERAL (SELECT CASE WHEN NOT a.anonymize_name THEN a.display_student_name ELSE
  (SELECT string_agg(CASE WHEN i=1 AND cardinality(words)>1 THEN w ELSE upper(left(w,1))||'.' END,' ' ORDER BY i)
   FROM regexp_split_to_array(trim(a.display_student_name),'[[:space:]]+') words,unnest(words) WITH ORDINALITY parts(w,i)) END AS name) mask
WHERE a.is_active AND a.deleted_at IS NULL AND a.status='PUBLISHED' AND a.public_consent_granted AND a.consent_revoked_at IS NULL
  AND coalesce(a.published_date,(a.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date)<=(now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date;

CREATE VIEW cms_public_articles AS
SELECT jsonb_build_object('id',id,'slug',data->>'slug','title',concat(data->>'displayStudentName',' – ',data->>'totalScore',' TOEIC'),
  'thumbnail',coalesce(data->>'certificateImageUrl',''),'shortDescription',data->>'shareQuote',
  'contentBlocks',jsonb_build_array(jsonb_build_object('id','score','type','paragraph','text',
    concat(data->>'courseName',' – Listening ',data->>'listeningScore',', Reading ',data->>'readingScore')),
    jsonb_build_object('id','quote','type','paragraph','text',data->>'shareQuote')),
  'category','student','author','English Center','publishedDate',data->>'publishedDate','status','published',
  'featured',false,'attachments','[]'::jsonb,'createdAt',created_at,'updatedAt',updated_at) AS data
FROM cms_public_achievements
UNION ALL
SELECT jsonb_strip_nulls(jsonb_build_object('id',n.id,'slug',n.slug,'title',n.title,'thumbnail',n.thumbnail_url,'shortDescription',n.excerpt,
  'contentBlocks',coalesce((SELECT jsonb_agg(CASE WHEN block->>'type'='link' THEN
    jsonb_build_object('id',block->>'id','type','paragraph','text',concat(block->>'label',' – ',block->>'href')) ELSE block END ORDER BY ord)
    FROM jsonb_array_elements(n.content_blocks) WITH ORDINALITY AS v(block,ord)),'[]'::jsonb),
  'category',n.category,'subCategoryTag',n.sub_category_tag,'author',n.author_name,'publishedDate',coalesce(n.published_date,(n.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date),
  'status','published','featured',n.is_featured,'attachments',n.attachments,'createdAt',n.created_at,'updatedAt',n.updated_at))
FROM news_posts n JOIN cms_news p ON p.id=n.id WHERE p.data->>'status'='published' AND n.category IN ('listening-reading','exam-review')
AND coalesce(n.published_date,(n.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date)<=(now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date;
