# Magpie

A first-person space shooter. You stole the finest ship ever built, and seven sectors stand between you and open sky, one for each line of the old counting rhyme. Everything loose in space is ammunition: grab a rock, a mine or an enemy missile with the Talon and throw it back.

About twenty minutes for one run. After the seventh sector you can fly on, and it gets harder.

## Play

**Play it in the browser: https://bogdan-d.github.io/slop-games/magpie/**

Or build it yourself:

```sh
npm install
npm run dev      # http://localhost:5173
npm run build    # dist/index.html, one file that runs from a double-click
npm test         # rules, and a bot that finishes every sector
```

It needs a browser with WebGL 2 and a mouse or a gamepad.

## Controls

| | Mouse and keys | Gamepad |
|---|---|---|
| Look and aim | Mouse | Right stick |
| Fly | W A S D | Left stick |
| Fire | Left button | RT |
| Slow time and lock on, let go to launch | Hold right button | Hold LT |
| Dodge, hold to boost | Shift or Space | A |
| Talon: grab, press again to throw | E | RB |
| Shriek: stun everything near | F | B |
| Singularity: throw a black hole | G | Y |
| Pulse, Scatter, Arc, Rail | 1 2 3 4 or wheel | D-pad |
| Turn to the marker | Tab | LB |
| Pause | Esc or P | Start |

The game teaches these as they become useful.

## How it is put together

Everything is made in code: ships, skies, rocks, sounds and music. There are no asset files and no network requests.

- `src/play` is the game itself, with no graphics or sound. `World.step` advances it and lists what happened in `events`. That is why a bot can play it in Node.
- `src/view` shows it: bodies become models, shots and beams become light, events become explosions, sound and shake.
- `src/art` builds the models, skies and materials. `kit.ts` is the small geometry toolbox they share.
- `src/audio` synthesises every sound once, while the page loads. The music is written as notes in `score.ts`.
- `src/fx` holds the two effect systems, one particle pool that runs on the GPU and one renderer for every glowing line.
- `src/ui` is the HUD, the menus, the radar and the hints.
- `src/game.ts` runs the show. A sector reads top to bottom as one script.

Everything solid is a `Body` with a `side`. Grabbing something only changes whose side it is on, and the rest follows.

To change the campaign, edit `src/play/sectors.ts`. Each sector is a short list of goals and waves. Upgrades are one line each in `src/play/boons.ts`.
