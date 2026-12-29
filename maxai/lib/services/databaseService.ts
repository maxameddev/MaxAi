import type { PipelineStage } from "mongoose";
import { readConnection } from "../db/readOnly";
import Movie from "../../models/Movie";
import User from "../../models/User";
import Review from "../../models/Review";
import { databaseSchema, fields, type DatabaseQuery } from "../validation/databaseSchema";

const models = { movies: Movie, users: User, reviews: Review };
const comparisons = { eq: "$eq", gt: "$gt", gte: "$gte", lt: "$lt", lte: "$lte" };


function condition({ field, operator, value }: DatabaseQuery["filters"][number]) {
  if (typeof value === "string" && field !== "date") {
    const literal = value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return { [field]: { $regex: operator === "eq" ? "^" + literal + "$" : literal, $options: "i" } };
  }
  if (operator === "contains") throw new Error("Invalid comparison");
  if (field === "date") {
    const start = new Date(value);
    const end = new Date(start.getTime() + 86400000);
    if (operator === "eq") return { date: { $gte: start, $lt: end } };
    if (operator === "gt") return { date: { $gte: end } };
    if (operator === "lte") return { date: { $lt: end } };
    return { date: { [comparisons[operator]]: start } };
  }
  return { [field]: { [comparisons[operator]]: value } };
}

function reviewJoins(): (PipelineStage.Lookup | PipelineStage.Set)[] {
  return [
    { $lookup: { from: Movie.collection.name, localField: "movieId", foreignField: "_id",
      pipeline: [{ $project: { _id: 0, title: 1 } }], as: "movie" } },
    { $lookup: { from: User.collection.name, localField: "userId", foreignField: "_id",
      pipeline: [{ $project: { _id: 0, name: 1 } }], as: "reviewer" } },
    { $set: {
      movieTitle: { $first: "$movie.title" },
      userName: { $first: "$reviewer.name" },
    } },
  ];
}

export function buildPipeline(input: unknown) {
  const query = databaseSchema.parse(input);
  const { collection, operation, filters, groupBy, metric, page, pageSize } = query;
  const stages: PipelineStage[] = [];
  const related = (f: string) => f === "movieTitle" || f === "userName";
  const local = filters.filter(f => !related(f.field));
  const joined = filters.filter(f => related(f.field));
  if (local.length) stages.push({ $match: { $and: local.map(condition) } });

  const joinFirst = collection === "reviews" &&
    (joined.length || related(groupBy ?? "") || related(query.sortBy ?? ""));
  if (joinFirst) stages.push(...reviewJoins());
  if (joined.length) stages.push({ $match: { $and: joined.map(condition) } });

  const columns: string[] = [...fields[collection]];
  const sort = query.sortBy ?? "_id";
  if (operation !== "find") {
    const path = "$" + metric;
    const accumulator = {
      count: { $sum: 1 }, average: { $avg: path }, min: { $min: path },
      max: { $max: path }, sum: { $sum: path },
    }[operation];
    stages.push({ $group: { _id: groupBy ? "$" + groupBy : null, value: accumulator } });
    columns.splice(0, columns.length, ...(groupBy ? [groupBy] : []), "value");
    if (groupBy) stages.push({ $set: { [groupBy]: "$_id" } });
  }

  const projection = Object.fromEntries(columns.map(key => [key, key === "date" ?
    { $dateToString: { format: "%Y-%m-%d", date: "$date" } } : 1]));
  const order: Record<string, 1 | -1> = { [sort]: query.direction === "desc" ? -1 : 1 };
  if (sort !== "_id") order._id = 1;
  stages.push({ $sort: order });
  const lateJoin = collection === "reviews" && !joinFirst && operation === "find";
  stages.push({ $facet: {
    total: [{ $count: "count" }],
    records: [
      { $skip: (page - 1) * pageSize }, { $limit: pageSize },
      ...(lateJoin ? reviewJoins() : []),
      { $project: { _id: 0, ...projection } },
    ],
  } });
  return { query, stages, columns };
}

type Row = Record<string, string | number | null>;
type Result = { records: Row[]; total: { count: number }[] };

export async function queryDatabase(input: unknown, signal?: AbortSignal) {
  const { query, stages, columns } = buildPipeline(input);
  const { collection, page, pageSize, operation, groupBy } = query;
  signal?.throwIfAborted();
  const connection = await readConnection();
  signal?.throwIfAborted();
  const [result] = await connection.collection(models[collection].collection.name)
    .aggregate<Result>(stages, { maxTimeMS: 5000, allowDiskUse: false, signal }).toArray();

  const records = result.records;
  let totalResults = result.total[0]?.count ?? 0;
  if (!groupBy && operation === "count" && !totalResults) {
    totalResults = 1;
    if (page === 1) records.push({ value: 0 });
  }
  const totalPages = Math.ceil(totalResults / pageSize);
  return {
    collection, operation, columns, records, totalResults, page, pageSize, totalPages,
    hasNext: page < totalPages, hasPrevious: page > 1,
  };
}


