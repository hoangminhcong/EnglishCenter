-- Starter outcomes used by the course catalog. Existing center configurations take precedence.
INSERT INTO toeic_milestones (label, min_score, target_score, skill_category, display_order)
SELECT score::text || '+ TOEIC', score, 990, 'LISTENING_READING', position
FROM (VALUES (350, 1), (450, 2), (700, 3)) AS defaults(score, position)
WHERE NOT EXISTS (SELECT 1 FROM toeic_milestones)
ORDER BY position;
