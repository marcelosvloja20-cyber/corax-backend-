// CORΛX Swap — cotação real + execução honesta.
//
// Decisão do dono (2026-12-06): CRX fica para outro momento. O foco
// agora são as moedas mais negociadas: USDC, USDT, BTC, ETH, SOL, KDA.
//
// Duas camadas, separadas de propósito:
//
//   1) COTAÇÃO (implementada e verificável): preços ao vivo via
//      CoinGecko (API pública, sem chave) e, para pares na Solana,
//      cotação real do agregador Jupiter (lite-api, sem chave).
//      Para pares EVM (ETH/USDC/USDT na Ethereum), com a chave
//      ONEINCH_API_KEY configurada a cotação vem da Swap API v6
//      da 1inch — agregador escolhido pelo dono em 2026-12-06.
//      Sem a chave, a cotação EVM volta para a estimativa por
//      preço (CoinGecko). A cotação NUNCA inventa taxa ou preço.
//
//   2) EXECUÇÃO (não implementada nesta sessão, por decisão de
//      segurança): nenhum swap move fundos reais aqui. A execução
//      real exige assinatura na carteira do usuário (Web3Connect) e,
//      para EVM, uma chave de agregador (1inch/0x). O servidor nunca
//      guarda chave privada. POST /swap/execute responde 501 e
//      explica o que falta — nunca finge que executou.
//
// Redes (não dá para tratar as 6 como o mesmo token):
//   USDC / USDT — primário Ethereum (ERC-20); USDC e USDT também
//     existem na Solana (usados nas cotações Jupiter).
//   ETH — Ethereum, nativo.
//   BTC — Bitcoin, nativo. Não é token ERC-20: trocar BTC por outra
//     moeda exige BTC embrulhado (WBTC) ou bridge — "em breve".
//   SOL — Solana, nativo.
//   KDA — Kadena, nativo. Não há DEX EVM/Solana para KDA: exige DEX
//     da Kadena (ex. eckoDEX) ou bridge — "em breve".

const oneinch = require("./oneinch");
const COINGECKO_API_URL =
  process.env.COINGECKO_API_URL ||
  "https://api.coingecko.com/api/v3";
const JUPITER_API_URL =
  process.env.JUPITER_API_URL || "https://lite-api.jup.ag/swap/v1";

// Preços CoinGecko: cache de 60 s para não estourar o rate limit
// da API pública gratuita.
const PRICE_CACHE_TTL_MS = 60 * 1000;
let priceCache = { at: 0, data: null };

const TOKENS = {
  USDC: {
    symbol: "USDC",
    name: "USD Coin",
    chain: "ethereum",
    coingeckoId: "usd-coin",
    decimals: 6,
    solanaMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  },
  USDT: {
    symbol: "USDT",
    name: "Tether",
    chain: "ethereum",
    coingeckoId: "tether",
    decimals: 6,
    solanaMint: "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB",
  },
  BTC: {
    symbol: "BTC",
    name: "Bitcoin",
    chain: "bitcoin",
    coingeckoId: "bitcoin",
    decimals: 8,
    solanaMint: null,
  },
  ETH: {
    symbol: "ETH",
    name: "Ether",
    chain: "ethereum",
    coingeckoId: "ethereum",
    decimals: 18,
    solanaMint: null,
  },
  SOL: {
    symbol: "SOL",
    name: "Solana",
    chain: "solana",
    coingeckoId: "solana",
    decimals: 9,
    solanaMint: "So11111111111111111111111111111111111111112",
  },
  KDA: {
    symbol: "KDA",
    name: "Kadena",
    chain: "kadena",
    coingeckoId: "kadena",
    decimals: 12,
    solanaMint: null,
  },
};

function tokenList() {
  return Object.values(TOKENS).map((t) => ({
    symbol: t.symbol,
    name: t.name,
    chain: t.chain,
    decimals: t.decimals,
    status: "quote_available",
  }));
}

// Preços USD ao vivo via CoinGecko (sem chave). Retorna
// { prices: { USDC: 0.9997, ... }, source, fetchedAt, cached }.
async function getPrices() {
  const now = Date.now();
  if (priceCache.data && now - priceCache.at < PRICE_CACHE_TTL_MS) {
    return { ...priceCache.data, cached: true };
  }
  const ids = Object.values(TOKENS)
    .map((t) => t.coingeckoId)
    .join(",");
  const url = `${COINGECKO_API_URL}/simple/price?ids=${encodeURIComponent(
    ids
  )}&vs_currencies=usd`;
  const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
  if (!res.ok) {
    throw new Error(`CoinGecko retornou HTTP ${res.status}`);
  }
  const body = await res.json();
  const prices = {};
  for (const t of Object.values(TOKENS)) {
    const p = body[t.coingeckoId];
    if (!p || typeof p.usd !== "number") {
      throw new Error(`CoinGecko não retornou preço para ${t.symbol}`);
    }
    prices[t.symbol] = p.usd;
  }
  const data = {
    prices,
    source: "CoinGecko",
    fetchedAt: new Date().toISOString(),
  };
  priceCache = { at: now, data };
  return { ...data, cached: false };
}

