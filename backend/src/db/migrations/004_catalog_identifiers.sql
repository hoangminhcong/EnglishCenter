-- Each catalog has its own sequence. Old links and imported identifiers remain valid.
CREATE FUNCTION assign_catalog_identifiers() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  code_column text := TG_ARGV[0];
  prefix text := TG_ARGV[1];
  title_column text := TG_ARGV[2];
  counter regclass := format('%I.%I', TG_TABLE_SCHEMA, TG_TABLE_NAME || '_number')::regclass;
  fields jsonb := to_jsonb(NEW);
  previous jsonb;
  changes jsonb := '{}';
  allocated text;
  slug_base text;
  candidate text;
  in_use boolean;
BEGIN
  IF TG_OP = 'UPDATE' THEN previous := to_jsonb(OLD); END IF;
  IF code_column <> '' AND nullif(fields->>code_column,'') IS NULL THEN
    allocated := nullif(previous->>code_column,'');
    IF allocated IS NULL THEN
      LOOP
        allocated := prefix || '-' || nextval(counter)::text;
        EXECUTE format('SELECT EXISTS(SELECT FROM %I.%I WHERE %I = $1)', TG_TABLE_SCHEMA, TG_TABLE_NAME, code_column)
          INTO in_use USING allocated;
        EXIT WHEN NOT in_use;
      END LOOP;
    END IF;
    changes := changes || jsonb_build_object(code_column,allocated);
  END IF;
  IF title_column <> '' AND nullif(fields->>'slug','') IS NULL THEN
    candidate := nullif(previous->>'slug','');
    IF candidate IS NULL THEN
      slug_base := trim(both '-' FROM regexp_replace(lower(translate(
        regexp_replace(normalize(fields->>title_column,NFD),'[̀-ͯ]','','g'),'Đđ','dd')),
        '[^a-z0-9]+','-','g'));
      LOOP
        allocated := coalesce(allocated, prefix || '-' || nextval(counter)::text);
        candidate := concat_ws('-', nullif(rtrim(left(slug_base,110),'-'),''), lower(allocated));
        EXECUTE format('SELECT EXISTS(SELECT FROM %I.%I WHERE slug = $1)', TG_TABLE_SCHEMA,TG_TABLE_NAME)
          INTO in_use USING candidate;
        IF NOT in_use AND TG_TABLE_NAME IN ('news_posts','learning_materials','student_achievements') THEN
          SELECT EXISTS (SELECT FROM catalog_reserved_slugs WHERE slug=candidate) INTO in_use;
        END IF;
        EXIT WHEN NOT in_use;
        allocated := NULL;
      END LOOP;
    END IF;
    changes := changes || jsonb_build_object('slug',candidate);
  END IF;
  IF TG_TABLE_NAME = 'test_definitions' AND TG_OP = 'INSERT' AND jsonb_typeof(fields->'authoring_draft') = 'object' THEN
    changes := changes || jsonb_build_object('authoring_draft',(fields->'authoring_draft') || changes);
  END IF;
  NEW := jsonb_populate_record(NEW,changes);
  RETURN NEW;
END;
$$;

CREATE SEQUENCE course_catalogs_number;
CREATE TRIGGER course_catalogs_identifiers BEFORE INSERT OR UPDATE OF code, slug ON course_catalogs
FOR EACH ROW EXECUTE FUNCTION assign_catalog_identifiers('code','KH','name');

CREATE SEQUENCE classes_number;
CREATE TRIGGER classes_identifiers BEFORE INSERT OR UPDATE OF class_code ON classes
FOR EACH ROW EXECUTE FUNCTION assign_catalog_identifiers('class_code','LOP','');

CREATE SEQUENCE tuition_policies_number;
CREATE TRIGGER tuition_policies_identifiers BEFORE INSERT OR UPDATE OF policy_code ON tuition_policies
FOR EACH ROW EXECUTE FUNCTION assign_catalog_identifiers('policy_code','HP','');

CREATE SEQUENCE branches_number;
CREATE TRIGGER branches_identifiers BEFORE INSERT OR UPDATE OF code ON branches
FOR EACH ROW EXECUTE FUNCTION assign_catalog_identifiers('code','cs','');

CREATE SEQUENCE score_scale_versions_number;
CREATE TRIGGER score_scale_versions_identifiers BEFORE INSERT OR UPDATE OF version_code ON score_scale_versions
FOR EACH ROW EXECUTE FUNCTION assign_catalog_identifiers('version_code','TD','');

CREATE SEQUENCE toeic_conversion_versions_number;
CREATE TRIGGER toeic_conversion_versions_identifiers BEFORE INSERT OR UPDATE OF version_code ON toeic_conversion_versions
FOR EACH ROW EXECUTE FUNCTION assign_catalog_identifiers('version_code','QD','');

CREATE SEQUENCE toeic_milestones_number;
CREATE TRIGGER toeic_milestones_identifiers BEFORE INSERT OR UPDATE OF code ON toeic_milestones
FOR EACH ROW EXECUTE FUNCTION assign_catalog_identifiers('code','MOC','');

CREATE SEQUENCE learning_materials_number;
CREATE TRIGGER learning_materials_identifiers BEFORE INSERT OR UPDATE OF code, slug ON learning_materials
FOR EACH ROW EXECUTE FUNCTION assign_catalog_identifiers('code','TL','title');

CREATE SEQUENCE test_definitions_number;
CREATE TRIGGER test_definitions_identifiers BEFORE INSERT OR UPDATE OF code, slug ON test_definitions
FOR EACH ROW EXECUTE FUNCTION assign_catalog_identifiers('code','DE','title');

CREATE SEQUENCE study_zone_exercises_number;
CREATE TRIGGER study_zone_exercises_identifiers BEFORE INSERT OR UPDATE OF code, slug ON study_zone_exercises
FOR EACH ROW EXECUTE FUNCTION assign_catalog_identifiers('code','BT','title');

CREATE SEQUENCE study_zone_topics_number;
CREATE TRIGGER study_zone_topics_identifiers BEFORE INSERT OR UPDATE OF slug ON study_zone_topics
FOR EACH ROW EXECUTE FUNCTION assign_catalog_identifiers('','CD','title');

CREATE SEQUENCE news_posts_number;
CREATE TRIGGER news_posts_identifiers BEFORE INSERT OR UPDATE OF slug ON news_posts
FOR EACH ROW EXECUTE FUNCTION assign_catalog_identifiers('','TIN','title');

CREATE SEQUENCE job_posts_number;
CREATE TRIGGER job_posts_identifiers BEFORE INSERT OR UPDATE OF slug ON job_posts
FOR EACH ROW EXECUTE FUNCTION assign_catalog_identifiers('','TDUNG','title');

CREATE SEQUENCE student_achievements_number;
CREATE TRIGGER student_achievements_identifiers BEFORE INSERT OR UPDATE OF slug ON student_achievements
FOR EACH ROW EXECUTE FUNCTION assign_catalog_identifiers('','VD','display_student_name');
