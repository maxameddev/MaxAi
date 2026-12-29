import { afterEach, expect, it, vi } from "vitest";


import mongoose from "mongoose";
import { connectDB } from "../lib/db/connect";

const testUri = process.env.MAXAI_TEST_MONGO_URI;

afterEach(async () => {
  vi.unstubAllEnvs();
  await mongoose.disconnect();
});

it("rejects missing credentials only when a connection is requested", async () => {
  vi.stubEnv("MONGODB_URI", "  ");
  await expect(connectDB()).rejects.toThrow("MONGODB_URI is missing");
  expect(mongoose.connection.readyState).toBe(0);
});

it("sanitizes invalid URI errors and allows another attempt", async () => {
  vi.stubEnv("MONGODB_URI", "invalid-scheme://private-value");
  for (let i = 0; i < 2; i++) {
    await expect(connectDB()).rejects.toThrow(/^MongoDB connection failed\. Check credentials and network access\.$/);
    expect(mongoose.connection.readyState).toBe(0);
  }
});

it.skipIf(!testUri)("shares a live connection and responds to ping", async () => {
  vi.stubEnv("MONGODB_URI", testUri);
  const [first, second] = await Promise.all([connectDB(), connectDB()]);
  expect(first.connection.readyState).toBe(1);
  expect(second.connection.getClient()).toBe(first.connection.getClient());
  expect((await first.connection.db!.admin().ping()).ok).toBe(1);
}, 15000);

