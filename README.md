# SpellBomb — live multiplayer

Real-time party spelling game. One person hosts a room, everyone else joins
from their own phone/laptop with a link or a 4-letter code, and the server
keeps everyone's bomb, hearts, and timers in sync.

**Pass grace period:** whenever the bomb lands on someone (a fresh round or a
pass), the server guarantees at least **3 seconds** before it can explode —
see `GRACE_MS` in `server.js`. No more "I got the bomb and it just went off."

## Run it locally

```
npm install
npm start
```

Open `http://localhost:3000`. Anyone on your same Wi-Fi can join at
`http://<your-computer's-local-IP>:3000` (find your IP with `ipconfig`/`ifconfig`).

## Get a real link you can send to friends anywhere (not just same Wi-Fi)

You need the server reachable on the public internet. Easiest options, free:

### Option A — instant, no signup (great for a one-off game night)
```
npm install
npm start
# in a second terminal:
npx localtunnel --port 3000
```
It prints a public URL like `https://short-name.loca.lt`. Send that link —
friends open it, type a name, and create/join a room. Keep both terminals
running for the session.

### Option B — a real hosted deployment (stays up, reusable link)
1. Push this folder to a GitHub repo.
2. Go to [render.com](https://render.com) → New → Web Service → connect the repo.
3. Build command: `npm install`. Start command: `npm start`. Free tier is fine.
4. Deploy — Render gives you a permanent URL like `https://spellbomb.onrender.com`.

Railway.app and Fly.io work the same way if you prefer those.

## How multiplayer works

- `server.js` is authoritative: it owns rounds, hearts, the fuse timer, and
  word selection, and pushes state to every client over Socket.IO.
- Clients (`public/index.html`) only send intents (join, start, type a
  guess, request repeat, ghost power) and render whatever the server
  broadcasts — so everyone always sees the same bomb at the same time,
  even on different devices/networks.
- The current word is sent only to whoever's turn it is (or to everyone at
  once in Everyone Spells mode); other players see the word length only,
  which keeps text-to-speech honest for BombParty-style tension.

## Settings (host-only, in the lobby)

Hearts (1–5) · Turn Style (Passed Bomb / Everyone Spells / Hot Seat) ·
Wrong Answer Rule (Stay on Player / Pass Anyway) · Bomb Timer (Visible /
Mostly Hidden / Hidden) · Difficulty Growth (Slow/Normal/Fast/Evil) ·
Chaos Events (Off/Low/Normal/High) · Word Category (Normal/Meme/School/
Medical) · Ghost Mode (On/Off).

One player in the room = solo practice automatically (no elimination
opponents needed — the "last player alive" is just you surviving rounds).

## Files

- `server.js` — Express + Socket.IO, all game logic
- `public/index.html` — client UI, neon bomb visuals, Web Audio SFX, browser TTS
- `package.json` — two dependencies: `express`, `socket.io`
