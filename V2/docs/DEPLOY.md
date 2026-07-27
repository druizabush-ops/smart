# Deploy SPRAVKI V2 на smartlab-app.ru/spravki

SPRAVKI V2 запускается отдельным Node.js сервисом на `127.0.0.1:3080`, а наружу nginx отдает его только по пути:

```text
https://smartlab-app.ru/spravki/
```

Так мы не трогаем существующее MAX-приложение на основном домене.

## 1. Подготовка сервера

Выполнять именно в SSH на сервере, не в PowerShell Windows:

```bash
ssh root@82.202.169.159
mkdir -p /opt/PROGect/spravki /etc/spravki-v2 /var/lib/spravki-v2
useradd --system --home /opt/PROGect/spravki --shell /usr/sbin/nologin spravki || true
chown -R spravki:spravki /var/lib/spravki-v2
```

Создать env:

```bash
nano /etc/spravki-v2/spravki-v2.env
```

Минимальный шаблон:

```bash
NODE_ENV=production
PORT=3080
PUBLIC_BASE_URL=https://smartlab-app.ru/spravki
PUBLIC_BASE_PATH=/spravki
MAX_BODY_MB=100

BOT_ENABLED=1
MAX_BOT_TOKEN=CHANGE_ME_MAX_BOT_TOKEN

STORAGE_MODE=sqlite
DATA_DIR=/var/lib/spravki-v2
DATABASE_FILE=spravki-v2.db

ADMIN_INVITE_CODE=CHANGE_ME_FIRST_ADMIN_CODE
LOCAL_ADMIN_PASSWORD=CHANGE_ME_LOCAL_ADMIN_PASSWORD
AUTH_TOKEN_SECRET=CHANGE_ME_LONG_RANDOM_SECRET

ADMIN_ALERT_EMAIL=CHANGE_ME_ADMIN_EMAIL
ADMIN_ALERT_FROM=spravki-v2@smartlab-app.ru
ALERT_LOG_LINES=300
```

Затем:

```bash
chmod 600 /etc/spravki-v2/spravki-v2.env
```

## 2. Загрузка кода с локального компьютера

В PowerShell на Windows:

```powershell
cd D:\Projects\SPRAVKI\V2

tar `
  --exclude=node_modules `
  --exclude=dist `
  --exclude=data `
  --exclude=.env `
  --exclude=server-start.log `
  --exclude=server-start.err `
  -czf ..\spravki-v2-deploy.tar.gz .

scp ..\spravki-v2-deploy.tar.gz root@82.202.169.159:/tmp/spravki-v2-deploy.tar.gz
```

На сервере:

```bash
systemctl stop spravki-v2 || true
rm -rf /opt/PROGect/spravki/*
tar -xzf /tmp/spravki-v2-deploy.tar.gz -C /opt/PROGect/spravki
cd /opt/PROGect/spravki
npm ci --no-audit --no-fund
npm run build
npm prune --omit=dev
chown -R spravki:spravki /opt/PROGect/spravki /var/lib/spravki-v2
```

## 3. Systemd

```bash
cp /opt/PROGect/spravki/deploy/systemd/spravki-v2.service /etc/systemd/system/spravki-v2.service
cp /opt/PROGect/spravki/deploy/systemd/spravki-v2-failure-notify@.service /etc/systemd/system/spravki-v2-failure-notify@.service
chmod +x /opt/PROGect/spravki/deploy/scripts/spravki-v2-failure-notify.sh
systemctl daemon-reload
systemctl enable --now spravki-v2
systemctl status spravki-v2 --no-pager
```

Проверка:

```bash
curl http://127.0.0.1:3080/spravki/health
journalctl -u spravki-v2 -n 100 --no-pager
```

Если сервис падает, systemd делает 5 попыток перезапуска за 5 минут. Если поднять не удалось, запускается `spravki-v2-failure-notify@...`, сохраняет лог в `/var/lib/spravki-v2/alerts` и отправляет письмо на `ADMIN_ALERT_EMAIL`.

Для отправки почты на сервере должен быть настроен `sendmail`-совместимый отправитель, например `msmtp-mta`, `postfix` или `mailutils`. Быстрая проверка:

```bash
command -v sendmail || command -v mail
systemctl start spravki-v2-failure-notify@spravki-v2.service
journalctl -u 'spravki-v2-failure-notify@spravki-v2.service' -n 50 --no-pager
ls -lt /var/lib/spravki-v2/alerts | head
```

## 4. Nginx на smartlab-app.ru

Важно: не создавай второй `server_name smartlab-app.ru`. Нужно добавить location-блоки в уже существующий server-блок домена.

Открой текущий конфиг домена:

```bash
nginx -T | grep -n "server_name smartlab-app.ru" -A 40
```

В найденный `server { ... }` добавь:

```nginx
client_max_body_size 100m;

location = /spravki {
  return 301 /spravki/;
}

location /spravki/ {
  proxy_pass http://127.0.0.1:3080;
  proxy_http_version 1.1;
  proxy_set_header Host $host;
  proxy_set_header X-Real-IP $remote_addr;
  proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
  proxy_set_header X-Forwarded-Proto $scheme;
}
```

Проверка и перезагрузка:

```bash
nginx -t
systemctl reload nginx
```

## 5. Финальная проверка

```bash
curl https://smartlab-app.ru/spravki/health
```

Открыть в браузере:

```text
https://smartlab-app.ru/spravki/reception
https://smartlab-app.ru/spravki/clinic
https://smartlab-app.ru/spravki/download/local-reception-installer.ps1
```

## Безопасность

- Не открывать порт `3080` наружу.
- Оставить доступ только через HTTPS `smartlab-app.ru/spravki`.
- Все `CHANGE_ME` заменить на реальные секреты.
- `AUTH_TOKEN_SECRET` сделать длинным случайным значением.
- Регулярно копировать backup папки `/var/lib/spravki-v2`.
