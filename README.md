# Imposter

A real-time multiplayer party word game for phones and laptops. One player is secretly the imposter. Everyone gives clues, argues, and votes to find out who it is.

**Play it live:** https://imposter-game-production-48e29432.up.railway.app

## How the game works

1. One player creates a room and shares the 4-letter room code. Everyone else joins with the code (3 to 20 players).
2. Everyone is shown a secret word from the same category. The imposter gets a **similar but different** word (for example the crew gets "Tea" and the imposter gets "Coffee"), and nobody knows who has the odd word.
3. Players take turns giving a one-word clue about their word. Clues can't repeat the word itself or an earlier clue.
4. The group discusses in chat. When more than half of the players want to vote, or the discussion timer runs out, voting starts.
5. Everyone votes for who they think the imposter is.
   - **Imposter caught:** they get one last chance to guess the crew's word. A correct guess steals the win.
   - **Wrong player voted out, or a tie:** the imposter wins.

### Modes

- **Single vote:** one vote decides the game.
- **Elimination:** the voted-out player is removed and another clue round starts, until the imposter is caught or only two players remain.

### Several imposters

The host can set more than one imposter. The limit keeps the crew in the majority: up to `(players - 1) / 2`, rounded down, so 5 players allow 2 imposters and 7 allow 3. Imposters all share the same odd word, and nobody is told who they are. The crew is told how many there are.

More than one imposter always plays in elimination mode, because a single vote can't catch several people.

- The crew wins when every imposter has been voted out.
- The imposters win when they match the crew in number, or when a caught imposter guesses the crew's word.

### Last guess

When an imposter is caught, they can get one guess at the crew's word, and a correct guess steals the win for the imposters. The host can turn this off, in which case a caught imposter is simply out.

### Scoring

- Crew wins: each crew member scores 1 point.
- Imposters win: each imposter scores 2 points.

Scores carry over between rounds in the same room, so you can keep playing with "Play again".

### Host options

Before the game starts, the host picks the number of imposters, whether a caught imposter gets a last guess, the mode, the discussion time (30 to 300 seconds), and the word category (or random). The same options are on the setup screen of pass-the-device mode. The host can also skip a stuck turn or move the game on.

## Features

- Works in the browser on phones and laptops, with no install or accounts
- Over a dozen word categories, including Food, Animals, Places, Tech & Brands, Marvel, DC & Superheroes, and Movies & Series
- Live room state over WebSockets, with in-game chat
- Rejoin after a refresh or dropped connection

## Run it locally

Requires Node.js 18 or newer.

```bash
npm install
npm start
```

Open http://localhost:3000. Other devices on the same Wi-Fi can join using the network address printed in the terminal.

Run the tests with:

```bash
npm test
```

## Tech stack

- Node.js, Express, and Socket.IO on the server
- Plain HTML, CSS, and JavaScript on the client (in `public/`)
- Game rooms are kept in memory, so restarting the server ends active games

## Project structure

| Path | Purpose |
| --- | --- |
| `server.js` | Express and Socket.IO server, room and game state machine |
| `public/shared.js` | Word lists and helpers shared by client and server |
| `public/app.js` | Client UI and socket handling |
| `public/index.html`, `public/style.css` | Page and styles |
| `test.js`, `ui-test.js` | Server and UI tests |

## Deployment

The server needs a host that supports long-running Node processes and WebSockets, such as Railway, Render, or Fly.io. Static-only hosts like Netlify won't work for the backend. The app reads the `PORT` environment variable and the start command is `npm start`.

## License

MIT
