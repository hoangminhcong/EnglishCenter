import type { RequestHandler } from 'express';
import type { ZodType } from 'zod';
import { AppError } from '../errors/app-error.ts';

function validated<T>(schema: ZodType<T>, value: unknown, source: 'body' | 'query'): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    const details = parsed.error.issues.map((issue) => ({
      field: issue.path.map(String).join('.') || source,
      message: issue.message,
    }));
    throw AppError.validation(details[0]?.message ?? 'Dữ liệu đầu vào không hợp lệ.', details);
  }
  return parsed.data;
}

export function validateBody<T>(schema: ZodType<T>): RequestHandler {
  return (req, _res, next) => {
    req.body = validated(schema, req.body, 'body');
    next();
  };
}

export function validateQuery<T>(schema: ZodType<T>): RequestHandler {
  return (req, res, next) => {
    res.locals.query = validated(schema, req.query, 'query');
    next();
  };
}
