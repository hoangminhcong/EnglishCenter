-- Learning material metadata and the shared article catalog.
ALTER TABLE learning_materials
  ADD COLUMN public_category VARCHAR(32) NOT NULL DEFAULT 'internal-only'
    CHECK (public_category IN ('internal-only','listening-reading','exam-review')),
  ADD COLUMN target_ref_label TEXT NOT NULL DEFAULT '',
  ADD COLUMN media_metadata JSONB,
  ADD COLUMN published_at TIMESTAMPTZ;
ALTER TABLE learning_materials DROP CONSTRAINT learning_materials_status_check,
  ADD CONSTRAINT learning_materials_status_check CHECK (status IN ('DRAFT','PUBLISHED','HIDDEN','ARCHIVED'));

-- Older rows have only a file URL and format. The editor assigns a website category explicitly.
CREATE VIEW learning_material_records AS
SELECT m.id,m.created_by_user_id AS owner_id,e.department_id,e.branch_id AS author_branch_id,
  coalesce(c.branch_id,e.branch_id) AS branch_id,m.updated_at,
  jsonb_build_object('id',m.id,'code',m.code,'slug',m.slug,'title',m.title,'description',m.description,
    'publicCategory',m.public_category,'format',CASE WHEN m.file_type IN ('AUDIO','IMAGE','VIDEO')
      THEN initcap(m.file_type) ELSE m.file_type END,
    'accessScope',CASE WHEN m.access_scope='PUBLIC' THEN 'public_web' ELSE lower(m.access_scope) END,
    'targetRefLabel',m.target_ref_label,'status',lower(m.status),'updatedAt',m.updated_at,
    'media',CASE WHEN m.media_metadata IS NOT NULL THEN m.media_metadata || jsonb_build_object('url',m.file_url)
      WHEN m.file_url<>'' THEN jsonb_build_object('id',m.id,'fileName',m.title,'kind',CASE m.file_type
        WHEN 'IMAGE' THEN 'image' WHEN 'AUDIO' THEN 'audio' ELSE 'document' END,
        'mimeType','application/octet-stream','url',m.file_url,'status',CASE WHEN m.file_url ~* '^(https?://|/[^/])'
        AND m.file_url !~ '[[:space:][:cntrl:]]' AND strpos(m.file_url,chr(92))=0 THEN 'ready' ELSE 'failed' END) END)
  || jsonb_strip_nulls(jsonb_build_object('courseId',CASE WHEN m.access_scope='BY_COURSE' THEN m.course_id END,
    'classId',CASE WHEN m.access_scope='BY_CLASS' THEN m.class_id END)) AS data
FROM learning_materials m LEFT JOIN employee_profiles e ON e.user_id=m.created_by_user_id
LEFT JOIN classes c ON c.id=m.class_id AND m.access_scope='BY_CLASS'
WHERE m.is_active AND m.deleted_at IS NULL AND m.file_type NOT IN ('ZIP','ARTICLE') AND m.access_scope<>'BY_GROUP';

CREATE VIEW catalog_public_articles AS
SELECT data FROM cms_public_articles
UNION ALL
SELECT jsonb_build_object('id',m.id,'slug',m.slug,'title',m.title,
  'thumbnail',coalesce(m.thumbnail_url,CASE WHEN m.file_type='IMAGE' THEN m.file_url ELSE '' END),
  'shortDescription',m.description,'contentBlocks',jsonb_build_array(jsonb_build_object(
    'id','description','type','paragraph','text',m.description)),
  'category',m.public_category,'author','English Center','status','published','featured',false,
  'publishedDate',(coalesce(m.published_at,m.created_at) AT TIME ZONE 'Asia/Ho_Chi_Minh')::date,
  'attachments',jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('id',r.data#>>'{media,id}',
    'name',r.data#>>'{media,fileName}','url',m.file_url,'fileType',r.data->>'format','fileSize',m.file_size_label))),
  'createdAt',m.created_at,'updatedAt',m.updated_at)
FROM learning_materials m JOIN learning_material_records r ON r.id=m.id
WHERE m.status='PUBLISHED' AND m.access_scope='PUBLIC' AND m.public_category IN ('listening-reading','exam-review')
  AND r.data#>>'{media,status}'='ready' AND m.file_url ~* '^(https?://[^/[:space:]]+|/[^/])'
  AND m.file_url !~ '[[:space:][:cntrl:]]' AND strpos(m.file_url,chr(92))=0;

-- The public detail URL has one slug across sources, including news scheduled to appear later.
CREATE VIEW catalog_reserved_slugs AS
SELECT 'news_posts' AS source,id,slug FROM news_posts WHERE is_active AND deleted_at IS NULL
  AND status IN ('PUBLISHED','SCHEDULED') AND category IN ('listening-reading','exam-review')
UNION ALL
SELECT 'student_achievements',id,CASE WHEN anonymize_name THEN 'hoc-vien-'||id ELSE slug END FROM student_achievements
WHERE is_active AND deleted_at IS NULL AND status='PUBLISHED' AND public_consent_granted AND consent_revoked_at IS NULL
UNION ALL
SELECT 'learning_materials',id,slug FROM learning_materials WHERE is_active AND deleted_at IS NULL AND status='PUBLISHED'
  AND access_scope='PUBLIC' AND public_category IN ('listening-reading','exam-review');

CREATE FUNCTION check_catalog_article_slug() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE article_slug TEXT;
BEGIN
  SELECT slug INTO article_slug FROM catalog_reserved_slugs WHERE source=TG_TABLE_NAME AND id=NEW.id;
  IF article_slug IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(article_slug,13));
    IF EXISTS (SELECT 1 FROM catalog_reserved_slugs WHERE slug=article_slug AND (source<>TG_TABLE_NAME OR id<>NEW.id)) THEN
      RAISE EXCEPTION 'Public article slug already in use' USING ERRCODE='23505';
    END IF;
  END IF;
  RETURN NULL;
END;
$$;

CREATE TRIGGER trg_material_article_slug AFTER INSERT OR UPDATE ON learning_materials
FOR EACH ROW EXECUTE FUNCTION check_catalog_article_slug();
CREATE TRIGGER trg_news_article_slug AFTER INSERT OR UPDATE OF slug,status,category,is_active,deleted_at ON news_posts
FOR EACH ROW EXECUTE FUNCTION check_catalog_article_slug();
CREATE TRIGGER trg_achievement_article_slug AFTER INSERT OR UPDATE OF slug,status,anonymize_name,public_consent_granted,consent_revoked_at,is_active,deleted_at ON student_achievements
FOR EACH ROW EXECUTE FUNCTION check_catalog_article_slug();
