// config/db.js
import mongoose from "mongoose";

export const managedDatabaseOptions = Object.freeze({ autoCreate: false, autoIndex: false, autoSearchIndex: false });

export const connectDB = async () => {
  try {
    await mongoose.connect(process.env.MONGO_URI, managedDatabaseOptions);
    console.log("✅ MongoDB Atlas bağlandı");
  } catch (err) {
    console.error("❌ MongoDB connection error:", err.code ?? err.name);
    process.exit(1);
  }
};
