CREATE OR REPLACE FUNCTION directory_search_text(value text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT translate(lower(regexp_replace(normalize(value, NFD), '[̀-ͯ]', '', 'g')), 'Đđ', 'dd')
$$;