// Cotação real do Jupiter (Solana, sem chave) para pares
// SOL <-> USDC/USDT na Solana. Retorna valores em unidades da moeda.
async function getJupiterQuote(from, to, amount) {
  const fromToken = TOKENS[from];
  const toToken = TOKENS[to];
  const inAmount = Math.round(amount * 10 ** fromToken.decimals);
  if (inAmount <= 0) throw new Error("Valor inválido para cotação Jupiter");
  const url =
    `${JUPITER_API_URL}/quote?inputMint=${fromToken.solanaMint}` +
    `&outputMint=${toToken.solanaMint}&amount=${inAmount}&slippageBps=50`;
  const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
  if (!res.ok) {
    throw new Error(`Jupiter retornou HTTP ${res.status}`);
  }
  const body = await res.json();
  const outAmount = Number(body.outAmount) / 10 ** toToken.decimals;
  if (!Number.isFinite(outAmount) || outAmount <= 0) {
    throw new Error("Jupiter retornou cotação inválida");
  }
  return {
    estimatedOutput: outAmount,
    priceImpactPct: body.priceImpactPct ?? null,
    routePlan: (body.routePlan || []).map((r) => ({
      label: r.swapInfo?.label || null,
      percent: r.percent,
    })),
    slippageBps: 50,
  };
}

// Classifica a rota de um par. "quote_only" = dá para cotar de
// verdade, mas a execução ainda exige carteira + agregador.
// "bridge_required" = exige bridge/DEX de outra rede; cotação por
// preço USD é só uma estimativa, não uma rota executável.
function classifyRoute(from, to) {
  const f = TOKENS[from];
  const t = TOKENS[to];
  if (from === to) return null;
  if (from === "SOL" || to === "SOL") {
    if ((from === "SOL" && (to === "USDC" || to === "USDT")) ||
        (to === "SOL" && (from === "USDC" || from === "USDT"))) {
      return {
        type: "solana_dex",
        network: "solana",
        execution: "quote_only",
        aggregator: "Jupiter",
        status: "quote_available",
        note:
          "Cotação real do Jupiter na Solana (USDC/USDT na Solana). " +
          "A execução exige assinatura na carteira do usuário — ainda não habilitada.",
      };
    }
    return {
      type: "bridge_required",
      network: "solana <-> ethereum",
      execution: "not_available",
      aggregator: null,
      status: "bridge_required",
      note:
        "SOL para moedas de outra rede exige bridge cross-chain. " +
        "Cotação abaixo é só uma estimativa por preço em USD.",
    };
  }
  if (from === "BTC" || to === "BTC") {
    return {
      type: "bridge_required",
      network: "bitcoin <-> ethereum",
      execution: "not_available",
      aggregator: null,
      status: "bridge_required",
      note:
        "BTC é nativo da rede Bitcoin, não é token ERC-20. Trocar BTC " +
        "exige BTC embrulhado (WBTC) ou bridge (ex. THORChain). " +
        "Cotação abaixo é só uma estimativa por preço em USD.",
    };
  }
  if (from === "KDA" || to === "KDA") {
    return {
      type: "bridge_required",
      network: "kadena",
      execution: "not_available",
      aggregator: null,
      status: "bridge_required",
      note:
        "KDA é nativo da Kadena e não tem DEX nas redes EVM/Solana. " +
        "Trocar KDA exige DEX da Kadena (ex. eckoDEX) ou bridge. " +
        "Cotação abaixo é só uma estimativa por preço em USD.",
    };
  }
  // ETH / USDC / USDT entre si: mesma rede, Ethereum.
  // Agregador EVM escolhido pelo dono (2026-12-06): 1inch.
  return {
    type: "dex_aggregator",
    network: "ethereum",
    execution: "quote_only",
    aggregator: oneinch.isConfigured()
      ? "1inch"
      : "1inch (chave de API pendente — ver .env.example)",
    status: "quote_available",
    note:
      "Cotação por preços reais (CoinGecko); com ONEINCH_API_KEY " +
      "configurada, a cotação vem da Swap API v6 da 1inch. A execução " +
      "via agregador DEX exige chave de API e assinatura na carteira — ainda não habilitada.",
  };
}

