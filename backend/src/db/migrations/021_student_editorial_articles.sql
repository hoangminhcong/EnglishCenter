-- Include editorial student stories in the public article catalog.
CREATE OR REPLACE VIEW cms_public_articles AS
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
  'category',n.category,'thumbnailOnly',CASE WHEN n.category='student' THEN true END,'subCategoryTag',n.sub_category_tag,'author',n.author_name,'publishedDate',coalesce(n.published_date,(n.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date),
  'status','published','featured',n.is_featured,'attachments',n.attachments,'createdAt',n.created_at,'updatedAt',n.updated_at))
FROM news_posts n JOIN cms_news p ON p.id=n.id WHERE p.data->>'status'='published' AND n.category IN ('listening-reading','exam-review','student')
AND coalesce(n.published_date,(n.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date)<=(now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date;

CREATE OR REPLACE VIEW catalog_reserved_slugs AS
SELECT 'news_posts' AS source,id,slug FROM news_posts WHERE is_active AND deleted_at IS NULL
  AND status IN ('PUBLISHED','SCHEDULED') AND category IN ('listening-reading','exam-review','student')
UNION ALL
SELECT 'student_achievements',id,CASE WHEN anonymize_name THEN 'hoc-vien-'||id ELSE slug END FROM student_achievements
WHERE is_active AND deleted_at IS NULL AND status='PUBLISHED' AND public_consent_granted AND consent_revoked_at IS NULL
UNION ALL
SELECT 'learning_materials',id,slug FROM learning_materials WHERE is_active AND deleted_at IS NULL AND status='PUBLISHED'
  AND access_scope='PUBLIC' AND public_category IN ('listening-reading','exam-review');
