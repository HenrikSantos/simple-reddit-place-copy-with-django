# simple-reddit-place-copy-with-django

API simples estilo r/place: canvas de **4096×2160**, um único endpoint POST que recebe pixels pintados (linha, coluna, cor). Backend em **Django**, armazenamento em **Redis**.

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

Isso sobe um Redis 7 escutando em `localhost:6379` com volume persistente. Confere se está vivo:

```bash
docker compose ps
docker compose exec redis redis-cli ping   # deve responder PONG
```

> Se preferir rodar Redis nativo: `sudo apt install -y redis-server && sudo systemctl start redis-server`.

## 2. Instalar dependências do Django

Ainda em `backend/`, criando um virtualenv (obrigatório no Ubuntu por causa do PEP 668):

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
```

O prompt deve mudar para `(.venv) ...` depois do `source`. Se `.venv/bin/activate` não existir, é porque o `python3 -m venv` falhou — verifique se `python3.12-venv` está instalado.

## 3. Rodar o servidor

```bash
python manage.py runserver 0.0.0.0:8000
```

A API fica disponível em `http://localhost:8000/api/pixels/`.

## 4. Testar

```bash
curl -X POST http://localhost:8000/api/pixels/ \
  -H 'Content-Type: application/json' \
  -d '{"pixels":[{"x":10,"y":20,"color":"#ff00aa"},{"x":11,"y":20,"color":"#00ff00"}]}'
```

Resposta esperada: `{"painted": 2}`.

Inspecionar o que foi gravado no Redis:

```bash
docker compose exec redis redis-cli HGETALL pixelplace:pixels
```

## Endpoint

### `POST /api/pixels/`

Body JSON:

```json
{
  "pixels": [
    {"x": 0,    "y": 0,    "color": "#FF0000"},
    {"x": 4095, "y": 2159, "color": "#00FF00"}
  ]
}
```

Validações:

- `x` inteiro em `[0, 4096)`
- `y` inteiro em `[0, 2160)`
- `color` no formato `#RRGGBB` (hex de 6 dígitos)
- máximo de **100.000** pixels por requisição

Respostas:

| Status | Body                          |
|--------|-------------------------------|
| 201    | `{"painted": <int>}`          |
| 400    | `{"error": "<mensagem>"}`     |

Sem autenticação. CORS aberto. CSRF dispensado neste endpoint.

## Configuração (variáveis de ambiente)

| Variável              | Default                       | Descrição                          |
|-----------------------|-------------------------------|------------------------------------|
| `REDIS_URL`           | `redis://localhost:6379/0`    | URL de conexão com o Redis         |
| `REDIS_PIXELS_KEY`    | `pixelplace:pixels`           | Chave do hash que guarda os pixels |
| `DJANGO_DEBUG`        | `1`                           | `0` para produção                  |
| `DJANGO_SECRET_KEY`   | `dev-insecure-key-change-me`  | Trocar em produção                 |
| `DJANGO_ALLOWED_HOSTS`| `*`                           | Lista separada por vírgula         |

## Estrutura

```
backend/
├── manage.py
├── requirements.txt
├── docker-compose.yml          # serviço Redis
├── pixelplace/                 # projeto Django (settings, urls, wsgi)
└── api/                        # app com o endpoint
    ├── views.py                # POST /api/pixels/
    ├── storage.py              # cliente Redis + paint_pixels()
    └── urls.py
```

## Modelo de armazenamento

Os pixels ficam num **hash** Redis na chave `pixelplace:pixels`:

- field: `"<x>:<y>"` (ex.: `"10:20"`)
- value: cor hex (ex.: `"#ff00aa"`)

Pintar o mesmo pixel sobrescreve a cor anterior. Esse formato é eficiente para canvas com pintura esparsa — só os pixels efetivamente alterados ocupam espaço.
