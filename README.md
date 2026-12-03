# Sokol Chess

Шахматы в браузере: свой движок и бот, игра по сети, режимы на троих и на четверых,
3D‑шахматы (объёмное поле) и 4D‑шахматы. Всё написано с нуля, без внешних библиотек.
Король ни в одном режиме не может быть взят: это проверяют тесты (`tests/`).

**Скачать:** [релиз Sokol Chess Web 1.0](https://github.com/fedor655/SokolChess/releases/tag/web-v1.0.0) — игра одним файлом, версия для роутера и сервер для игры по сети.
Это ветка `web` репозитория SokolChess. Приложение для Windows и Android (на Rust) лежит в основной ветке [main](https://github.com/fedor655/SokolChess).

| Режим | Что это |
|---|---|
| **Классика** | Бот Sokol с силой от 200 до 3500, разбор партии с оценкой каждого хода, игра вдвоём или по сети, обычная доска или 3D‑вид |
| **На четверых** | Доска‑крест 14×14 («квадрат») или круглая доска; каждый сам за себя, места занимают люди или боты |
| **На троих** | Треугольник из трёх полудосок или круглая доска |
| **3D‑шахматы** | Объёмное поле 5×5×5 (Раумшах): фигуры ходят вперёд‑назад, вбок и **вверх‑вниз** по 5 уровням |
| **4D‑шахматы** | Поле 4×4×4×4: к трём осям добавлена четвёртая («миры»); любые оси можно разложить в объём или на плоскость и отразить |
| **Версия для роутера** | Одна страница на 60 КБ: классика с ботом до 3500 для роутера D‑Link DIR‑300 (OpenWrt) или любого простого веб‑сервера |

## Скриншоты

<table>
<tr>
<td width="50%"><img src="docs/home.png" alt="Главный экран"><br>Главный экран: все режимы</td>
<td width="50%"><img src="docs/classic.png" alt="Классика с ботом"><br>Классика с ботом: каждый ход получает оценку, здесь «зевок» белых и сильный ответ бота</td>
</tr>
<tr>
<td><img src="docs/four-square.png" alt="На четверых, квадрат"><br>На четверых: доска‑крест 14×14</td>
<td><img src="docs/four-circle.png" alt="На четверых, круг"><br>На четверых: круглая доска</td>
</tr>
<tr>
<td><img src="docs/three-triangle.png" alt="На троих, треугольник"><br>На троих: треугольник</td>
<td><img src="docs/three-circle.png" alt="На троих, круг"><br>На троих: круглая доска</td>
</tr>
<tr>
<td><img src="docs/3d-ferz-vverh.png" alt="3D-шахматы"><br>3D‑шахматы: ферзь с уровня B может пойти вверх по уровням C, D, E</td>
<td><img src="docs/4d-kuby.png" alt="4D-шахматы"><br>4D‑шахматы: четыре «мира», каждый — куб 4×4×4</td>
</tr>
<tr>
<td><img src="docs/3d-ferz-vverh-2d.png" alt="3D-шахматы на плоскости"><br>Тот же ход в 3D‑шахматах, уровни разложены на плоскость</td>
<td><img src="docs/router.png" alt="Версия для роутера"><br>Версия для роутера</td>
</tr>
</table>

## Как запустить

### Просто поиграть (без сервера)
Скачайте **`SokolChess-offline.html`** из [релиза](https://github.com/fedor655/SokolChess/releases/tag/web-v1.0.0)
(или возьмите `dist/SokolChess-offline.html` из репозитория) и откройте двойным щелчком.
Работают бот, все режимы, 3D и 4D. Это один самодостаточный файл: его можно скопировать куда угодно, хоть на флешку.
Для игры по сети нужен сервер (ниже).

### По локальной сети (Wi‑Fi дома)
1. Нужен [Node.js](https://nodejs.org) версии 18 или новее (LTS).
2. Скачайте **`SokolChess-server.zip`** из [релиза](https://github.com/fedor655/SokolChess/releases/tag/web-v1.0.0) и распакуйте (или склонируйте ветку `web`).
3. Запустите **`start.bat`**. Откроется браузер, а в окне сервера появится строка вида
   `В локальной сети: http://192.168.0.10:8080/ (Беспроводная сеть)`.
4. Друзья в той же Wi‑Fi‑сети открывают этот адрес в браузере (телефон тоже подходит).
5. Главная → **«Игра по сети»** → создать комнату. Друг входит по коду комнаты (4 символа) или выбирает её в списке.
   Хозяин комнаты может посадить ботов на свободные места.

При первом запуске Windows спросит про брандмауэр: разрешите доступ **в частных сетях**.
Другой порт: `start.bat 8081`. На Linux и macOS вместо `start.bat`: `node server/server.js 8080`.

### Как приложение
В Chrome или Edge откройте адрес сервера и нажмите «Установить» в адресной строке.
Появится иконка, а игра будет работать без интернета (бот, все режимы).
В офлайн‑файле или в установленном приложении адрес сервера для сетевой игры задаётся в **Настройки → Сервер**.

## Свой сервер на VPS
Нужны Node.js 18+, nginx и git. Собирать ничего не нужно: готовая сборка лежит в `dist/`.

```bash
sudo git clone -b web --single-branch https://github.com/fedor655/SokolChess.git /opt/sokol-chess
sudo cp /opt/sokol-chess/server/sokol-chess.service /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now sokol-chess

# nginx: скопировать конфиг и заменить в нём chess.example.com на свой домен
sudo cp /opt/sokol-chess/server/nginx-sokol.conf /etc/nginx/sites-available/sokol-chess
sudo nano /etc/nginx/sites-available/sokol-chess
sudo ln -s /etc/nginx/sites-available/sokol-chess /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx

# HTTPS
sudo certbot --nginx -d chess.example.com
```

Сервер слушает только `127.0.0.1:8080` (`HOST`/`PORT` в `sokol-chess.service`), а наружу его отдаёт nginx.
Конфиг nginx уже пропускает WebSocket (`/ws`). Если сеть закрыта, откройте порты 80 и 443:
`sudo ufw allow 'Nginx Full'`.

Чтобы играть с этим сервером из офлайн‑файла, укажите в **Настройки → Сервер** адрес `https://chess.example.com`.
Обновление: `cd /opt/sokol-chess && sudo git pull && sudo systemctl restart sokol-chess`.

## Версия для роутера D‑Link DIR‑300
`router/chess.html` — одна страница на 60 КБ: классика с ботом от новичка до 3500, партия сохраняется в браузере.
Бот считает в браузере того, кто открыл страницу, а роутер только раздаёт файл.
Поэтому даже на маленьком роутере (OpenWrt/LEDE, около 512 КБ свободной памяти) доступна полная сила бота.

Скачайте **`SokolChess-router.html`** из [релиза](https://github.com/fedor655/SokolChess/releases/tag/web-v1.0.0)
(это тот же `router/chess.html`) и залейте на роутер. Пароль роутера вводите сами:

```powershell
ssh root@192.168.1.1 "df -h /overlay; mkdir -p /www/games"
scp -O SokolChess-router.html root@192.168.1.1:/www/games/chess.html
```

После этого игра открывается по адресу http://192.168.1.1/games/chess.html.
Ключ `-O` нужен, потому что SSH‑сервер роутера (dropbear) не умеет SFTP.
Страница работает и на любом другом веб‑сервере, который отдаёт статические файлы.

## Для разработки

```powershell
node tools/build.mjs      # собирает dist/ (с офлайн-файлом) и router/chess.html
node tests/perft.mjs      # генератор ходов против эталонных perft-чисел
node tests/engine.mjs     # движок, бот, книга, оценка ходов
node tests/multi.mjs      # правила на троих и на четверых (король не съедается)
node tests/nd.mjs         # 3D/4D: правила, бот, мат в один ход
```

Устройство:
- `engine/` — шахматный движок для классики: доска 0x88, поиск с отсечениями, оценка, дебютная книга, профили силы бота;
- `app/` — интерфейс: `classic.js` (классика), `multi.js` (3–4 игрока), `nd.js` (3D/4D), `gl3d.js` (3D‑графика на WebGL), `net.js` (сеть);
- `server/server.js` — сервер без зависимостей: раздаёт `dist/` и держит комнаты по WebSocket;
- `tools/` — сборка (`build.mjs`), версия для роутера (`build-router.mjs`), иконки (`make-icons.ps1`).

Все исходники собираются в один HTML‑файл, поэтому игра работает и с сервера, и как офлайн‑файл.
