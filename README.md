# 🎲 Family Game Night 🃏

Online multiplayer **Yahtzee**, **Oh Hell**, **Uno**, **Wahoo**, **Spades**, **Hearts**, **Rummy** and **Gin Rummy** for the family, with **voice chat**, text chat and emoji reactions.
No accounts: everyone types a name and a 4-letter room code (or opens the invite link).

- **Yahtzee**: 1–8 players. Standard rules: 3 rolls a turn, upper bonus (35 at 63+), +100 Yahtzee bonuses, official joker rules.
- **Oh Hell**: 3–7 players. Same rules as cardgames.io: hands go 10 → 1 → 10 (or "down only" / "up only" for a shorter game). Trump is the card turned up after the deal. The dealer bids last and can't make the bids add up to the number of tricks. You must follow suit. You get 1 point per trick, plus 10 if you hit your bid exactly.
- **Uno**: 2–10 players, standard 108-card deck, 7 cards each, with our house rules:
  - No stacking: a +2 or +4 makes the next player draw and lose their turn.
  - If you can't play (or don't want to), you draw until you get a card you can play. You can play that card or keep it and pass.
  - Press **UNO!** when you're down to one card. You can press it on your turn with two cards left, before playing. If you forget, anyone can hit **Catch!** and you draw 2. You're safe once the next player acts.
  - No 7-0 swapping and no jump-in.
  - Wild Draw Four can be played anytime.
  - The first player to empty their hand wins the round. Round wins are tallied, and you keep dealing new rounds until the host ends the game.
- **Wahoo** (Aggravation): 2–6 players. Games of up to 4 use a 4-player board (2 players sit across from each other). Games of 5–6 use a 6-player board.
  - Roll a 1 or a 6 to bring a marble out onto your start hole. Rolling a 6 gives you another roll.
  - Land on someone's marble to send it back to their base.
  - You can never land on your own marble. It takes an exact roll to get into home.
  - No shortcuts: everyone goes all the way around the board.
  - Host options in the lobby:
    - **Passing:** *Can't pass your own marbles*, *Can pass your own, not others'* (you can still capture by landing exactly on someone), or *Can pass any marble*.
    - **Marbles:** 4 or 5 each.
  - Tap a glowing marble to move it. If it can go more than one place, glowing holes show where it can go, and a red hole means you'll capture someone.
- **Spades**: exactly 4 players in two partnerships. Partners sit across from each other, and teams are picked at random when the game starts.
  - 13 cards each. Spades are always trump, and you must follow suit if you can.
  - Spades can't be led until one has been played on another suit, unless you hold only spades.
  - Your team's bid is both partners' bids added together. Make it for 10 points per trick bid. Miss it and you lose 10 per trick bid.
  - Each extra trick (a "bag") is +1 point, but every 10 bags costs 100 points.
  - Host options in the lobby:
    - **Nil bids:** *Nil allowed* (bid 0: +100 if you take no tricks, −100 if you take any); *Nil and blind nil* (cards are dealt face down, and you can bid nil before looking for ±200); or *No nil bids*. Tricks taken by a nil bidder don't count toward the partner's bid; they count as bags.
    - **Play to:** 250, 300 or 500 points.
  - The game ends after a hand where a team reaches the target or drops to −200. Higher score wins; a tie plays another hand.
- **Hearts**: exactly 4 players, everyone for themselves, 13 cards each.
  - Before each hand you pass 3 cards. The direction rotates: left, right, across, then a hand with no passing. Cards you receive are marked NEW.
  - Whoever has the 2♣ leads it. On the first trick you can't play a heart or the Q♠ unless you have nothing else.
  - Hearts can't be led until one has been played, unless you hold only hearts. Must follow suit. There's no trump.
  - Each heart is 1 point and the Q♠ is 13.
  - Shoot the moon: take all 13 hearts and the Q♠ and everyone else gets 26 instead.
  - The game ends after a hand where someone reaches 100. Lowest score wins.
