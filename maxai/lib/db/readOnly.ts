import mongoose, { type Connection } from "mongoose";
import { connectDB } from "./connect";

const shared = globalThis as typeof globalThis & {
  maxaiReader?: Promise<Connection>;
};

// Keep the tool on a dedicated least-privilege account when configured.
// Never fall back to the writer when the selected reader fails.
export async function readConnection() {
  const uri = process.env.MONGODB_READONLY_URI?.trim();
  if (!uri) return (await connectDB()).connection;
  if (!shared.maxaiReader) {
    shared.maxaiReader = mongoose.createConnection(uri, {
      autoCreate: false, autoIndex: false, maxPoolSize: 5, serverSelectionTimeoutMS: 5000,
    }).asPromise().then(connection => {
      connection.once("close", () => { delete shared.maxaiReader; });
      return connection;
    }).catch(() => {
      delete shared.maxaiReader;
      throw new Error("Database reader unavailable.");
    });
  }
  return shared.maxaiReader;
}
