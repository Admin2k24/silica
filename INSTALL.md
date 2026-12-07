# sadminserver -- instalacao

Backend **e** frontend do Portal de Administracao, num so processo Node na
porta **25360**. Sem Apache, sem reverse-proxy, sem ficheiro `.env`.

## Configuracao

Nao ha `.env`. A config vem de:

- **BD + segredo partilhado** -- lidos de `sexpressserver/auth/offline_auth.txt`
  (dev) ou `online_auth.txt` (prod), os mesmos ficheiros que o `sexpressserver`
  ja usa. Campos: `server`, `db`, `dbuser`, `dbuserpw`, `adminsecret`.
  O `adminsecret` e gerado automaticamente pelo `sexpressserver` ao arrancar;
  ja esta preenchido no `offline_auth.txt` desta maquina.
- **Resto** -- valores por omissao para dev; sobrepoem-se com variaveis de
  ambiente se preciso:

  | var | default (dev) | default (prod) |
  |---|---|---|
  | `PORT` | 25360 | 25360 |
  | `BIND_HOST` | 127.0.0.1 | 127.0.0.1 |
  | `NODE_ENV` | dev | (auto se so existir online_auth.txt) |
  | `CENTRAL_LOGIN_URL` | `localhost:25319/sgest/...` | `silicaerp.com/sgest/...` |
  | `SEXPRESS_ADMIN_URL` | `127.0.0.1:25325/admin/v1` | idem |

## Base de dados

Correr a migracao (como as 0001-0015, manualmente):

```
d:/xampp/mysql/bin/mysql -u gmeao_silicauser -p gmeao_sexpressdb < ../../sexpressserver/migrations/0016_create_adminportal_tables.sql
```

Confirmar: `adminuserrole`, `adminusertotp`, `adminauditlog`, `platformswitch`.

## sexpressserver

Ja tem as alteracoes (`v2/admin/admin_router.js`, montagem em `main_sexpress_v2.js`,
`ADMIN_SECRET`). Basta reiniciar o processo da porta 25325.

## Arranque

```
npm install
node main_admin.js
```

Abrir **`http://127.0.0.1:25360/`** -> login -> segundo factor -> dashboard.

Verificacao rapida:

```
curl http://127.0.0.1:25360/admin/api/health
```

Espera-se `checks.db = ok` e `checks.sexpressAdminRoutes = ok`.

## Notas

- **Rede local:** o Node so ouve em `127.0.0.1`. Para aceder de outra maquina,
  arrancar com `BIND_HOST=0.0.0.0 node main_admin.js`.
- **Producao:** `NODE_ENV=prod`, correr a migracao 0016, e garantir que o
  `online_auth.txt` do sexpressserver tem `adminsecret`. A pasta
  `admin/sadminserver/` fica dentro de `htdocs/` mas nao e servida pelo Node;
  em prod, mante-la fora do alcance do Apache (mover, ou negar o acesso ao
  docroot completo).