- **Rummy**: 2–6 players. Each player gets 10 cards with 2 players, 7 with 3–4 players, and 6 with 5–6 players.
  - On your turn, draw from the deck or take the top discard.
  - Then lay down melds: sets of 3–4 of a rank, or runs of 3+ in a suit. Aces can be low (A-2-3) or high (Q-K-A), but runs can't wrap (K-A-2).
  - You can lay off cards onto anyone's melds. Then discard one card, but not the card you just took from the discard pile.
  - Get rid of all your cards to go out. You score the cards left in everyone else's hands: Ace 1, faces 10, others face value.
  - If the deck runs out, the discard pile is shuffled into a new deck. If it runs out a third time in one hand, that hand is a stalemate with no winner.
  - Tap cards to select them. Use **Meld selected**, tap a meld on the table to lay off, or **Discard selected**.
- **Gin Rummy**: exactly 2 players, 10 cards each.
  - Draw, then discard. Your melds stay in your hand, and the app arranges your hand into the best melds automatically.
  - When your discard leaves 10 or fewer points of deadwood, you can **Knock**. Your opponent then lays off their deadwood onto your melds automatically.
  - Gin (0 deadwood) scores 25 plus your opponent's deadwood, and nothing can be laid off. A knock scores the difference in deadwood. An undercut, where the opponent ties or beats you, scores the difference + 25 for the opponent.
  - If the deck gets down to 2 cards with no knock, the hand is a draw.
- **Rummy and Gin game length** (host picks in the lobby): play to 100, 250 or 500, or hand by hand, where we just count wins.
- **Voice chat**: click **🎙️ Join voice** in the top bar. Audio goes straight between players' browsers (WebRTC); the server only connects them.

---

## Option A: Put it online for free with Render (recommended)

Voice chat needs an `https://` address, and Render provides one automatically.

