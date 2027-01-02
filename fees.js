// CORΛX — política de taxa do swap.
//
// Decisão do dono (2026-12-11): taxa de lançamento 0,05% no
// primeiro período, depois 0,25% (padrão). 0,25% fica abaixo da
// Uniswap (0,3%) e da MetaMask (0,875%) e rende 5x mais que 0,05%.
// A taxa é mostrada na cotação ANTES de confirmar — transparência.
//
// Estado: PREPARADO, NÃO ATIVO. A execução de swap ainda retorna
// 501 (falta assinatura na carteira do usuário). Enquanto a
// execução não ligar, nenhuma taxa é cobrada de ninguém: este
// módulo só calcula e informa a política. Para ligar de verdade
// falta: (1) a execução (assinatura na carteira); (2) o endereço
// da carteira que recebe as taxas (CORAX_FEE_WALLET, do dono —
// nunca no chat, só no Render); (3) ligar o referrer da 1inch e
// a conta de referral do Jupiter na hora de montar a transação.
//
// 1 bps = 0,01%. 5 bps = 0,05%. 25 bps = 0,25%.
const LAUNCH_FEE_BPS = 5; // 0,05% — lançamento
const STANDARD_FEE_BPS = 25; // 0,25% — padrão depois do lançamento

// Modo atual: "launch" (0,05%) ou "standard" (0,25%).
// Controlado por FEE_MODE no ambiente; padrão é "launch", porque
// a execução ainda nem ligou — quando ligar, começa no lançamento.
function feeMode() {
  const mode = (process.env.FEE_MODE || "launch").toLowerCase();
  return mode === "standard" ? "standard" : "launch";
}

function currentFeeBps() {
  return feeMode() === "standard" ? STANDARD_FEE_BPS : LAUNCH_FEE_BPS;
}

// Carteira que recebe as taxas (endereço EVM/Solana do dono).
// Sem ela, a taxa não pode ser cobrada — o código se recusa a
// inventar um destino. Vai no Render como CORAX_FEE_WALLET.
function feeWallet() {
  return process.env.CORAX_FEE_WALLET || "";
}

// Quanto sai de taxa sobre um valor de saída (em unidades da
// moeda de destino). Usa matemática exata (string/BigInt) para
// não perder centavos em arredondamento de ponto flutuante.
function feeAmount(output, feeBps) {
  const bps = feeBps == null ? currentFeeBps() : feeBps;
  const out = BigInt(Math.round(Number(output) * 1e8));
  const fee = (out * BigInt(bps)) / 10000n;
  return Number(fee) / 1e8;
}

// Bloco de taxa para incluir na cotação/resposta de execução:
// o usuário vê a taxa antes de confirmar. `charged` é false
// enquanto a execução estiver desabilitada (501).
function feeBreakdown(output, opts = {}) {
  const bps = currentFeeBps();
  const fee = feeAmount(output, bps);
  return {
    bps,
    percent: bps / 100,
    mode: feeMode(),
    amount: fee,
    netOutput: Number(output) - fee,
    currency: opts.currency || null,
    charged: Boolean(opts.charged),
    note: opts.charged
      ? "Taxa CORAX cobrada na execução."
      : "Taxa CORAX ainda não cobrada: execução de swap em breve.",
  };
}

module.exports = {
  LAUNCH_FEE_BPS,
  STANDARD_FEE_BPS,
  feeMode,
  currentFeeBps,
  feeWallet,
  feeAmount,
  feeBreakdown,
};
