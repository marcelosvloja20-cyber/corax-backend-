require("dotenv").config();

const express = require("express");
const mongoose = require("mongoose");
const cors = require("cors");

// =====================================
// CONFIG CHECKS (fail fast, clear message)
// =====================================

if (!process.env.JWT_SECRET) {
  console.error(
    "FATAL: JWT_SECRET is not configured. Set it in .env (backend) or in the Render dashboard. Server will not start."
  );
  process.exit(1);
}

if (!process.env.MONGO_URI) {
  console.error(
    "WARNING: MONGO_URI is not configured. The server will start, but /health will report db: disconnected and auth/wallet endpoints will fail until a MongoDB URI is provided."
  );
}

// =====================================
// ROUTES
// =====================================

const authRoutes = require("./auth");
const userRoutes = require("./userRoutes");
const walletRoutes = require("./walletRoutes");
// Swap: cotação real (CoinGecko + Jupiter na Solana) via /swap/*.
// A execução ainda NÃO move fundos: exige assinatura na carteira do
// usuário e, para EVM, chave de agregador. POST /swap/execute
// responde 501 com o que falta. Bridge e staking continuam stubs
// honestos ("coming soon").
const swapRoutes = require("./swaproutes");
const bridgeRoutes = require("./bridgeroutes");
const stakingRoutes = require("./stakingroutes");

// =====================================

const app = express();

// =====================================
// MIDDLEWARE
// =====================================

// Restricted CORS: only the configured frontend origin (or localhost
// for development). Never leave cors() fully open in production.
const corsOrigin = process.env.CORS_ORIGIN || "http://localhost:5173";
app.use(cors({ origin: corsOrigin }));
app.use(express.json());

// =====================================
// DATABASE
// =====================================

let dbConnected = false;

if (process.env.MONGO_URI) {
  mongoose
    .connect(process.env.MONGO_URI)
    .then(() => {
      dbConnected = true;
      console.log("MongoDB connected");
    })
    .catch((error) => {
      console.log("MongoDB connection error:", error.message);
    });
}

mongoose.connection.on("disconnected", () => {
  dbConnected = false;
});
mongoose.connection.on("connected", () => {
  dbConnected = true;
});

// =====================================
// ROUTES
// =====================================

app.use("/auth", authRoutes);
app.use("/users", userRoutes);
app.use("/wallet", walletRoutes);
app.use("/swap", swapRoutes);
app.use("/bridge", bridgeRoutes);
app.use("/staking", stakingRoutes);

// =====================================
// HOME + HEALTH
// =====================================

app.get("/", (req, res) => {
  res.json({
    success: true,
    message: "CORΛX API Running",
  });
});

app.get("/health", (req, res) => {
  res.json({
    success: true,
    status: "ok",
    db: dbConnected ? "connected" : "disconnected",
  });
});

// =====================================
// 404 + ERROR HANDLER (must be last)
// =====================================

app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: "Route not found",
  });
});

app.use((err, req, res, next) => {
  console.log(err);
  res.status(500).json({
    success: false,
    message: "Server error",
  });
});

// =====================================
// SERVER
// =====================================

const PORT = process.env.PORT || 10000;

app.listen(PORT, () => {
  console.log(`CORΛX running on port ${PORT}`);
});
