import "dotenv/config";
import { openDb } from "./src/db.js";
import { createServer } from "./src/server.js";
import { startBot } from "./src/bot.js";

if (!process.env.ADMIN_PASSWORD) {
  console.warn(
    '[bhook-lagi] ADMIN_PASSWORD not set; using "change-me-now" — set it in .env'
  );
}

if (!process.env.GEMINI_API_KEY) {
  console.warn(
    "[bhook-lagi] GEMINI_API_KEY missing — AI replies disabled until set in .env"
  );
}

const db = openDb();
const app = createServer(db);
const port = Number(process.env.PORT) || 3000;

app.listen(port, () => {
  console.log(`Bhook Lagi admin panel: http://localhost:${port}`);
});

startBot(db);
