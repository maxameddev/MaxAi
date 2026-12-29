import mongoose from "mongoose";

const cache = globalThis as typeof globalThis & {
  maxaiConnection?: Promise<typeof mongoose>;
};

export async function connectDB(): Promise<typeof mongoose> {
  const uri = process.env.MONGODB_URI?.trim();
  if (!uri) throw new Error("MONGODB_URI is missing. Configure it in .env.local.");

  if (mongoose.connection.readyState === 1) return mongoose;
  if (!cache.maxaiConnection) {
    cache.maxaiConnection = mongoose.connect(uri, {
      serverSelectionTimeoutMS: 8000,
      maxPoolSize: 10,
    }).catch(() => {
      throw new Error("MongoDB connection failed. Check credentials and network access.");
    }).finally(() => {
      delete cache.maxaiConnection;
    });
  }
  return cache.maxaiConnection;
}

export default connectDB;