1. **Put the code on GitHub.** Create a new repo, e.g. `lbrock3/family-game-night`, and upload this folder (don't include `node_modules`).
   ```bash
   cd family-game-night
   git init && git add . && git commit -m "Family Game Night"
   git branch -M main
   git remote add origin https://github.com/lbrock3/family-game-night.git
   git push -u origin main
   ```
2. **Create the web service.** Go to <https://render.com> and sign in with GitHub. Choose **New → Web Service** and pick the repo.
   - Runtime: **Node**
   - Build command: `npm install`
   - Start command: `npm start`
   - Instance type: **Free**

   (Or choose **New → Blueprint**: the included `render.yaml` fills these in for you.)
3. After a minute or two you'll get a URL like `https://family-game-night-xxxx.onrender.com`. Bookmark it and share it with the family.

**How the free plan behaves:**
- The server goes to sleep after 15 minutes with nobody connected. The first visit afterward takes 30–60 seconds to wake it up. Open the site a minute before game night.
- An open game keeps the server awake.
- Rooms are kept in memory. If the server sleeps or restarts, start a new room.

## Option B: Run it on your own computer

```bash
npm install
npm start          # → http://localhost:3000
```
- Opening `http://localhost:3000` on the same computer works fully, including voice.
- Other devices on your Wi-Fi can open `http://YOUR-COMPUTER-IP:3000` and play, with text chat. **Their voice chat won't work**, because browsers only allow the microphone on `https://` (or localhost). For voice from other devices, use Option A, or put the server behind HTTPS (e.g. `tailscale serve 3000`, `cloudflared tunnel --url http://localhost:3000`, or Caddy).
- To use a different port: `PORT=8080 npm start`.

---

## Playing

1. One person clicks **Create room**, then **🔗 Copy invite link** and texts it to the family.
2. Everyone opens the link, types their name and clicks **Join**.
3. The host (whoever created the room) picks the game and clicks **Start**.
4. Click **🎙️ Join voice** to talk. Use the mic button to mute and ✕ to leave voice.

**Buttons in the top bar** (once you're in a room):
- **📖 Rules:** a plain-language how-to-play sheet for the current game. In the lobby, the **How to play** button shows the rules for the selected game.
- **A+ Larger text:** makes text, cards, dice and buttons bigger. Each person's choice is remembered on their device.
- **🔔 Sound:** a gentle chime and a big "Your turn!" banner when it's your turn. Turn the chime off with this button. If you're on another browser tab, the tab title also flashes.
- **🚪 Leave:** leave the room.

**In the lobby**, games are grouped into dice & board games and card games. A game that doesn't fit the number of people in the room is grayed out and says why, for example "Needs 4 players." The Start button stays at the bottom of the screen so the host never has to scroll for it.

**On an iPad or iPhone**, you can tap Safari's Share button and choose **Add to Home Screen**. Game Night then opens full-screen from its own icon, like an app.

**Good to know**
- If you refresh or your connection drops, the page puts you back in your seat. Your identity is remembered in that browser.
- Someone who joins mid-game watches it and plays in the next one.
- The host can remove a player (✕ next to their name) or end the game. If a player is removed mid-game, Yahtzee keeps going without them. Oh Hell ends, because a hand can't continue short a player.
- In Uno, a player who leaves mid-game drops out and the game goes on, as long as at least 2 players are left.
- In Spades and Hearts, the game stops if a player leaves, since they need exactly 4. Gin Rummy also stops, since it needs exactly 2.
- In Rummy, a player who leaves drops out and the game goes on, as long as at least 2 players are left.
- In Wahoo, a player who leaves mid-game is removed with their marbles, and the game goes on as long as at least 2 players are left.
- Rooms hold up to 10 people.
- Tap the 💬 button on phones to open players and chat.

## High score boards

Tap **🏆 High scores** on the home page, in the top bar or in the lobby to see each game's boards:
- **Most wins** for every game. For Uno, it's rounds won.
- **Best scores** for Yahtzee, Oh Hell, Rummy and Gin (highest), Spades (highest winning team score) and Hearts (lowest winning score).
- **Recent games.**

Results are saved automatically when a game ends. For Rummy and Gin played hand by hand, and for Uno, each hand or round won counts as a win. A game the host ends early isn't saved. A new top-3 score is announced in the chat. Players are matched by the name they type, so everyone should use the same name each time.

### Keeping high scores on Render (free, about 5 minutes)

Render's free plan erases files on the server whenever it goes to sleep, so the scores need a database. Neon's free plan works and doesn't expire:

1. Sign up at <https://neon.com>. No credit card is needed. Create a project, for example `family-game-night`.
2. On the project dashboard, click **Connect** and copy the **connection string**. It starts with `postgresql://`.
3. In Render, open your service, then go to **Environment** → **Add environment variable**:
   - Key: `DATABASE_URL`
   - Value: paste the connection string
4. Save. Render restarts the app. The **Logs** tab should show `High scores are saved in: Postgres database`.

The table is created automatically. Without `DATABASE_URL`, scores are saved in `data/scores.json`. That works when you run the server on your own computer, but on Render free it resets whenever the server sleeps. If the database can't be reached, the app keeps working and falls back to the file.

**To clear the boards:** delete `data/scores.json`, or in Neon's SQL Editor run `DELETE FROM game_results;`. To remove a single game's results, run `DELETE FROM game_results WHERE game = 'yahtzee';`.

## If someone can't hear the others

Voice uses Google's public STUN servers, which work on most home networks. Some networks block direct connections (school or work Wi-Fi, some cell carriers, strict routers). For those, add a **TURN relay**. Several services offer a free tier (for example Metered or Cloudflare Calls TURN). In Render, open your service → **Environment** and add:

| Key | Example |
|---|---|
| `TURN_URL` | `turn:global.relay.metered.ca:80,turn:global.relay.metered.ca:443?transport=tcp` |
| `TURN_USER` | your TURN username |
| `TURN_PASS` | your TURN password/credential |

Voice is a mesh: each person sends audio to every other person. That works well for a family-sized group (up to about 6–8 people).

## Project layout

```
server.js          rooms, chat, voice signaling (Express + Socket.IO)
games/yahtzee.js   Yahtzee rules (server is the referee)
games/ohhell.js    Oh Hell rules
games/uno.js       Uno rules (house rules are at the top of the file)
games/wahoo.js     Wahoo rules (rules and options are at the top of the file)
games/spades.js    Spades rules and scoring (summary at the top of the file)
games/hearts.js    Hearts rules and scoring (summary at the top of the file)
games/rummy.js     Rummy rules
games/gin.js       Gin Rummy rules
games/melds.js     sets/runs and best-arrangement logic shared by Rummy and Gin
games/rng.js       shared dice/shuffle randomness (cryptographic)
scores.js          high score saving (Postgres or a local file) and leaderboards
public/            the web page (index.html, style.css, app.js)
test/simulate.js   bots play full games against a running server: npm start, then npm test
```

The server runs all game rules, so nobody can cheat by editing the page. Each player only receives their own Oh Hell hand.

To add a game, write `games/<name>.js` with the same functions (`meta`, `create`, `handle`, `view`, `removePlayer`). Register it in `server.js` and add a render function in `public/app.js`.
