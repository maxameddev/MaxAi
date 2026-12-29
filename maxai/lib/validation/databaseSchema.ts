import { z } from "zod";

export const fields = {
  movies: ["title", "year", "genre", "rating", "director", "description"],
  users: ["name", "age", "favoriteGenre"],
  reviews: ["movieTitle", "userName", "rating", "comment", "date"],
} as const;

const field = z.enum([...fields.movies, ...fields.users, ...fields.reviews]);
const numeric = z.enum(["rating", "year", "age"]);
const filter = z.strictObject({
  field,
  operator: z.enum(["eq", "contains", "gt", "gte", "lt", "lte"]),
  value: z.union([z.string().trim().min(1).max(100).regex(/^[^\0]+$/), z.number().finite()]),
});

export const databaseSchema = z.strictObject({
  collection: z.enum(["movies", "users", "reviews"]),
  operation: z.enum(["find", "count", "average", "min", "max", "sum"]).default("find"),
  filters: z.array(filter).max(8).default([]),
  groupBy: field.optional(),
  metric: numeric.optional(),
  sortBy: z.union([field, z.literal("value")]).optional(),
  direction: z.enum(["asc", "desc"]).default("asc"),
  page: z.int().min(1).max(1000).default(1),
  pageSize: z.int().min(1).max(20).default(20),
}).refine(query => {
  const allowed: readonly string[] = fields[query.collection];
  const { operation, groupBy, sortBy, metric } = query;
  if (groupBy && (!allowed.includes(groupBy) || operation === "find")) return false;
  if (operation === "find" || operation === "count") {
    if (metric) return false;
  } else if (!metric || !allowed.includes(metric)) return false;

  if (sortBy && (operation === "find" ? !allowed.includes(sortBy)
    : sortBy !== "value" && sortBy !== groupBy)) return false;

  return query.filters.every(({ field, operator, value }) => {
    if (!allowed.includes(field)) return false;
    if (numeric.safeParse(field).success) return typeof value === "number" && operator !== "contains";
    if (typeof value !== "string") return false;
    if (field === "date") return operator !== "contains" && z.iso.date().safeParse(value).success;
    return operator === "contains" || operator === "eq";
  });
}, "Use fields and operators supported by the selected collection and operation.");

export type DatabaseQuery = z.infer<typeof databaseSchema>;

