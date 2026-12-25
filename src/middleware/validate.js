import { HttpError } from "../utils/helpers.js";

/** Validate a Zod schema and replace req.body/query with the parsed, typed value. */
export function parseWith(schema, data, message = "Invalid request data") {
  const result = schema.safeParse(data);
  if (!result.success) {
    const errors = result.error.issues.map((issue) => ({
      path: issue.path.join("."),
      message: issue.message,
    }));
    throw new HttpError(400, errors[0]?.message || message, errors);
  }
  return result.data;
}

export function validateBody(schema) {
  return (req, res, next) => {
    try {
      req.body = parseWith(schema, req.body);
      next();
    } catch (error) {
      next(error);
    }
  };
}

export function validateQuery(schema) {
  return (req, res, next) => {
    try {
      req.validatedQuery = parseWith(schema, req.query, "Invalid query parameters");
      next();
    } catch (error) {
      next(error);
    }
  };
}
