# Maktab uy vazifasi boti

Telegram bot (Uzbek) for students of grades 1–11, a web panel for teachers, and a Claude (MCP) connection.

## Start

```bash
sudo docker compose up --build -d     # start or update
sudo docker compose logs -f app       # watch the log
sudo docker compose down              # stop (data is kept)
```

Settings are in `.env` (copy `.env.example` on a new machine). Panel: `PUBLIC_URL`, or http://localhost:3000.
Root login is `admin`, password `admin` by default. **Change `ADMIN_PASSWORD` in `.env` before real use**, then start again.

## First steps

1. Sign in as `admin` → **O‘qituvchilar** → add teachers and tick which subject they teach in which class.
2. **Sozlamalar** → add classes such as `5-A` and subjects if needed; decide whether new students need approval.
3. Show students the QR code from the first page, or send them the bot link. They press Start, share their phone
   number, type their name and choose a class. Students you add beforehand (**O‘quvchi qo‘shish**: one by one, or
   three columns copied from Excel) are recognised by phone number.

## Grading homework

The first page shows how many answers wait; **Baholashni boshlash** opens them one at a time with the photos large.
Press `1`–`5` and then `Enter`, and the next student opens. `←` `→` move between students, `R` turns a photo,
`+` `-` zoom. **Tuzatishga qaytarish** sends the answer back with your comment, and the student can hand it in again.
You can change the text and deadline of homework after sending it; students see the new version in the bot.

## Who sees what

| | Root (`admin`) | Teacher |
|---|---|---|
| Students | all | only their classes |
| Homework, tests, grades, files | all | only what they created |
| Send to | any class | only their class + subject pairs |
| Teachers, classes, subjects, block/delete students | yes | no |

## Tests

Create a test by hand, or load a `.docx`, `.pdf` or `.txt` file. The **AI so‘rovini nusxalash** button gives a prompt for
ChatGPT or Claude that produces the right layout:

```
Mavzu: Kasrlar
1. 1/2 + 1/4 = ?
A) 2/6
*B) 3/4
2. O‘zbekiston poytaxti?
Javob: Toshkent | Tashkent
```

`*` marks a correct option; several `*` means several answers. Pictures and Word equations are not imported,
so write formulas as text (`x^2`). Each student gets a personal link that identifies them and works once;
the teacher can allow a retake. Once a student has started, the questions are locked: use **Nusxa yaratish** to change them.
If a student loses the internet, the answers stay in the phone and are sent when it comes back.
Results download as a file that Excel opens directly.

## Claude

**Sozlamalar → Claude’ni ulash → Kalit yaratish**, then copy the line shown for Claude Code or Claude Desktop
(Claude Desktop needs Node.js installed). After that, attach a document in Claude and write for example
"shundan test tuzib, 5-sinfga matematikadan yubor". Claude works with that teacher's permissions only.

Adding it in claude.ai (web or phone) needs `PUBLIC_URL` to be `https://`; the panel then also shows a connector address.
That address contains the key, so treat it like a password. Claude can give text homework; attach files in the web panel.

## Put it on a server

Set up for `chortoqschool.duckdns.org`: nginx serves it over HTTPS, with a free Let's Encrypt
certificate that renews itself.

1. Check that DuckDNS points at the server, and that ports 80 and 443 are open and not used by anything else.
2. Stop the copy on your computer (`sudo docker compose down`): one bot token, one running copy.
3. On the server, get the code, run `cp .env.example .env` and set:
   ```bash
   BOT_TOKEN=...
   ADMIN_PASSWORD=...
   PUBLIC_URL=https://chortoqschool.duckdns.org
   COMPOSE_PROFILES=server
   HOST_BIND=127.0.0.1
   TRUST_PROXY=1
   ```
   Choose a strong password: the panel is open to the whole internet and holds pupils' names and phone numbers.
4. `sudo docker compose up --build -d`. The certificate takes about a minute
   (`sudo docker compose logs -f certbot nginx`); until then the browser warns about it.
   If it fails, fix the cause, then `sudo docker compose restart certbot` (otherwise it retries in an hour).

For another domain, change it in `nginx.conf` and at the top of `compose.yaml`.

## Before real use at school

- **Public address.** With a `192.168…` address, test links open only on the same Wi-Fi, and the address can change.
  Put it on a server with a domain and HTTPS (above).
  Over plain HTTP, passwords and Claude keys travel unencrypted.
- **Who can join.** Anyone who finds the bot can register. Turn on approval in **Sozlamalar** if that matters.
- **Backup.** Everything (database and files) is in the `school-data` Docker volume:
  ```bash
  sudo docker compose stop
  sudo docker compose cp app:/app/data ./backup
  sudo docker compose start
  ```
- **Limits.** Telegram bots can receive files up to 20 MB and send up to 50 MB.
- **One copy only.** Two running copies with the same bot token steal each other's messages.

## Development

```bash
npm install && npm test   # end-to-end tests against a fake Telegram
npm start                 # without Docker (Node 24+); stop the Docker copy first
```
