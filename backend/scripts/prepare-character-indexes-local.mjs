import mongoose from "mongoose";
import { prepareCharacterAccountIndexes } from "../services/prepareCharacterAccountIndexes.js";

const uri = process.env.CHARACTER_LOCAL_MONGO_URI;
const dbName = process.env.CHARACTER_LOCAL_DB_NAME;
if (!/^mongodb:\/\/(?:localhost|127\.0\.0\.1):\d+\/?(?:\?.*)?$/.test(uri || "") ||
    !/^[a-zA-Z0-9_-]+$/.test(dbName || "") || !/(?:dev|development|test)/i.test(dbName)) {
  throw new Error("Set CHARACTER_LOCAL_MONGO_URI to a loopback MongoDB URI and CHARACTER_LOCAL_DB_NAME to a development/test database name.");
}
try {
  await mongoose.connect(uri, { dbName, autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 5000 });
  console.log("Before:", (await mongoose.connection.db.collection("users").indexes()).map(({ name }) => name));
  await prepareCharacterAccountIndexes();
  console.log("After:", (await mongoose.connection.db.collection("users").indexes()).map(({ name }) => name));
} finally {
  await mongoose.disconnect();
}
