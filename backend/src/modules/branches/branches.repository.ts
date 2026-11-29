import { pool, type DbClient } from '../../config/db.ts';
import type { BranchInput, PublicBranchQuery } from './branches.schema.ts';

// The CMS addresses a branch by code. Assignments and foreign keys use its UUID.
const publicFields = `
  code AS id, name, short_label AS "shortLabel", city, district, address, phone,
  initcap(study_mode) AS "studyMode", lat::float8 AS lat, lng::float8 AS lng,
  coalesce(map_url, '') AS "mapUrl", image_url AS image,
  is_active AS "isActive", show_on_map AS "showOnMap", show_in_schedule AS "showInSchedule",
  display_order AS "displayOrder"`;
const managedFields = `${publicFields}, coalesce(email, '') AS email, coalesce(working_hours, '') AS "workingHours"`;

type PublicRow = Omit<BranchInput, 'workingHours' | 'email' | 'image' | 'displayOrder'> & {
  image: string | null;
  displayOrder: number;
};
type ManagedRow = PublicRow & Pick<BranchInput, 'email' | 'workingHours'>;

function optionalImage<T extends PublicRow>(row: T) {
  return { ...row, image: row.image ?? undefined };
}

export async function listPublic(scope: PublicBranchQuery['scope'], db: DbClient = pool) {
  const { rows } = await db.query<PublicRow>(
    `SELECT ${publicFields} FROM branches
     WHERE deleted_at IS NULL AND is_active
       AND ($1 <> 'map' OR show_on_map) AND ($1 <> 'schedule' OR show_in_schedule)
     ORDER BY display_order, name, code`, [scope]);
  return rows.map(optionalImage);
}

export async function listManaged(branchIds: string[] | null, db: DbClient = pool) {
  const { rows } = await db.query<ManagedRow>(
    `SELECT ${managedFields} FROM branches
     WHERE deleted_at IS NULL AND ($1::uuid[] IS NULL OR id = ANY($1))
     ORDER BY display_order, name, code`, [branchIds]);
  return rows.map(optionalImage);
}

function values(input: BranchInput) {
  return [
    input.id, input.name, input.shortLabel, input.city, input.district, input.address, input.phone,
    input.email, input.workingHours, input.lat, input.lng, input.mapUrl, input.image || null,
    input.studyMode.toUpperCase(), input.isActive, input.showOnMap, input.showInSchedule, input.displayOrder ?? null,
  ];
}

export async function insert(input: BranchInput, db: DbClient = pool) {
  const { rows } = await db.query<ManagedRow>(
    `INSERT INTO branches (code, name, short_label, city, district, address, phone, email, working_hours,
        lat, lng, map_url, image_url, study_mode, is_active, show_on_map, show_in_schedule, display_order)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,
       coalesce($18, (SELECT coalesce(max(display_order), 0) + 1 FROM branches WHERE deleted_at IS NULL)))
     ON CONFLICT (code) DO NOTHING RETURNING ${managedFields}`, values(input));
  return rows[0] && optionalImage(rows[0]);
}

export async function update(input: BranchInput, branchIds: string[] | null, db: DbClient = pool) {
  const { rows } = await db.query<ManagedRow>(
    `UPDATE branches SET name=$2, short_label=$3, city=$4, district=$5, address=$6, phone=$7,
       email=$8, working_hours=$9, lat=$10, lng=$11, map_url=$12, image_url=$13, study_mode=$14,
       is_active=$15, show_on_map=$16, show_in_schedule=$17, display_order=coalesce($18, display_order)
     WHERE code=$1 AND deleted_at IS NULL AND ($19::uuid[] IS NULL OR id = ANY($19))
     RETURNING ${managedFields}`, [...values(input), branchIds]);
  return rows[0] && optionalImage(rows[0]);
}