async function getQuote(from, to, amount) {
  if (!TOKENS[from] || !TOKENS[to]) {
    const err = new Error(
      "Moeda inválida. Suportadas: USDC, USDT, BTC, ETH, SOL, KDA."
    );
    err.status = 400;
    throw err;
  }
  if (from === to) {
    const err = new Error("As moedas de origem e destino são iguais.");
    err.status = 400;
    throw err;
  }
  if (!Number.isFinite(amount) || amount <= 0) {
    const err = new Error("Informe um valor maior que zero.");
    err.status = 400;
    throw err;
  }
  const route = classifyRoute(from, to);
  // Preços CoinGecko são best-effort: se o CoinGecko retornar 429,
  // a cotação via agregador (1inch/Jupiter) ainda pode responder.
  // Sem cache e sem agregador aplicável, aí sim o erro sobe.
  let prices = null;
  let priceError = null;
  try {
    prices = await getPrices();
  } catch (e) {
    priceError = e.message;
    if (priceCache.data) {
      prices = { ...priceCache.data, cached: true, stale: true };
    }
  }
  const fromUsd = prices ? prices.prices[from] : null;
  const toUsd = prices ? prices.prices[to] : null;
  const priceRate = fromUsd && toUsd ? fromUsd / toUsd : null;
  const estimatedByPrice = priceRate ? amount * priceRate : null;
  if (!prices && route.type !== "solana_dex" && route.type !== "dex_aggregator") {
    const err = new Error(`Preços ao vivo indisponíveis agora (${priceError}). Tente de novo em instantes.`);
    err.status = 503;
    throw err;
  }

  let quote = {
    from,
    to,
    amount,
    rate: priceRate,
    estimatedOutput: estimatedByPrice,
    outputUsd: fromUsd ? amount * fromUsd : null,
    fromPriceUsd: fromUsd,
    toPriceUsd: toUsd,
    source: prices ? "CoinGecko" : null,
    fetchedAt: prices ? prices.fetchedAt : null,
    cached: prices ? prices.cached : false,
    priceError,
    route,
  };

  // Pares Solana: cotação real do Jupiter tem precedência sobre a
  // estimativa por preço. Se o Jupiter falhar, volta a estimativa
  // e registra a falha — nunca inventa número.
  if (route.type === "solana_dex") {
    try {
      const jup = await getJupiterQuote(from, to, amount);
      quote = {
        ...quote,
        estimatedOutput: jup.estimatedOutput,
        rate: jup.estimatedOutput / amount,
        outputUsd: toUsd ? jup.estimatedOutput * toUsd : null,
        source: "Jupiter",
        jupiter: {
          priceImpactPct: jup.priceImpactPct,
          routePlan: jup.routePlan,
          slippageBps: jup.slippageBps,
        },
      };
    } catch (e) {
      quote.jupiterError = e.message;
    }
  }

  // Pares EVM (ETH/USDC/USDT na Ethereum): com ONEINCH_API_KEY
  // configurada, a cotação da 1inch tem precedência sobre a
  // estimativa por preço. Sem chave, registra o motivo e mantém a
  // estimativa CoinGecko. Se a 1inch falhar, registra o erro e
  // mantém a estimativa — a cotação nunca quebra por causa disso.
  if (route.type === "dex_aggregator") {
    quote.oneinch = { configured: oneinch.isConfigured() };
    if (oneinch.isConfigured()) {
      try {
        const decimals = {};
        for (const t of Object.values(TOKENS)) decimals[t.symbol] = t.decimals;
        const inch = await oneinch.getQuote(from, to, amount, decimals);
        quote = {
          ...quote,
          estimatedOutput: inch.estimatedOutput,
          rate: inch.estimatedOutput / amount,
          outputUsd: toUsd ? inch.estimatedOutput * toUsd : null,
          source: "1inch",
          oneinch: {
            configured: true,
            dstAmount: inch.dstAmount,
            protocols: inch.protocols,
          },
        };
      } catch (e) {
        quote.oneinchError = e.message;
      }
    } else {
      quote.oneinchError = "ONEINCH_API_KEY não configurada";
    }
  }
  if (quote.estimatedOutput == null) {
    const err = new Error(`Cotação indisponível agora (${priceError || quote.oneinchError || "sem fonte de preço"}). Tente de novo em instantes.`);
    err.status = 503;
    throw err;
  }
  return quote;
}

module.exports = { TOKENS, tokenList, getPrices, classifyRoute, getQuote };
