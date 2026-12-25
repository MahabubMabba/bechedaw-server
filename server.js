import "dotenv/config";
import app from "./src/app.js";
import { connectDB } from "./src/config/db.js";

const PORT = Number(process.env.PORT) || 5000;

// Local / long-running server: connect to MongoDB before accepting requests.
// On serverless platforms the exported app is used and databaseMiddleware
// establishes the cached connection per request.
if (process.env.NODE_ENV !== "production" || process.env.VERCEL !== "1") {
  connectDB()
    .then(() => {
      app.listen(PORT, () => {
        console.log(`Bechedaw API listening on http://localhost:${PORT}`);
      });
    })
    .catch((error) => {
      console.error("Failed to start server:", error.message);
      process.exit(1);
    });
}

export default app;
