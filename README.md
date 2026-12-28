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
3. Give students the bot link shown on the first page. They press Start, share their phone number, type their name
   and choose a class. Students you add beforehand (one by one or as a list) are recognised by phone number.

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
the teacher can allow a retake.

## Claude

**Sozlamalar → Claude’ni ulash → Kalit yaratish**, then copy the line shown for Claude Code or Claude Desktop
(Claude Desktop needs Node.js installed). After that, attach a document in Claude and write for example
"shundan test tuzib, 5-sinfga matematikadan yubor". Claude works with that teacher's permissions only.

Adding it in claude.ai (web or phone) needs `PUBLIC_URL` to be `https://`; the panel then also shows a connector address.
That address contains the key, so treat it like a password. Claude can give text homework; attach files in the web panel.

## Before real use at school

- **Public address.** With a `192.168…` address, test links open only on the same Wi-Fi, and the address can change.
  Put the app on a server with a domain and HTTPS, set `PUBLIC_URL=https://your-domain` and `TRUST_PROXY=1`.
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
