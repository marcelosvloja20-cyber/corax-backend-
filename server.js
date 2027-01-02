// CORΛX API — versão endurecida 2026-12-30 (auditoria de segurança)
// Decisão do fundador: SEM CADASTRO (descentralizado). Chave/frase-semente
// nasce e fica no aparelho do usuário; este servidor só informa preço e
// cotação, nunca recebe chave privada, nunca guarda senha de usuário.
// Rotas /auth, /users e /wallet foram DESLIGADAS (410 Gone honesto).

require("dotenv").config();

const express = require("express");
const cors = require("cors");

const swapRoutes = require("./swaproutes");
const bridgeRoutes = require("./bridgeroutes");
const stakingRoutes = require("./stakingroutes");
const eventRoutes = require("./events");
const qrRoutes = require("./qrroutes");

const app = express();
app.disable("x-powered-by");
app.set("trust proxy", 1);

// ---- Headers de segurança (equivalente enxuto ao helmet, sem dep nova)
app.use((req, res, next) => {
  res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  res.setHeader("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'; base-uri 'none'");
  res.setHeader("Cache-Control", "no-store");
  next();
});

// ---- Rate limit em memória (sem dep nova): geral + estrito em quote
function rateLimit({ windowMs, max }) {
  const hits = new Map();
  return (req, res, next) => {
    const now = Date.now();
    const key = req.ip || "unknown";
    const entry = hits.get(key) || { count: 0, reset: now + windowMs };
    if (now > entry.reset) { entry.count = 0; entry.reset = now + windowMs; }
    entry.count += 1;
    hits.set(key, entry);
    res.setHeader("RateLimit-Limit", String(max));
    res.setHeader("RateLimit-Remaining", String(Math.max(0, max - entry.count)));
    if (entry.count > max) {
      return res.status(429).json({ success: false, message: "Muitas requisições. Tente novamente em instantes." });
    }
    next();
  };
}
app.use(rateLimit({ windowMs: 60_000, max: 120 }));
app.use("/swap/quote", rateLimit({ windowMs: 60_000, max: 30 }));

// ---- CORS restrito à origem configurada
const corsOrigin = process.env.CORS_ORIGIN || "http://localhost:5173";
app.use(cors({ origin: corsOrigin }));
app.use(express.json({ limit: "16kb" }));

// ---- Cadastro/login DESLIGADOS (decisão sem cadastro, 2026-12-10)
const gone = (req, res) => res.status(410).json({
  success: false,
  available: false,
  message: "A CORΛX não tem cadastro: sua carteira nasce e fica no seu aparelho. Suas chaves, suas moedas.",
});
app.use("/auth", gone);
app.use("/users", gone);
app.use("/wallet", gone);

// ---- Produto: cotação/preço; execução segue 501 honesto
app.use("/swap", swapRoutes);
app.use("/bridge", bridgeRoutes);
app.use("/staking", stakingRoutes);
app.use("/events", eventRoutes);
app.use("/qr", qrRoutes);

app.get("/", (req, res) => res.json({ success: true, message: "CORΛX API Running" }));
app.get("/health", (req, res) => res.json({ success: true, status: "ok", db: "not_used" }));

app.use((req, res) => res.status(404).json({ success: false, message: "Route not found" }));

// Erros sem stack e sem detalhe interno; JSON inválido = 400
app.use((err, req, res, next) => {
  if (err && (err.type === "entity.parse.failed" || err instanceof SyntaxError)) {
    return res.status(400).json({ success: false, message: "JSON inválido." });
  }
  if (err && err.type === "entity.too.large") {
    return res.status(413).json({ success: false, message: "Corpo da requisição muito grande." });
  }
  console.error("Erro interno:", err && err.message);
  res.status(500).json({ success: false, message: "Server error" });
});

const PORT = process.env.PORT || 10000;
app.listen(PORT, () => console.log(`CORΛX running on port ${PORT}`));
