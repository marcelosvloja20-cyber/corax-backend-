// CORΛX — QR direto pro lojista (diferencial 1), 2027-01-02.
// Lojista digita valor em R$, tela mostra QR em USDT/USDC com
// cotação e hora, cliente paga DIRETO para a carteira do lojista.
// A CORΛX nunca toca o dinheiro: sem custódia, sem conversão,
// sem Pix, sem saldo. Só software de exibição + cotação pública.
//
// Honestidade:
// - Cotação com fonte e horário; validade curta declarada (5 min),
//   depois gerar de novo — stablecoin oscila pouco, dólar oscila.
// - Sem preço da moeda ou sem dólar, retorna erro honesto (null),
//   nunca chuta taxa.
// - Recebimento é receita do lojista: declarar é obrigação dele.
//   O CSV ajuda o contador, não substitui contador nem promete
//   "sem imposto".

// Rede inicial: Polygon (taxa de rede baixa, USDT/USDC nativos).
// Contratos públicos oficiais na Polygon:
const NETWORKS = {
  polygon: {
    chainId: 137,
    nome: "Polygon",
    tokens: {
      USDT: { contract: "0xc2132D05D31c914a87C6611C10748AEb04B58e8F", decimals: 6 },
      USDC: { contract: "0x3c499c542cEF5E31c0a34a47F951d9bB97d14C9E", decimals: 6 },
    },
  },
};

const VALIDADE_SEGUNDOS = 300; // 5 min
const BRL_MAX = 100000; // teto de sanidade por cobrança

function isEvmAddress(a) {
  return typeof a === "string" && /^0x[0-9a-fA-F]{40}$/.test(a.trim());
}

// Monta a cobrança. coinPriceUsd: preço da stable em US$ (CoinGecko
// via getPrices). usdBrl: dólar em R$ (fonte declarada pelo chamador).
function buildCharge({ brl, coin = "USDT", network = "polygon", address, coinPriceUsd, usdBrl, fonteDolar, fetchedAt }) {
  const valor = Number(brl);
  if (!Number.isFinite(valor) || valor <= 0 || valor > BRL_MAX) {
    return { erro: `Valor em R$ inválido (0 < valor ≤ ${BRL_MAX}).` };
  }
  const net = NETWORKS[network];
  const token = net && net.tokens[coin];
  if (!token) return { erro: "Moeda/rede não suportada. Use USDT ou USDC na Polygon." };
  if (!isEvmAddress(address)) return { erro: "Endereço da carteira do lojista inválido." };
  if (!(coinPriceUsd > 0) || !(usdBrl > 0)) {
    return { erro: "Cotação indisponível agora. Tente de novo em instantes." };
  }

  const cotacaoBrl = coinPriceUsd * usdBrl; // R$ por 1 USDT/USDC
  const quantidade = valor / cotacaoBrl;
  // Atomic units (6 casas) arredondando para cima no último dígito,
  // para o lojista não receber menos que o valor da venda.
  const atomic = BigInt(Math.ceil(quantidade * 10 ** token.decimals));
  const quantidadeExata = Number(atomic) / 10 ** token.decimals;

  // EIP-681: carteiras compatíveis abrem a transferência já
  // preenchida (token, destino, valor). Quem não suporta, lê o
  // endereço puro (qrEndereco) e digita o valor mostrado.
  const uri =
    `ethereum:${token.contract}@${net.chainId}/transfer` +
    `?address=${address.trim()}&uint256=${atomic.toString()}`;

  const agora = fetchedAt ? new Date(fetchedAt) : new Date();
  return {
    valorBrl: valor,
    coin,
    network,
    redeNome: net.nome,
    chainId: net.chainId,
    enderecoLojista: address.trim(),
    quantidade: quantidadeExata,
    atomic: atomic.toString(),
    cotacaoBrl,
    coinPriceUsd,
    usdBrl,
    fonte: `CoinGecko (${coin}/US$) + ${fonteDolar || "dólar"}`,
    geradoEm: agora.toISOString(),
    validoAte: new Date(agora.getTime() + VALIDADE_SEGUNDOS * 1000).toISOString(),
    validadeSegundos: VALIDADE_SEGUNDOS,
    qrUri: uri,
    qrEndereco: address.trim(),
    aviso:
      "Pagamento direto para a carteira do lojista — a CORΛX não " +
      "recebe, guarda nem converte o valor. Confira rede (Polygon) " +
      "e valor antes de pagar. Cotação válida por 5 minutos.",
  };
}

// Recibo local do lojista (fica no aparelho dele, sem cadastro).
// status: "aguardando" | "confirmado" (leitura da rede) | "manual".
function buildReceipt(charge, { txHash = "", status = "aguardando", descricao = "" } = {}) {
  if (!charge || charge.erro) return null;
  return {
    data: charge.geradoEm,
    descricao,
    valor_brl: charge.valorBrl.toFixed(2),
    moeda: charge.coin,
    quantidade: charge.quantidade.toFixed(6),
    cotacao_brl: charge.cotacaoBrl.toFixed(6),
    rede: charge.redeNome,
    endereco_lojista: charge.enderecoLojista,
    tx_hash: txHash,
    status,
  };
}

function csvEscape(v) {
  const s = String(v == null ? "" : v);
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

// CSV com ; e decimal com vírgula: abre certo no Excel pt-BR do
// contador. Cabeçalho fixo, uma linha por recebimento.
function receiptsToCsv(receipts) {
  const cols = ["data", "descricao", "valor_brl", "moeda", "quantidade",
    "cotacao_brl", "rede", "endereco_lojista", "tx_hash", "status"];
  const num = (v) => String(v).replace(".", ",");
  const lines = [cols.join(";")];
  for (const r of receipts || []) {
    lines.push(cols.map((c) =>
      csvEscape(["valor_brl", "quantidade", "cotacao_brl"].includes(c) ? num(r[c]) : r[c])
    ).join(";"));
  }
  return lines.join("\n") + "\n";
}

module.exports = { NETWORKS, VALIDADE_SEGUNDOS, isEvmAddress, buildCharge, buildReceipt, receiptsToCsv };
