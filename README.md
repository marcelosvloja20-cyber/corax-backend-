# CORΛX Backend — backend oficial (único)

Money Without Borders.

Ecossistema de pagamentos multi-chain.

> **Backend oficial:** este Express em `backend/` é o **único**
> backend oficial do CORΛX (decisão do dono, 2026-12-06).
> `frontend/server.js` e `frontend/api-server.js` são legados
> arquivados em `frontend/legacy/` e não devem ser usados.
> O frontend React fala só com este backend, via `VITE_API_URL`.
>
> **Status honesto (2026-12-06):** auth real, `/health`, CORS
> restrito e endpoints corrigidos; build e smoke test verificados
> localmente. Swap tem **cotação real** (ver abaixo); a execução
> ainda não move fundos. Não use com dinheiro real até os itens
> pendentes da auditoria serem resolvidos.

## O que funciona hoje

- `POST /auth/register` — cria usuário (bcrypt, validação, 409 se duplicado)
- `POST /auth/login` — emite JWT (7 dias)
- `GET /users/me` — perfil do usuário autenticado (JWT)
- `POST /wallet/create` / `GET /wallet/my-wallets` — carteiras (JWT)
- `GET /health` — `{success, status, db: connected|disconnected}`
- `GET /swap/tokens` — moedas suportadas: USDC, USDT, BTC, ETH, SOL, KDA
- `GET /swap/prices` — preços USD ao vivo (CoinGecko, cache 60 s)
- `GET /swap/quote?from=ETH&to=USDC&amount=0.1` — cotação real
  (CoinGecko; Jupiter para pares SOL↔USDC/USDT na Solana)
- `GET /swap`, `GET /bridge`, `GET /staking` — status honesto

## O que ainda NÃO funciona (com dinheiro real)

- `POST /swap/execute` — responde 501 de propósito: a execução exige
  assinatura na carteira do usuário e, para EVM, chave de API da
  1inch (`ONEINCH_API_KEY` — ver abaixo). O servidor nunca
  guarda chave privada.
- Bridge (BTC/KDA cross-chain) e staking — stubs honestos.
- CRX — o token será criado em outro momento (decisão do dono,
  2026-12-06). Não há saldo nem preço de CRX em lugar nenhum.

## Tech Stack

- Node.js + Express 4
- MongoDB (Mongoose 8)
- JWT Authentication (`jsonwebtoken`)
- `bcryptjs`, `cors`, `dotenv`
- Cotação: CoinGecko (sem chave) + Jupiter lite API (sem chave)
  + 1inch Swap API v6 (com `ONEINCH_API_KEY`, quando configurada)

## Como rodar localmente

```bash
cd backend
cp .env.example .env
# Edite .env e preencha MONGO_URI e JWT_SECRET reais (ver .env.example)
npm install
npm start
# Servidor em http://localhost:10000 (ou $PORT)
# Teste: curl http://localhost:10000/health
```

Sem `MONGO_URI`, o servidor sobe mas o banco não conecta — nenhuma
conta persiste. Sem `JWT_SECRET`, o servidor nem sobe (falha rápida).

## Variáveis de ambiente

Ver `.env.example`:

- `PORT` — padrão `10000`
- `MONGO_URI` — string de conexão do MongoDB (Atlas ou local)
- `JWT_SECRET` — segredo forte, mín. 32 caracteres aleatórios
- `CORS_ORIGIN` — origem do frontend (ex.: `http://localhost:5173`)
- `COINGECKO_API_URL` — padrão `https://api.coingecko.com/api/v3`
- `JUPITER_API_URL` — padrão `https://lite-api.jup.ag/swap/v1`
- `ONEINCH_API_KEY` — chave da 1inch Swap API v6 (agregador EVM
  escolhido pelo dono, 2026-12-06). Opcional: sem ela, as cotações
  EVM usam a estimativa por preço (CoinGecko). Nunca por chat, só
  no `.env`/Render, e nunca no frontend.

## Como obter a chave da 1inch (plano Dev gratuito)

1. Acesse https://portal.1inch.dev e crie uma conta (e-mail ou carteira).
2. Em "My Apps", crie um app e marque a **Swap API**.
3. Copie a chave gerada — ela só aparece uma vez, guarde na hora.
4. No Render, abra o serviço do backend → **Environment** → adicione
   `ONEINCH_API_KEY` com a chave e salve (o serviço reinicia sozinho).
   Localmente, coloque no `.env` (nunca commite o `.env`).
5. Confirme que funcionou: `GET /swap` passa a mostrar
   `oneinch.configured: true` e `GET /swap/quote?from=ETH&to=USDC&amount=0.1`
   passa a responder `source: "1inch"`.

## Endpoints

| Método | Rota | Auth | Descrição |
|--------|------|------|-----------|
| GET | `/` | não | Status da API |
| GET | `/health` | não | Saúde + status do banco |
| POST | `/auth/register` | não | Cria usuário |
| POST | `/auth/login` | não | Emite JWT |
| GET | `/users/me` | JWT | Perfil do usuário |
| POST | `/wallet/create` | JWT | Criar carteira |
| GET | `/wallet/my-wallets` | JWT | Listar carteiras |
| GET | `/swap/tokens` | não | Moedas suportadas |
| GET | `/swap/prices` | não | Preços USD ao vivo |
| GET | `/swap/quote` | não | Cotação real |
| POST | `/swap/execute` | não | 501 — execução não habilitada |

Autenticação: header `Authorization: Bearer <token>`.

## Deploy (Render)

- `render.yaml`: plano free, `buildCommand: npm install`,
  `startCommand: node server.js`, `PORT: 10000`.
- `JWT_SECRET` e `MONGO_URI` estão com `sync: false` — precisam ser
  preenchidos manualmente no painel do Render. Não commite valores reais.

## Auditoria

Ver `~/workspace/corax/AUDITORIA.md` — achados priorizados P0/P1/P2,
correções aplicadas e verificadas, e perguntas pendentes para o M.
