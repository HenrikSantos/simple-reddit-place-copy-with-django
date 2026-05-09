# simple-reddit-place-copy-with-django

API simples estilo r/place: canvas de **4096×2160**, comunicação em tempo real via **WebSocket** (Django Channels). Backend em **Django**, armazenamento e camada de canais em **Redis**.

## Pré-requisitos

- Python 3.12+
- Docker + Docker Compose (para subir o Redis)
- `python3-venv` (no Ubuntu/Debian: `sudo apt install -y python3.12-venv`)

## 1. Subir o Redis

Na pasta `backend/`:

```bash
cd backend
docker compose up -d
```

Isso sobe um Redis 7 escutando em `localhost:6379` com volume persistente. O mesmo Redis é usado tanto para os pixels quanto para a *channel layer* do Django Channels.

```bash
docker compose ps
docker compose exec redis redis-cli ping   # deve responder PONG
```

## 2. Instalar dependências do Django

Ainda em `backend/`, criando um virtualenv (obrigatório no Ubuntu por causa do PEP 668):

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
```

## 3. Rodar o servidor

```bash
python manage.py runserver 0.0.0.0:8000
```

Com `daphne` em `INSTALLED_APPS`, o `runserver` já sobe em modo ASGI. Para produção, usar `daphne` direto:

```bash
daphne -b 0.0.0.0 -p 8000 pixelplace.asgi:application
```

A API WebSocket fica disponível em `ws://localhost:8000/ws/pixels/`.

## 4. Testar rápido

Com um cliente WebSocket (ex.: [`websocat`](https://github.com/vi/websocat)):

```bash
websocat ws://localhost:8000/ws/pixels/
```

Assim que conectar, o servidor manda o snapshot inicial:

```json
{"type": "snapshot", "width": 4096, "height": 2160, "pixels": {"10:20": "#ff00aa"}}
```

Pintar pixels mandando uma mensagem:

```json
{"type":"paint","pixels":[{"x":10,"y":20,"color":"#ff00aa"},{"x":11,"y":20,"color":"#00ff00"}]}
```

O servidor confirma com `ack` e faz broadcast de `paint` para todos os clientes conectados (inclusive o que mandou).

Inspecionar direto no Redis:

```bash
docker compose exec redis redis-cli HGETALL pixelplace:pixels
```

## Protocolo WebSocket

Endpoint único: `ws://<host>:8000/ws/pixels/`

Sem autenticação. CORS aberto.

### Fluxo da conexão

1. Cliente conecta no `ws://<host>:8000/ws/pixels/`.
2. Servidor envia **uma única vez** uma mensagem `snapshot` com o estado atual completo do canvas (todos os pixels já pintados).
3. A partir daí, o cliente só recebe mensagens `paint` com os **deltas** — cada vez que algum cliente (inclusive ele mesmo) pinta, todos os conectados recebem só os pixels que mudaram.
4. Pra pintar, o cliente manda uma mensagem `paint`; o servidor responde com `ack` e faz broadcast de `paint` pro grupo inteiro.

Ou seja: o canvas inteiro trafega só uma vez por conexão (no `snapshot`); depois disso é tudo incremental.

### Mensagens enviadas pelo servidor

#### `snapshot` — estado inicial (logo após conectar)

```json
{
  "type": "snapshot",
  "width": 4096,
  "height": 2160,
  "pixels": {
    "100:200": "#ff0000",
    "101:200": "#00ff00"
  }
}
```

`pixels` é um dicionário esparso com chave `"x:y"` e valor da cor hex. Pixels não pintados ficam ausentes.

#### `paint` — broadcast em tempo real

Mandado para todos os clientes do grupo sempre que alguém pinta:

```json
{
  "type": "paint",
  "pixels": [
    {"x": 10, "y": 20, "color": "#ff00aa"},
    {"x": 11, "y": 20, "color": "#00ff00"}
  ]
}
```

#### `ack` — confirmação para quem pintou

```json
{"type": "ack", "painted": 2}
```

#### `error` — mensagem inválida

```json
{"type": "error", "error": "<mensagem>"}
```

### Mensagens enviadas pelo cliente

#### `paint` — pintar pixels

```json
{
  "type": "paint",
  "pixels": [
    {"x": 0, "y": 0, "color": "#FF0000"},
    {"x": 4095, "y": 2159, "color": "#00FF00"}
  ]
}
```

**Validações:**

- `x` inteiro em `[0, 4096)`
- `y` inteiro em `[0, 2160)`
- `color` no formato `#RRGGBB` (hex de 6 dígitos)
- máximo de **100.000** pixels por mensagem

Pintar o mesmo `(x, y)` mais de uma vez sobrescreve a cor.

## Configuração (variáveis de ambiente)

| Variável              | Default                       | Descrição                                       |
|-----------------------|-------------------------------|-------------------------------------------------|
| `REDIS_URL`           | `redis://localhost:6379/0`    | Redis (storage de pixels + channel layer)       |
| `REDIS_PIXELS_KEY`    | `pixelplace:pixels`           | Chave do hash que guarda os pixels              |
| `DJANGO_DEBUG`        | `1`                           | `0` para produção                               |
| `DJANGO_SECRET_KEY`   | `dev-insecure-key-change-me`  | Trocar em produção                              |
| `DJANGO_ALLOWED_HOSTS`| `*`                           | Lista separada por vírgula                      |

## Estrutura

```
backend/
├── manage.py
├── requirements.txt
├── docker-compose.yml          # serviço Redis
├── pixelplace/                 # projeto Django
│   ├── settings.py
│   ├── asgi.py                 # ProtocolTypeRouter (http + websocket)
│   └── urls.py
└── api/                        # app com o consumer
    ├── consumers.py            # PixelsConsumer (WebSocket)
    ├── routing.py              # rotas WebSocket
    └── storage.py              # cliente Redis + paint_pixels()
```

## Modelo de armazenamento

Os pixels ficam num **hash** Redis na chave `pixelplace:pixels`:

- field: `"<x>:<y>"` (ex.: `"10:20"`)
- value: cor hex (ex.: `"#ff00aa"`)

Pintar o mesmo pixel sobrescreve a cor anterior. Esse formato é eficiente para canvas com pintura esparsa — só os pixels efetivamente alterados ocupam espaço.

A *channel layer* do Channels usa o mesmo Redis (em outro keyspace) para fazer fan-out das mensagens entre múltiplos workers/processos.
